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
import { moveStock } from './stock.mjs';

export const purchaseStatuses = {
  draft: 'Taslak',
  sent: 'Sipariş verildi',
  partial: 'Kısmi geldi',
  received: 'Tamamı geldi',
  closed: 'Eksik kapatıldı',
  cancelled: 'İptal',
};

async function lockPurchase(q, id) {
  const row = await one(q, 'select * from purchase_orders where id = $1 for update', [
    text(id, 40),
  ]);
  check(row, 'Satın alma siparişi bulunamadı.', 404);
  return row;
}

async function writeLines(q, id, lines) {
  check(lines.length, 'En az bir ürün ekle.');
  check(
    new Set(lines.map((line) => line.variant)).size === lines.length,
    'Aynı ürün iki satırda yer alıyor.',
  );
  for (const line of lines)
    await q(
      'insert into purchase_lines (purchase_id, variant_id, qty, unit_cost) values ($1, $2, $3, $4)',
      [
        id,
        whole(line.variant, 'Ürün', 1),
        whole(line.qty, 'Adet', 1, 100000),
        kurus(line.unit_cost, 'Birim alış fiyatı'),
      ],
    );
}

const supplierStats = `
  select s.*, coalesce(l.billed, 0)::bigint as billed, coalesce(l.paid, 0)::bigint as paid,
    (coalesce(l.billed, 0) - coalesce(l.paid, 0))::bigint as balance,
    coalesce(l.overdue, 0)::bigint as overdue, coalesce(o.orders, 0)::int as orders,
    coalesce(o.ordered, 0)::int as ordered, coalesce(o.received, 0)::int as received,
    d.lead as actual_lead, d.on_time,
    round(100.0 * o.rejected / nullif(o.received + o.rejected, 0), 1) as reject_rate,
    round(100.0 * o.received / nullif(o.ordered, 0), 1) as fill_rate, r.return_rate, c.cost_index
  from suppliers s
  left join (
    select supplier_id, sum(amount) filter (where kind = 'bill') as billed,
      sum(amount) filter (where kind <> 'bill') as paid,
      greatest(0, coalesce(sum(amount) filter (where kind = 'bill' and due_on < current_date), 0)
        - coalesce(sum(amount) filter (where kind <> 'bill'), 0)) as overdue
    from supplier_ledger group by 1
  ) l on l.supplier_id = s.id
  left join (
    select p.supplier_id, count(distinct p.id) as orders, sum(x.qty) as ordered,
      sum(x.received) as received, sum(x.rejected) as rejected
    from purchase_orders p join purchase_lines x on x.purchase_id = p.id
    where p.status in ('partial', 'received', 'closed') group by 1
  ) o on o.supplier_id = s.id
  left join (
    select supplier_id, round(avg(extract(epoch from finished_at - sent_at) / 86400)::numeric, 1) as lead,
      round(100.0 * count(*) filter (where finished_at::date <= due_on) / count(*)) as on_time
    from purchase_orders where finished_at is not null and status = 'received' group by 1
  ) d on d.supplier_id = s.id
  left join (
    select x.supplier_id, round(100.0 * sum(l.returned) / nullif(sum(l.sold), 0), 1) as return_rate
    from (select distinct on (product_id) product_id, supplier_id from supplier_prices
          order by product_id, at desc) x
    join sales_lines l on l.product_id = x.product_id
    where l.placed_at > now() - interval '180 days' group by 1
  ) r on r.supplier_id = s.id
  left join (
    select x.supplier_id, round(100 * avg(x.unit_cost / nullif(m.cost, 0)), 0) as cost_index
    from supplier_prices x
    join (select product_id, avg(unit_cost) as cost from supplier_prices group by 1) m
      on m.product_id = x.product_id group by 1
  ) c on c.supplier_id = s.id`;

export const actions = {
  'purchasing.list': {
    need: 'purchasing.view',
    async run({ q, body }) {
      const f = filters();
      if (body.status === 'open') f.add(`p.status in ('draft', 'sent', 'partial')`);
      else if (body.status === 'late')
        f.add(`p.status in ('sent', 'partial') and p.due_on < current_date`);
      else if (body.status) f.add('p.status = ?', body.status);
      if (body.supplier) f.add('p.supplier_id = ?', whole(body.supplier, 'Tedarikçi', 1));
      if (text(body.search))
        f.add(
          '(p.id ilike ? or s.name ilike ? or p.note ilike ?)',
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(
        body,
        { created_at: 'p.created_at', due_on: 'p.due_on', total: 't.total' },
        'created_at',
      );
      const rows = await q(
        `select p.*, s.name as supplier, w.name as warehouse, t.qty, t.received, t.rejected, t.total,
           (p.status in ('sent', 'partial') and p.due_on < current_date) as late,
           count(*) over ()::int as full_count
         from purchase_orders p join suppliers s on s.id = p.supplier_id
         join warehouses w on w.id = p.warehouse_id
         left join lateral (
           select sum(qty)::int as qty, sum(received)::int as received,
             sum(rejected)::int as rejected, sum(qty * unit_cost)::bigint as total
           from purchase_lines where purchase_id = p.id
         ) t on true ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0 };
    },
  },
  'purchasing.get': {
    need: 'purchasing.view',
    async run({ q, body }) {
      const id = text(body.id, 40);
      const head = await one(
        q,
        `select p.*, s.name as supplier, s.phone, s.email, s.payment_days, w.name as warehouse
         from purchase_orders p join suppliers s on s.id = p.supplier_id
         join warehouses w on w.id = p.warehouse_id where p.id = $1`,
        [id],
      );
      check(head, 'Satın alma siparişi bulunamadı.', 404);
      const lines = await q(
        `select l.*, p.name, coalesce(i.url, p.image) as image, v.color, v.size, v.sku from purchase_lines l
         join variants v on v.id = l.variant_id join products p on p.id = v.product_id
         left join product_images i on i.product_id = v.product_id and i.color = v.color and i.position = 1
         where l.purchase_id = $1 order by p.name, v.color, v.id`,
        [id],
      );
      const receipts = await q(
        `select g.*, s.name as staff, (
           select json_agg(json_build_object('sku', v.sku, 'accepted', x.accepted,
             'rejected', x.rejected, 'reason', x.reason))
           from goods_receipt_lines x join purchase_lines l on l.id = x.purchase_line_id
           join variants v on v.id = l.variant_id where x.receipt_id = g.id) as lines
         from goods_receipts g left join staff s on s.id = g.staff_id
         where g.purchase_id = $1 order by g.id desc`,
        [id],
      );
      const ledger = await q('select * from supplier_ledger where purchase_id = $1 order by id', [
        id,
      ]);
      return { head, lines, receipts, ledger };
    },
  },
  'purchasing.save': {
    need: 'purchasing.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const supplier = whole(body.supplier, 'Tedarikçi', 1);
      check(
        await one(q, 'select 1 from suppliers where id = $1 and active', [supplier]),
        'Tedarikçi seç.',
      );
      const values = [
        supplier,
        need(body.warehouse, 'Depo', 40),
        day(body.due_on, 'Teslim tarihi'),
        text(body.note, 500),
      ];
      let id = text(body.id, 40);
      if (id) {
        const row = await lockPurchase(q, id);
        check(row.status === 'draft', 'Yalnızca taslak düzenlenebilir.', 409);
        await q('delete from purchase_lines where purchase_id = $1', [id]);
        await q(
          `update purchase_orders set supplier_id = $2, warehouse_id = $3, due_on = $4, note = $5
           where id = $1`,
          [id, ...values],
        );
      } else {
        await q(`select pg_advisory_xact_lock(hashtext('purchase-number'))`);
        const prefix = `SA-${today().slice(2, 4)}-`;
        const { n } = await one(
          q,
          `select coalesce(max(split_part(id, '-', 3)::int), 0) + 1 as n
           from purchase_orders where id like $1`,
          [prefix + '%'],
        );
        id = prefix + String(n).padStart(4, '0');
        await q(
          `insert into purchase_orders (id, supplier_id, warehouse_id, due_on, note, staff_id)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, ...values, staff.id],
        );
      }
      await writeLines(q, id, list(body.lines, 500));
      if (body.send)
        await q(`update purchase_orders set status = 'sent', sent_at = now() where id = $1`, [id]);
      await audit(
        body.send ? 'Satın alma siparişi verildi' : 'Satın alma taslağı kaydedildi',
        'purchase',
        id,
      );
      return { id };
    },
  },
  'purchasing.status': {
    need: 'purchasing.edit',
    writes: true,
    async run({ q, body, audit }) {
      const row = await lockPurchase(q, body.id);
      const from = { sent: ['draft'], closed: ['partial', 'sent'], cancelled: ['draft', 'sent'] };
      const to = oneOf(body.to, Object.keys(from), 'Durum');
      check(from[to].includes(row.status), `Sipariş şu an: ${purchaseStatuses[row.status]}.`, 409);
      await q(
        `update purchase_orders set status = $2,
           sent_at = case when $2 = 'sent' then now() else sent_at end,
           finished_at = case when $2 = 'closed' then now() end where id = $1`,
        [row.id, to],
      );
      await audit('Satın alma durumu', 'purchase', row.id, { to });
      return {};
    },
  },
  'purchasing.receive': {
    need: 'purchasing.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const row = await lockPurchase(q, body.id);
      check(['sent', 'partial'].includes(row.status), 'Bu sipariş için mal kabul yapılamaz.', 409);
      const lines = await q(
        'select * from purchase_lines where purchase_id = $1 order by variant_id for update',
        [row.id],
      );
      const picks = new Map(list(body.lines, 500).map((line) => [line.id, line]));
      const receipt = await one(
        q,
        `insert into goods_receipts (purchase_id, document_no, note, staff_id)
         values ($1, $2, $3, $4) returning id`,
        [row.id, text(body.document_no, 60), text(body.note, 500), staff.id],
      );
      const prices = new Map();
      let value = 0,
        units = 0;
      for (const line of lines) {
        const pick = picks.get(line.id);
        const accepted = whole(pick?.accepted || 0, 'Kabul edilen', 0, 100000);
        const rejected = whole(pick?.rejected || 0, 'Reddedilen', 0, 100000);
        if (!accepted && !rejected) continue;
        check(
          accepted + rejected <= line.qty - line.received - line.rejected,
          'Gelen adet, siparişte kalandan fazla.',
        );
        units += accepted + rejected;
        value += accepted * line.unit_cost;
        await q(
          'update purchase_lines set received = received + $2, rejected = rejected + $3 where id = $1',
          [line.id, accepted, rejected],
        );
        await q(
          `insert into goods_receipt_lines (receipt_id, purchase_line_id, accepted, rejected, reason)
           values ($1, $2, $3, $4, $5)`,
          [
            receipt.id,
            line.id,
            accepted,
            rejected,
            rejected ? need(pick.reason, 'Ret nedeni') : '',
          ],
        );
        if (!accepted) continue;
        // The moving average keeps the unit cost in line with what is actually on the shelf.
        const held = await one(
          q,
          `select v.cost, v.product_id, (select coalesce(sum(on_hand), 0)::int from stock
             where variant_id = v.id) as qty from variants v where v.id = $1 for update of v`,
          [line.variant_id],
        );
        const cost = Math.round(
          (held.qty * held.cost + accepted * line.unit_cost) / (held.qty + accepted),
        );
        await moveStock(q, {
          variant: line.variant_id,
          warehouse: row.warehouse_id,
          kind: 'purchase',
          onHand: accepted,
          cost: line.unit_cost,
          ref: row.id,
          staff: staff.id,
        });
        await q('update variants set cost = $2 where id = $1', [line.variant_id, cost]);
        prices.set(held.product_id, line.unit_cost);
      }
      check(units, 'Gelen adetleri gir.');
      for (const [product, price] of prices)
        await q(
          'insert into supplier_prices (supplier_id, product_id, unit_cost) values ($1, $2, $3)',
          [row.supplier_id, product, price],
        );
      const left = await one(
        q,
        'select sum(qty - received - rejected)::int as n from purchase_lines where purchase_id = $1',
        [row.id],
      );
      await q(
        `update purchase_orders set status = $2,
           finished_at = case when $2 = 'received' then now() end where id = $1`,
        [row.id, left.n ? 'partial' : 'received'],
      );
      if (value)
        await q(
          `insert into supplier_ledger (supplier_id, purchase_id, kind, amount, due_on, reference, staff_id)
           select $1, $2, 'bill', $3, current_date + payment_days, $4, $5 from suppliers where id = $1`,
          [row.supplier_id, row.id, value, text(body.document_no, 60), staff.id],
        );
      await audit('Mal kabul', 'purchase', row.id, { units, value });
      return { left: left.n };
    },
  },
  'purchasing.suppliers': {
    need: 'purchasing.view',
    run: async ({ q }) => ({ rows: await q(`${supplierStats} order by s.active desc, s.name`) }),
  },
  'purchasing.supplier': {
    need: 'purchasing.view',
    async run({ q, body }) {
      const id = whole(body.id, 'Tedarikçi', 1);
      const head = await one(q, `${supplierStats} where s.id = $1`, [id]);
      check(head, 'Tedarikçi bulunamadı.', 404);
      return {
        head,
        ledger: await q(
          'select * from supplier_ledger where supplier_id = $1 order by at desc, id desc limit 200',
          [id],
        ),
        prices: await q(
          `select x.*, p.name, lag(x.unit_cost) over (partition by x.product_id order by x.at) as before
           from supplier_prices x join products p on p.id = x.product_id
           where x.supplier_id = $1 order by x.at desc limit 100`,
          [id],
        ),
        orders: await q(
          `select p.id, p.status, p.created_at, p.due_on, p.finished_at,
             sum(l.qty * l.unit_cost)::bigint as total
           from purchase_orders p join purchase_lines l on l.purchase_id = p.id
           where p.supplier_id = $1 group by p.id order by p.created_at desc limit 50`,
          [id],
        ),
      };
    },
  },
  'purchasing.saveSupplier': {
    need: 'purchasing.edit',
    writes: true,
    async run({ q, body, audit }) {
      const data = {
        name: need(body.name, 'Firma adı', 160),
        contact: text(body.contact, 120),
        phone: text(body.phone, 40),
        email: text(body.email, 160),
        tax_no: text(body.tax_no, 20),
        address: text(body.address, 400),
        lead_days: whole(body.lead_days, 'Tedarik süresi', 0, 365),
        payment_days: whole(body.payment_days, 'Ödeme vadesi', 0, 365),
        quality_score: body.quality_score ? whole(body.quality_score, 'Kalite puanı', 1, 5) : null,
        note: text(body.note, 1000),
        active: body.active !== false,
      };
      const id = body.id ? whole(body.id, 'Tedarikçi', 1) : null;
      check(
        !(await one(
          q,
          'select 1 from suppliers where lower(name) = lower($1) and id is distinct from $2::bigint',
          [data.name, id],
        )),
        'Bu adda bir tedarikçi zaten var.',
      );
      const keys = Object.keys(data),
        values = Object.values(data);
      const row = id
        ? await one(
            q,
            `update suppliers set ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')}
             where id = $1 returning id`,
            [id, ...values],
          )
        : await one(
            q,
            `insert into suppliers (${keys.join(', ')})
             values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
            values,
          );
      check(row, 'Tedarikçi bulunamadı.', 404);
      await audit('Tedarikçi kaydedildi', 'supplier', String(row.id));
      return row;
    },
  },
  'purchasing.ledger': {
    need: 'finance.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const kind = oneOf(body.kind, ['bill', 'payment', 'credit'], 'Kayıt türü');
      const row = await one(
        q,
        `insert into supplier_ledger (supplier_id, kind, amount, at, due_on, reference, note, staff_id)
         values ($1, $2, $3, $4::date, $5, $6, $7, $8) returning id`,
        [
          whole(body.supplier, 'Tedarikçi', 1),
          kind,
          kurus(body.amount, 'Tutar', { min: 1 }),
          day(body.at || today()),
          kind === 'bill' ? day(body.due_on, 'Vade') : null,
          text(body.reference, 120),
          text(body.note, 300),
          staff.id,
        ],
      );
      await audit('Tedarikçi hesabı', 'supplier', String(body.supplier), { kind });
      return row;
    },
  },
};
