import {
  check,
  filters,
  json,
  kurus,
  like,
  list,
  need,
  one,
  oneOf,
  paging,
  text,
  whole,
} from './kit.mjs';
import { moveStock, inOrder } from './stock.mjs';
import { quote } from './pricing.mjs';
import { notifyOrder } from './messages.mjs';
import { allowed, maskName, maskPhone, maskMail } from './security.mjs';

export const statuses = {
  pending_payment: 'Ödeme bekliyor',
  paid: 'Ödeme alındı',
  to_prepare: 'Hazırlanacak',
  preparing: 'Hazırlanıyor',
  ready_to_ship: 'Kargoya verilecek',
  shipped: 'Kargoya verildi',
  delivered: 'Teslim edildi',
  cancelled: 'İptal edildi',
};
const floor = ['paid', 'to_prepare', 'preparing', 'ready_to_ship'];
const canMove = (from, to) => {
  const a = floor.indexOf(from),
    b = floor.indexOf(to);
  return a >= 0 && b >= 0 && (b > a || b === a - 1);
};
export const lineTotal = (line) => line.unit_price * line.qty - line.discount;
/* Value of n more units of a line. Cumulative rounding makes the parts add up to the line total. */
export function portion(line, n) {
  const gone = line.cancelled + line.returned;
  const upto = (k) => Math.round((lineTotal(line) * k) / line.qty);
  return upto(gone + n) - upto(gone);
}

export async function history(
  q,
  order,
  body,
  { status = null, kind = 'event', staff = null } = {},
) {
  await q(
    `insert into order_history (order_id, kind, status, body, staff_id, staff_name) values ($1, $2, $3, $4, $5, $6)`,
    [order, kind, status, body, staff?.id || null, staff?.name || null],
  );
}
export async function lockOrder(q, id, expected) {
  const order = await one(q, 'select * from orders where id = $1 for update', [text(id, 40)]);
  check(order, 'Sipariş bulunamadı.', 404);
  check(
    !expected || order.status === expected,
    `${order.id} bu sırada değişti, şimdi: ${statuses[order.status]}.`,
    409,
  );
  return order;
}
export async function setStatus(q, order, status, staff, note = '') {
  await q('update orders set status = $2, updated_at = now() where id = $1', [order.id, status]);
  await history(q, order.id, note || statuses[status], { status, kind: 'status', staff });
  order.status = status;
}

/* Creates the order, reserves stock and records the payment attempt in one transaction. */
export async function placeOrder(q, input) {
  if (input.clientKey) {
    // Two identical requests wait for each other, and the second gets the first one's order.
    await q('select pg_advisory_xact_lock(hashtextextended($1, 0))', [input.clientKey]);
    const before = await one(q, 'select id, customer_id from orders where client_key = $1', [
      input.clientKey,
    ]);
    if (before) {
      check(before.customer_id === input.customer, 'Bu sipariş numarası kullanımda.');
      return { id: before.id, repeated: true };
    }
  }
  const price = await quote(q, {
    rows: input.rows,
    coupon: input.coupon,
    customer: input.customer,
    lock: true,
  });
  check(
    input.expectedTotal === undefined || input.expectedTotal === price.total,
    'Fiyat veya indirim değişti. Sepetini yenileyip tekrar dene.',
    409,
  );
  const warehouse = await one(
    q,
    `select id from warehouses where sellable and active order by id = (select value ->> 'id' from settings where key = 'main_warehouse') desc nulls last, id limit 1`,
  );
  const { n } = await one(q, `select nextval('order_numbers') as n`);
  const id = 'MS-' + n;
  await q(
    `insert into orders (id, customer_id, visitor_id, status, placed_at, warehouse_id, subtotal, discount, shipping_fee,
       total, coupon, campaign_id, payment_method, delivery, billing, delivery_note, email, city, source, device,
       contract_version, client_key)
     values ($1, $2, $3, 'pending_payment', coalesce($4, now()), $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $17, $18, $19, $20, $21)`,
    [
      id,
      input.customer,
      input.visitor || null,
      input.at || null,
      warehouse.id,
      price.subtotal,
      price.discount,
      price.fee,
      price.total,
      price.coupon,
      price.campaign?.id || null,
      input.paymentMethod,
      json(input.delivery),
      input.billing || '',
      text(input.note, 500),
      input.email || '',
      input.delivery.city || '',
      input.source || '',
      input.device || '',
      input.contractVersion || '',
      input.clientKey || null,
    ],
  );
  for (const line of inOrder(price.lines, 'variant_id')) {
    await q(
      `insert into order_lines (order_id, variant_id, product_id, name, color, size, sku, qty, unit_price, list_price, discount, vat_rate, unit_cost)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        line.variant_id,
        line.product_id,
        line.name,
        line.color,
        line.size,
        line.sku,
        line.qty,
        line.price,
        line.list_price,
        line.discount,
        line.vat_rate,
        line.cost,
      ],
    );
    await moveStock(q, {
      variant: line.variant_id,
      warehouse: warehouse.id,
      kind: 'reserve',
      reserved: line.qty,
      ref: id,
    });
  }
  await history(q, id, 'Sipariş mağazadan geldi', { status: 'pending_payment', kind: 'status' });
  await notifyOrder(q, id, 'order_placed');
  return { id, total: price.total };
}

export async function recordPayment(q, order, payment, staff = null) {
  check(order.status === 'pending_payment', 'Bu siparişin ödemesi zaten işlendi.', 409);
  check(payment.amount === order.total, 'Ödeme tutarı sipariş toplamıyla aynı olmalı.');
  await q(
    `insert into payments (order_id, kind, provider, status, amount, fee, reference, test, staff_id)
     values ($1, 'charge', $2, 'succeeded', $3, $4, $5, $6, $7)`,
    [
      order.id,
      payment.provider,
      payment.amount,
      payment.fee || 0,
      payment.reference || '',
      !!payment.test,
      staff?.id || null,
    ],
  );
  await setStatus(q, order, 'paid', staff);
  await notifyOrder(q, order.id, 'payment_received');
}

/* A refund stays pending until somebody, or a connected provider, confirms the money was sent. */
export async function openRefund(q, order, amount, { returnId = null, staff = null } = {}) {
  if (!amount) return null;
  const charge = await one(
    q,
    `select provider, test from payments where order_id = $1 and kind = 'charge' and status = 'succeeded' limit 1`,
    [order.id],
  );
  if (!charge) return null;
  return one(
    q,
    `insert into payments (order_id, kind, provider, status, amount, test, return_id, staff_id)
     values ($1, 'refund', $2, 'pending', $3, $4, $5, $6) returning id`,
    [order.id, charge.provider, amount, charge.test, returnId, staff?.id || null],
  );
}

export async function cancelLines(q, order, picks, { staff = null, reason = '' } = {}) {
  check(
    ['pending_payment', ...floor].includes(order.status),
    'Kargoya verilen sipariş iptal edilemez, iade açılmalı.',
    409,
  );
  const lines = await q(
    'select * from order_lines where order_id = $1 order by variant_id for update',
    [order.id],
  );
  const open = await q(
    `select l.order_line_id, sum(l.qty)::int as qty from return_lines l join returns r on r.id = l.return_id
      where r.order_id = $1 and r.status not in ('completed', 'rejected') group by 1`,
    [order.id],
  );
  const held = new Map(open.map((row) => [row.order_line_id, row.qty]));
  const free = (line) => line.qty - line.cancelled - line.returned - (held.get(line.id) || 0);
  const chosen = picks
    ? picks.map((pick) => {
        const line = lines.find((l) => l.id === pick.line);
        check(
          line && Number.isInteger(pick.qty) && pick.qty > 0 && pick.qty <= free(line),
          'İptal adedi değişti, siparişi yenile.',
          409,
        );
        return { line, qty: pick.qty };
      })
    : lines.filter((line) => free(line) > 0).map((line) => ({ line, qty: free(line) }));
  check(
    chosen.length && new Set(chosen.map((c) => c.line.id)).size === chosen.length,
    'İptal edilecek ürün kalmadı.',
    409,
  );
  let amount = 0;
  for (const { line, qty } of chosen.sort((a, b) => a.line.variant_id - b.line.variant_id)) {
    amount += portion(line, qty);
    line.cancelled += qty;
    await q('update order_lines set cancelled = $2 where id = $1', [line.id, line.cancelled]);
    await moveStock(q, {
      variant: line.variant_id,
      warehouse: order.warehouse_id,
      kind: 'release',
      reserved: -qty,
      ref: order.id,
      note: reason,
      staff: staff?.id,
    });
  }
  const all = lines.every((line) => line.cancelled === line.qty);
  if (all) amount = order.total - order.cancelled_total - order.refunded_total;
  await q(
    'update orders set cancelled_total = cancelled_total + $2, updated_at = now() where id = $1',
    [order.id, amount],
  );
  if (order.status !== 'pending_payment') await openRefund(q, order, amount, { staff });
  const count = chosen.reduce((n, c) => n + c.qty, 0);
  if (all)
    await setStatus(
      q,
      order,
      'cancelled',
      staff,
      reason ? `İptal: ${reason}` : 'Sipariş iptal edildi',
    );
  else
    await history(q, order.id, `${count} ürün iptal edildi${reason ? ': ' + reason : ''}`, {
      staff,
    });
  await notifyOrder(q, order.id, 'order_cancelled');
  return { amount, all };
}

export async function shipOrder(
  q,
  order,
  { carrier, tracking, desi, packages = 1, barcode = '' },
  staff,
) {
  check(
    order.status === 'ready_to_ship' || order.status === 'preparing',
    'Sipariş kargoya hazır değil.',
    409,
  );
  const open = await one(
    q,
    `select 1 from returns where order_id = $1 and status not in ('completed', 'rejected') limit 1`,
    [order.id],
  );
  check(!open, 'Önce açık iade talebini sonuçlandır.', 409);
  const c = await one(q, 'select * from carriers where id = $1 and active', [carrier]);
  check(c, 'Kargo firmasını seç.');
  const number = need(tracking, 'Takip numarası', 80);
  check(
    !(await one(q, 'select 1 from shipments where carrier_id = $1 and tracking = $2', [
      c.id,
      number,
    ])),
    'Bu takip numarası daha önce kullanıldı.',
    409,
  );
  const lines = await q(
    `select l.*, v.desi from order_lines l join variants v on v.id = l.variant_id where l.order_id = $1 order by l.variant_id`,
    [order.id],
  );
  let weight = 0;
  for (const line of lines) {
    const qty = line.qty - line.cancelled - line.returned;
    if (!qty) continue;
    weight += line.desi * qty;
    await moveStock(q, {
      variant: line.variant_id,
      warehouse: order.warehouse_id,
      kind: 'ship',
      onHand: -qty,
      reserved: -qty,
      ref: order.id,
      staff: staff?.id,
    });
  }
  const size = Number(desi) > 0 ? Number(desi) : Math.max(1, Math.round(weight * 100) / 100);
  check(size <= 1000, 'Desi geçerli değil.');
  const cost = c.base_price + Math.round(Math.max(0, size - c.desi_included) * c.price_per_desi);
  const shipment = await one(
    q,
    `insert into shipments (order_id, carrier_id, tracking, desi, cost, packages, promised_on, carrier_barcode)
     values ($1, $2, $3, $4, $5, $6, current_date + $7::int, $8) returning id`,
    [
      order.id,
      c.id,
      number,
      size,
      cost,
      whole(packages, 'Paket sayısı', 1, 50),
      c.promised_days,
      text(barcode, 120),
    ],
  );
  await q(
    `insert into shipment_events (shipment_id, status, note) values ($1, 'handed_over', 'Kargoya verildi')`,
    [shipment.id],
  );
  await setStatus(q, order, 'shipped', staff, `${c.name} · ${number}`);
  await notifyOrder(q, order.id, 'order_shipped', {
    kargo: c.name,
    takip: number,
    baglanti: c.tracking_url.replace('{takip}', encodeURIComponent(number)),
  });
  return shipment;
}
export async function deliverOrder(q, order, staff, note = '') {
  check(order.status === 'shipped', 'Sipariş kargoda değil.', 409);
  await setStatus(q, order, 'delivered', staff, note);
  await notifyOrder(q, order.id, 'order_delivered');
}

const openReturn = `exists (select 1 from returns r where r.order_id = o.id and r.status not in ('completed', 'rejected'))`;
const sorts = {
  placed_at: 'o.placed_at',
  total: 'o.total',
  id: 'o.id',
  status: 'o.status',
  customer: 'c.name',
  city: 'o.city',
};

export function orderFilters(body) {
  const f = filters();
  if (body.status === 'returning') f.add(openReturn);
  else if (body.status) f.add('o.status = ?', body.status);
  const ids = list(body.ids, 1000);
  if (ids.length) f.add('o.id = any(?::text[])', ids);
  if (body.from)
    f.add(`o.placed_at >= (?::date)::timestamp at time zone 'Europe/Istanbul'`, body.from);
  if (body.to)
    f.add(`o.placed_at < (?::date + 1)::timestamp at time zone 'Europe/Istanbul'`, body.to);
  if (body.city) f.add('o.city = ?', body.city);
  if (body.payment) f.add('o.payment_method = ?', body.payment);
  if (body.customer) f.add('o.customer_id = ?::uuid', body.customer);
  if (body.product)
    f.add(
      'exists (select 1 from order_lines x where x.order_id = o.id and x.product_id = ?)',
      body.product,
    );
  if (body.printed === 'no') f.add('o.printed_at is null');
  if (body.printed === 'yes') f.add('o.printed_at is not null');
  if (body.min) f.add('o.total >= ?', kurus(body.min));
  if (body.max) f.add('o.total <= ?', kurus(body.max));
  if (text(body.search)) {
    const s = like(body.search);
    f.add(
      `(o.id ilike ? or o.delivery ->> 'name' ilike ? or o.delivery ->> 'phone' ilike ? or o.email ilike ?
        or exists (select 1 from shipments s where s.order_id = o.id and s.tracking ilike ?)
        or exists (select 1 from order_lines x where x.order_id = o.id and (x.name ilike ? or x.sku ilike ?)))`,
      s,
      s,
      s,
      s,
      s,
      s,
      s,
    );
  }
  return f;
}
export const orderSelect = `
  select o.id, o.status, o.placed_at, o.total, o.cancelled_total, o.refunded_total, o.city, o.payment_method,
    o.customer_id, o.delivery ->> 'name' as customer, o.printed_at, o.label_printed_at, o.source, o.coupon,
    o.delivery_note <> '' as has_note, ${openReturn} as returning,
    (select json_agg(json_build_object('name', l.name, 'color', l.color, 'size', l.size, 'qty', l.qty - l.cancelled,
       'image', coalesce(i.url, p.image)) order by l.id) from order_lines l join products p on p.id = l.product_id
       left join product_images i on i.product_id = l.product_id and i.color = l.color and i.position = 1 where l.order_id = o.id) as lines,
    (select json_build_object('carrier', k.name, 'tracking', s.tracking, 'status', s.status, 'promised_on', s.promised_on)
       from shipments s join carriers k on k.id = s.carrier_id where s.order_id = o.id and s.direction = 'out'
       order by s.id desc limit 1) as shipment`;

const guard = (staff, row) => {
  if (allowed(staff.permissions, 'customers.view') || allowed(staff.permissions, 'shipping.edit'))
    return row;
  return { ...row, customer: maskName(row.customer) };
};

export const actions = {
  'orders.list': {
    need: 'orders.view',
    async run({ q, body, staff }) {
      const f = orderFilters(body);
      const page = paging(body, sorts, 'placed_at');
      const [rows, counts, sums] = await Promise.all([
        q(
          `${orderSelect} from orders o left join customers c on c.id = o.customer_id ${f.sql} ${page.sql}`,
          f.params,
        ),
        q(`select status, count(*)::int as n from orders group by 1 union all
           select 'returning', count(distinct order_id)::int from returns where status not in ('completed', 'rejected')`),
        q(
          `select count(*)::int as n, coalesce(sum(o.total - o.cancelled_total - o.refunded_total), 0)::bigint as net from orders o ${f.sql}`,
          f.params,
        ),
      ]);
      return {
        rows: rows.map((row) => guard(staff, row)),
        total: sums[0].n,
        net: sums[0].net,
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      };
    },
  },
  'orders.get': {
    need: 'orders.view',
    async run({ q, body, staff }) {
      const id = text(body.id, 40);
      const order = await one(
        q,
        `select o.*, c.name as customer_name from orders o left join customers c on c.id = o.customer_id where o.id = $1`,
        [id],
      );
      check(order, 'Sipariş bulunamadı.', 404);
      const [lines, log, payments, shipments, returns, messages, invoices] = await Promise.all([
        q(
          `select l.*, coalesce(i.url, p.image) as image, v.barcode, s.bin, s.on_hand, s.reserved from order_lines l
             left join product_images i on i.product_id = l.product_id and i.color = l.color and i.position = 1
             join products p on p.id = l.product_id join variants v on v.id = l.variant_id
             left join stock s on s.variant_id = l.variant_id and s.warehouse_id = $2
            where l.order_id = $1 order by l.id`,
          [id, order.warehouse_id],
        ),
        q('select * from order_history where order_id = $1 order by at desc, id desc', [id]),
        q('select * from payments where order_id = $1 order by at, id', [id]),
        q(
          `select s.*, k.name as carrier, k.tracking_url,
             (select json_agg(e order by e.at desc, e.id desc) from shipment_events e where e.shipment_id = s.id) as events
             from shipments s join carriers k on k.id = s.carrier_id where s.order_id = $1 order by s.id`,
          [id],
        ),
        q(
          `select r.*, (select json_agg(json_build_object('name', l.name, 'color', l.color, 'size', l.size, 'qty', x.qty))
             from return_lines x join order_lines l on l.id = x.order_line_id where x.return_id = r.id) as lines
             from returns r where r.order_id = $1 order by r.requested_at desc`,
          [id],
        ),
        q(
          'select id, channel, subject, body, status, created_at, sent_at from messages where order_id = $1 order by created_at desc',
          [id],
        ),
        q('select * from invoices where order_id = $1 order by id', [id]),
      ]);
      if (
        !allowed(staff.permissions, 'customers.view') &&
        !allowed(staff.permissions, 'shipping.edit')
      ) {
        order.delivery = {
          city: order.delivery.city,
          name: maskName(order.delivery.name),
          phone: maskPhone(order.delivery.phone),
        };
        order.email = maskMail(order.email);
        order.billing = '';
        order.customer_name = maskName(order.customer_name);
      }
      return { order, lines, history: log, payments, shipments, returns, messages, invoices };
    },
  },
  'orders.move': {
    need: 'orders.edit',
    writes: true,
    batch: true,
    /* Each order succeeds or is reported on its own, so one stale row does not block the rest. */
    async run({ body, staff, each, audit }) {
      const to = oneOf(body.to, [...floor, 'delivered'], 'Durum');
      const ids = list(body.ids, 200);
      check(ids.length, 'Sipariş seç.');
      return each(ids, async (q, id) => {
        const order = await lockOrder(q, id, ids.length === 1 ? body.expected : undefined);
        if (to === 'delivered') {
          await deliverOrder(q, order, staff);
          await q(
            `update shipments set status = 'delivered', delivered_at = now() where order_id = $1 and direction = 'out' and delivered_at is null`,
            [order.id],
          );
        } else {
          check(
            canMove(order.status, to),
            `${statuses[order.status]} durumundan ${statuses[to]} durumuna geçilemez.`,
            409,
          );
          const from = order.status;
          await setStatus(q, order, to, staff);
          if (to === 'preparing' && floor.indexOf(from) < 2)
            await notifyOrder(q, order.id, 'order_preparing');
        }
        await audit('Sipariş durumu değişti', 'order', order.id, { to }, q);
      });
    },
  },
  'orders.ship': {
    need: 'orders.edit',
    writes: true,
    batch: true,
    async run({ body, staff, each, audit }) {
      const items = list(body.items, 200);
      check(items.length, 'Sipariş seç.');
      return each(
        items,
        async (q, item) => {
          const order = await lockOrder(q, item.id);
          await shipOrder(q, order, { ...item, carrier: item.carrier || body.carrier }, staff);
          await audit('Kargoya verildi', 'order', order.id, { tracking: item.tracking }, q);
        },
        (item) => item.id,
      );
    },
  },
  'orders.cancel': {
    need: 'orders.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const order = await lockOrder(q, body.id);
      const picks = body.lines
        ? list(body.lines, 50).map((l) => ({ line: l.line, qty: l.qty }))
        : null;
      const done = await cancelLines(q, order, picks, {
        staff,
        reason: need(body.reason, 'İptal nedeni', 300),
      });
      await audit('Sipariş iptali', 'order', order.id, { amount: done.amount });
      return done;
    },
  },
  'orders.note': {
    need: 'orders.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const order = await lockOrder(q, body.id);
      await history(q, order.id, need(body.body, 'Not', 1000), { kind: 'note', staff });
      await audit('Sipariş notu', 'order', order.id);
      return {};
    },
  },
  'orders.payment': {
    need: 'finance.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const order = await lockOrder(q, body.id);
      await recordPayment(
        q,
        order,
        {
          provider: oneOf(body.provider, ['havale', 'kapida', 'diger'], 'Ödeme türü'),
          amount: order.total,
          reference: need(body.reference, 'Dekont veya işlem numarası', 120),
        },
        staff,
      );
      await audit('Ödeme elle kaydedildi', 'order', order.id, { reference: body.reference });
      return {};
    },
  },
  'orders.refundDone': {
    need: 'finance.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const row = await one(
        q,
        `select * from payments where id = $1 and kind = 'refund' for update`,
        [whole(body.payment, 'Kayıt', 1)],
      );
      check(row?.status === 'pending', 'Bu ücret iadesi zaten sonuçlandı.', 409);
      const reference = need(body.reference, 'İade işlem numarası', 120);
      await q(
        `update payments set status = 'succeeded', reference = $2, at = now(), staff_id = $3 where id = $1`,
        [row.id, reference, staff.id],
      );
      await history(q, row.order_id, `Ücret iadesi yapıldı · ${reference}`, { staff });
      await notifyOrder(q, row.order_id, 'refund_done');
      if (row.return_id) {
        const { finishReturn } = await import('./returns.mjs');
        await finishReturn(q, row.return_id);
      }
      await audit('Ücret iadesi işlendi', 'order', row.order_id, { amount: row.amount, reference });
      return {};
    },
  },
};
