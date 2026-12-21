import {
  check,
  day,
  filters,
  kurus,
  like,
  list,
  need,
  one,
  oneOf,
  paging,
  text,
  today,
  whole,
} from './kit.mjs';
import { save } from './compliance.mjs';

export const expenseCategories = [
  'Reklam',
  'Kira',
  'Personel',
  'Paketleme',
  'Yazılım',
  'Muhasebe ve hukuk',
  'Fotoğraf çekimi',
  'Vergi ve harç',
  'Diğer',
];
export const invoiceKinds = {
  e_archive: 'e-Arşiv',
  e_invoice: 'e-Fatura',
  paper: 'Kâğıt fatura',
  credit_note: 'İade faturası',
};
export function period(body) {
  const to = day(body.to || today()),
    from = day(body.from || today(-29));
  check(from <= to, 'Başlangıç tarihi bitişten sonra.');
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  check(length <= 1830, 'En fazla 5 yıllık dönem seçilebilir.');
  const back = (date, n) => new Date(Date.parse(date) - n * 86_400_000).toISOString().slice(0, 10);
  return { from, to, length, before: { from: back(from, length), to: back(from, 1) } };
}

/* Profit for a period. Sales count on the order date and returns reduce the order they belong to.
   Product, carrier and expense costs are taken without VAT. */
export async function profit(q, from, to) {
  const row = await one(
    q,
    `with s as (
       select coalesce(sum(gross), 0) as gross, coalesce(sum(net), 0) as net, coalesce(sum(vat), 0) as vat, coalesce(sum(cost), 0) as cost,
         coalesce(sum(round(given_discount * sold::numeric / qty)), 0) as discounts, coalesce(sum(kept), 0) as units, coalesce(sum(returned), 0) as returned_units
       from sales_lines where day between $1::date and $2::date
     ), o as (
       select count(*) as orders, count(distinct customer_id) as buyers, coalesce(sum(shipping_fee), 0) as shipping_income,
         count(*) filter (where refunded_total > 0) as returned_orders
       from orders where status not in ('pending_payment', 'cancelled') and (placed_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date
     ), k as (
       select coalesce(sum(cost), 0) as shipping_cost from shipments where (shipped_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date
     ), r as (
       select coalesce(sum(shipping_cost), 0) as return_cost from returns where (requested_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date
     ), p as (
       select coalesce(sum(fee), 0) as fees from payments where status = 'succeeded' and (at at time zone 'Europe/Istanbul')::date between $1::date and $2::date
     ), e as (
       select coalesce(sum(amount - vat), 0) as expenses, coalesce(sum(amount - vat) filter (where category = 'Reklam'), 0) as ads, coalesce(sum(vat), 0) as expense_vat
       from expenses where on_date between $1::date and $2::date
     ), w as (
       select coalesce(sum(case when kind in ('lost', 'damaged') then -on_hand_delta when kind = 'return_damaged' then damaged_delta else 0 end * unit_cost), 0) as losses
       from stock_moves where kind in ('lost', 'damaged', 'return_damaged') and (at at time zone 'Europe/Istanbul')::date between $1::date and $2::date
     ) select * from s, o, k, r, p, e, w`,
    [from, to],
  );
  const n = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
  const tax = (await one(q, `select value from settings where key = 'tax'`))?.value || {};
  const shippingVat = Math.round(
    (n.shipping_income * (tax.shipping_vat ?? 20)) / (100 + (tax.shipping_vat ?? 20)),
  );
  const netSales = n.net + n.shipping_income;
  const revenue = netSales - n.vat - shippingVat;
  const grossProfit = revenue - n.cost;
  const netProfit = grossProfit - n.shipping_cost - n.return_cost - n.fees - n.losses - n.expenses;
  return {
    list_sales: n.gross + n.discounts,
    discounts: n.discounts,
    gross_sales: n.gross,
    returns: n.gross - n.net,
    shipping_income: n.shipping_income,
    net_sales: netSales,
    vat: n.vat + shippingVat,
    revenue,
    cost: n.cost,
    gross_profit: grossProfit,
    shipping_cost: n.shipping_cost,
    return_cost: n.return_cost,
    fees: n.fees,
    losses: n.losses,
    ads: n.ads,
    other_expenses: n.expenses - n.ads,
    expenses: n.expenses,
    total_costs: n.cost + n.shipping_cost + n.return_cost + n.fees + n.losses + n.expenses,
    net_profit: netProfit,
    margin: revenue ? Math.round((netProfit / revenue) * 1000) / 10 : null,
    expense_vat: n.expense_vat,
    orders: n.orders,
    buyers: n.buyers,
    units: n.units,
    returned_units: n.returned_units,
    returned_orders: n.returned_orders,
    basket: n.orders ? Math.round(netSales / n.orders) : 0,
  };
}

/* Carrier and commission costs are shared between the products of a period by their net sales. */
export async function productProfit(q, from, to) {
  return q(
    `with l as (
       select product_id, max(name) as name, max(category) as category, sum(kept)::int as sold, sum(returned)::int as returned,
         sum(gross) as gross, sum(net) as net, sum(vat) as vat, sum(cost) as cost, sum(round(given_discount * sold::numeric / qty)) as discounts
       from sales_lines where day between $1::date and $2::date group by 1
     ), shared as (
       select (select coalesce(sum(cost), 0) from shipments where (shipped_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date)
         + (select coalesce(sum(shipping_cost), 0) from returns where (requested_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date)
         + (select coalesce(sum(fee), 0) from payments where status = 'succeeded' and (at at time zone 'Europe/Istanbul')::date between $1::date and $2::date) as amount,
         (select nullif(sum(gross), 0) from l) as base
     )
     select l.product_id as id, l.name, l.category, p.image, l.sold, l.returned, l.net::bigint as net, l.discounts::bigint as discounts, l.vat::bigint as vat, l.cost::bigint as cost,
       (l.net - l.vat - l.cost)::bigint as gross_profit, coalesce(round(shared.amount * l.gross / shared.base), 0)::bigint as shared,
       (l.net - l.vat - l.cost - coalesce(round(shared.amount * l.gross / shared.base), 0))::bigint as profit,
       round(100.0 * (l.net - l.vat - l.cost - coalesce(shared.amount * l.gross / shared.base, 0)) / nullif(l.net - l.vat, 0), 1) as margin
     from l join products p on p.id = l.product_id cross join shared order by profit desc`,
    [from, to],
  );
}

export const actions = {
  'finance.summary': {
    need: 'finance.view',
    async run({ q, body }) {
      const range = period(body);
      const current = await profit(q, range.from, range.to);
      const before = await profit(q, range.before.from, range.before.to);
      const months = [];
      const now = new Date(Date.now() + 3 * 3600_000);
      for (let back = 11; back >= 0; back--) {
        const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
        const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 0));
        const iso = (date) => date.toISOString().slice(0, 10);
        const row = await profit(q, iso(start), iso(end));
        months.push({
          month: iso(start).slice(0, 7),
          revenue: row.revenue,
          costs: row.total_costs,
          profit: row.net_profit,
        });
      }
      const groups = await q(
        `select category, sum(amount - vat)::bigint as amount from expenses where on_date between $1::date and $2::date group by 1 order by 2 desc`,
        [range.from, range.to],
      );
      const tax = (await one(q, `select value from settings where key = 'tax'`))?.value || {};
      return { range, current, before, months, groups, tax };
    },
  },
  'finance.products': {
    need: 'finance.view',
    run: async ({ q, body }) => {
      const range = period(body);
      return { rows: await productProfit(q, range.from, range.to) };
    },
  },
  'finance.expenses': {
    need: 'finance.view',
    async run({ q, body }) {
      const range = period(body);
      const f = filters();
      f.add('e.on_date between ?::date and ?::date', range.from, range.to);
      if (body.category) f.add('e.category = ?', body.category);
      if (text(body.search))
        f.add(
          '(e.vendor ilike ? or e.note ilike ? or e.document_no ilike ?)',
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(body, { on_date: 'e.on_date', amount: 'e.amount' }, 'on_date');
      const rows = await q(
        `select e.*, c.name as campaign, s.name as staff, count(*) over ()::int as full_count, sum(e.amount) over ()::bigint as full_amount
         from expenses e left join campaigns c on c.id = e.campaign_id left join staff s on s.id = e.staff_id ${f.sql} ${page.sql}`,
        f.params,
      );
      return {
        rows,
        total: rows[0]?.full_count || 0,
        amount: rows[0]?.full_amount || 0,
        categories: expenseCategories,
      };
    },
  },
  'finance.saveExpense': {
    need: 'finance.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const id = body.id ? whole(body.id, 'Gider', 1) : null;
      const amount = kurus(body.amount, 'Tutar', { min: 1 });
      const values = [
        day(body.on_date),
        oneOf(body.category, expenseCategories, 'Gider türü'),
        text(body.vendor, 160),
        amount,
        kurus(body.vat || 0, 'KDV', { max: amount }),
        body.campaign ? whole(body.campaign, 'Kampanya', 1) : null,
        text(body.document_no, 80),
        text(body.note, 500),
      ];
      const row = id
        ? await one(
            q,
            'update expenses set on_date = $1, category = $2, vendor = $3, amount = $4, vat = $5, campaign_id = $6, document_no = $7, note = $8 where id = $9 returning id',
            [...values, id],
          )
        : await one(
            q,
            'insert into expenses (on_date, category, vendor, amount, vat, campaign_id, document_no, note, staff_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id',
            [...values, staff.id],
          );
      check(row, 'Gider bulunamadı.', 404);
      await audit(id ? 'Gider güncellendi' : 'Gider eklendi', 'expense', String(row.id), {
        amount,
      });
      return row;
    },
  },
  'finance.deleteExpense': {
    need: 'finance.delete',
    writes: true,
    async run({ q, body, audit }) {
      const row = await one(q, 'delete from expenses where id = $1 returning *', [
        whole(body.id, 'Gider', 1),
      ]);
      check(row, 'Gider bulunamadı.', 404);
      await audit('Gider silindi', 'expense', String(row.id), row);
      return {};
    },
  },
  'finance.payments': {
    need: 'finance.view',
    async run({ q, body }) {
      const range = period(body);
      const f = filters();
      f.add(
        `(p.at at time zone 'Europe/Istanbul')::date between ?::date and ?::date`,
        range.from,
        range.to,
      );
      if (body.state === 'unsettled') f.add(`p.status = 'succeeded' and p.settled_on is null`);
      if (body.state === 'refund_pending') f.add(`p.kind = 'refund' and p.status = 'pending'`);
      if (body.provider) f.add('p.provider = ?', body.provider);
      const page = paging(body, { at: 'p.at', amount: 'p.amount' }, 'at');
      const rows = await q(
        `select p.*, o.delivery ->> 'name' as customer, count(*) over ()::int as full_count from payments p join orders o on o.id = p.order_id ${f.sql} ${page.sql}`,
        f.params,
      );
      const providers = await q(
        `select provider, bool_or(test) as test, coalesce(sum(amount) filter (where kind = 'charge' and status = 'succeeded'), 0)::bigint as charged,
           coalesce(sum(amount) filter (where kind = 'refund' and status = 'succeeded'), 0)::bigint as refunded,
           coalesce(sum(amount) filter (where kind = 'refund' and status = 'pending'), 0)::bigint as refund_pending, coalesce(sum(fee), 0)::bigint as fees,
           coalesce(sum(case kind when 'charge' then amount - fee else -amount end) filter (where status = 'succeeded' and settled_on is null), 0)::bigint as unsettled
         from payments where (at at time zone 'Europe/Istanbul')::date between $1::date and $2::date group by 1 order by 1`,
        [range.from, range.to],
      );
      return { rows, total: rows[0]?.full_count || 0, providers };
    },
  },
  'finance.settle': {
    need: 'finance.edit',
    writes: true,
    /* Marks payments that really reached the bank account, as checked against the bank statement. */
    async run({ q, body, audit }) {
      const ids = list(body.ids, 5000).map((id) => whole(id, 'Ödeme', 1));
      const rows = await q(
        `update payments set settled_on = $2 where id = any($1::bigint[]) and status = 'succeeded' and settled_on is null returning id`,
        [ids, day(body.on, 'Hesaba geçiş tarihi')],
      );
      check(rows.length, 'Eşleştirilecek ödeme yok.', 409);
      await audit('Ödeme mutabakatı', 'payment', String(rows[0].id), {
        count: rows.length,
        on: body.on,
      });
      return { count: rows.length };
    },
  },
  'finance.invoices': {
    need: 'finance.view',
    async run({ q, body }) {
      const missing = `from orders o where o.status in ('shipped', 'delivered') and o.total > o.cancelled_total
        and not exists (select 1 from invoices i where i.order_id = o.id and i.kind <> 'credit_note')`;
      const page = paging(body, { at: 'i.id' }, 'at');
      return {
        missing:
          await q(`select o.id, o.placed_at, o.delivery ->> 'name' as customer, (o.total - o.cancelled_total)::bigint as amount,
          (select coalesce(sum(round((l.unit_price * l.qty - l.discount) * (l.qty - l.cancelled)::numeric / l.qty * l.vat_rate / (100 + l.vat_rate))), 0)::bigint
             from order_lines l where l.order_id = o.id) as vat ${missing} order by o.placed_at limit 300`),
        missing_total: (await one(q, `select count(*)::int as n ${missing}`)).n,
        rows: await q(
          `select i.*, count(*) over ()::int as full_count from invoices i ${page.sql}`,
        ),
        kinds: invoiceKinds,
      };
    },
  },
  'finance.saveInvoice': {
    need: 'finance.edit',
    writes: true,
    /* Records the number of an invoice issued elsewhere. It does not issue one. */
    async run({ q, body, staff, audit }) {
      const order = await one(
        q,
        'select id, total, cancelled_total from orders where id = $1 for update',
        [text(body.order, 40)],
      );
      check(order, 'Sipariş bulunamadı.', 404);
      const number = need(body.number, 'Fatura numarası', 40).toUpperCase();
      check(
        !(await one(q, 'select 1 from invoices where number = $1', [number])),
        'Bu fatura numarası kayıtlı.',
      );
      const amount = kurus(body.amount, 'Tutar', { min: 1 });
      const row = await one(
        q,
        `insert into invoices (order_id, return_id, kind, number, issued_on, amount, vat, staff_id) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [
          order.id,
          text(body.return, 40) || null,
          oneOf(body.kind, Object.keys(invoiceKinds), 'Fatura türü'),
          number,
          day(body.issued_on),
          amount,
          kurus(body.vat || 0, 'KDV', { max: amount }),
          staff.id,
        ],
      );
      await audit('Fatura numarası kaydedildi', 'invoice', number, { order: order.id });
      return row;
    },
  },
  'finance.saveTax': {
    need: 'finance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const rate = (value, label) => {
        const n = Number(String(value).replace(',', '.'));
        check(n >= 0 && n <= 100, `${label} geçerli değil.`);
        return n;
      };
      const value = {
        default_vat: rate(body.default_vat, 'Ürün KDV oranı'),
        shipping_vat: rate(body.shipping_vat, 'Kargo KDV oranı'),
        commission: rate(body.commission, 'Ödeme komisyonu'),
      };
      await save(q, 'tax', value);
      if (body.apply)
        await q('update products set vat_rate = $1, updated_at = now()', [value.default_vat]);
      await audit('Vergi ayarları güncellendi', 'settings', 'tax', {
        ...value,
        applied: !!body.apply,
      });
      return {};
    },
  },
};
