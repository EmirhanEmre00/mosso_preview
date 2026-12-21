import { check, filters, json, kurus, like, list, need, one, oneOf, paging, text } from './kit.mjs';
import { moveStock } from './stock.mjs';
import { history, lockOrder, openRefund, portion, setStatus } from './orders.mjs';
import { notifyOrder } from './messages.mjs';

export const returnStatuses = {
  requested: 'Talep alındı',
  in_transit: 'Geri geliyor',
  inspection: 'İncelemede',
  approved: 'Onaylandı',
  refund_pending: 'Ücret iadesi bekliyor',
  completed: 'Tamamlandı',
  rejected: 'Reddedildi',
};
const unshipped = ['paid', 'to_prepare', 'preparing', 'ready_to_ship'];

export async function openReturn(
  q,
  order,
  { kind = 'return', lines, reason, description = '', exchange = null },
  staff = null,
) {
  check(
    [...unshipped, 'shipped', 'delivered'].includes(order.status),
    'Bu sipariş için iade açılamaz.',
    409,
  );
  const all = await q('select * from order_lines where order_id = $1 for update', [order.id]);
  const held = await q(
    `select l.order_line_id as id, sum(l.qty)::int as qty from return_lines l join returns r on r.id = l.return_id
      where r.order_id = $1 and r.status not in ('completed', 'rejected') group by 1`,
    [order.id],
  );
  check(lines.length, 'İade edilecek ürünü seç.');
  check(new Set(lines.map((l) => l.line)).size === lines.length, 'Ürün iki kez seçilmiş.');
  for (const pick of lines) {
    const line = all.find((l) => l.id === pick.line);
    const free = line
      ? line.qty - line.cancelled - line.returned - (held.find((h) => h.id === line.id)?.qty || 0)
      : 0;
    check(
      Number.isInteger(pick.qty) && pick.qty > 0 && pick.qty <= free,
      'İade adedi değişti, siparişi yenile.',
      409,
    );
  }
  if (kind === 'exchange') {
    check(
      lines.length === 1 && order.status === 'delivered',
      'Değişim teslim edilen tek bir ürün için açılabilir.',
    );
    const line = all.find((l) => l.id === lines[0].line);
    const variant = await one(q, 'select product_id from variants where id = $1 and active', [
      exchange,
    ]);
    check(
      variant?.product_id === line.product_id && exchange !== line.variant_id,
      'Aynı ürünün farklı renk veya bedenini seç.',
    );
  }
  const { n } = await one(q, `select count(*)::int + 1 as n from returns where order_id = $1`, [
    order.id,
  ]);
  const id = `${order.id}-${kind === 'exchange' ? 'D' : 'I'}${n}`;
  await q(
    `insert into returns (id, order_id, kind, reason, description, exchange_variant_id) values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      order.id,
      kind,
      need(reason, 'İade nedeni', 120),
      text(description, 1000),
      kind === 'exchange' ? exchange : null,
    ],
  );
  for (const pick of lines)
    await q('insert into return_lines (return_id, order_line_id, qty) values ($1, $2, $3)', [
      id,
      pick.line,
      pick.qty,
    ]);
  await history(
    q,
    order.id,
    `${kind === 'exchange' ? 'Değişim' : 'İade'} talebi açıldı · ${reason}`,
    { staff },
  );
  await notifyOrder(q, order.id, 'return_requested');
  return id;
}

async function lockReturn(q, id, from) {
  const head = await one(q, 'select order_id from returns where id = $1', [text(id, 60)]);
  check(head, 'İade kaydı bulunamadı.', 404);
  const order = await lockOrder(q, head.order_id);
  const row = await one(q, 'select * from returns where id = $1 for update', [id]);
  check(from.includes(row.status), `Bu kayıt şu an: ${returnStatuses[row.status]}.`, 409);
  return { order, row };
}
async function step(q, row, status, label, extra = {}) {
  const keys = Object.keys(extra);
  await q(
    `update returns set status = $2${keys.map((key, i) => `, ${key} = $${i + 3}`).join('')} where id = $1`,
    [row.id, status, ...Object.values(extra)],
  );
  await history(q, row.order_id, `${row.id} · ${label}`);
  if (status !== 'completed')
    await notifyOrder(q, row.order_id, 'return_updated', { durum: returnStatuses[status] });
}

async function createExchange(q, order, row, line, qty, value, staff) {
  const variant = await one(
    q,
    `select v.*, p.name, p.price, p.vat_rate from variants v join products p on p.id = v.product_id where v.id = $1`,
    [row.exchange_variant_id],
  );
  const { n } = await one(q, `select nextval('order_numbers') as n`);
  const id = 'MS-' + n;
  const gross = line.unit_price * qty;
  await q(
    `insert into orders (id, customer_id, status, warehouse_id, subtotal, discount, total, payment_method, delivery, billing, email, city, source)
     values ($1, $2, 'to_prepare', $3, $4, $5, $6, 'Değişim', $7::jsonb, $8, $9, $10, 'Değişim')`,
    [
      id,
      order.customer_id,
      order.warehouse_id,
      gross,
      gross - value,
      value,
      json(order.delivery),
      order.billing,
      order.email,
      order.city,
    ],
  );
  await q(
    `insert into order_lines (order_id, variant_id, product_id, name, color, size, sku, qty, unit_price, list_price, discount, vat_rate, unit_cost)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12)`,
    [
      id,
      variant.id,
      variant.product_id,
      variant.name,
      variant.color,
      variant.size,
      variant.sku,
      qty,
      line.unit_price,
      gross - value,
      line.vat_rate,
      variant.cost,
    ],
  );
  await moveStock(q, {
    variant: variant.id,
    warehouse: order.warehouse_id,
    kind: 'reserve',
    reserved: qty,
    ref: id,
    staff: staff?.id,
  });
  await q(
    `insert into payments (order_id, kind, provider, status, amount, reference) values ($1, 'charge', 'degisim', 'succeeded', $2, $3)`,
    [id, value, row.id],
  );
  await q(
    `insert into payments (order_id, kind, provider, status, amount, reference, return_id) values ($1, 'refund', 'degisim', 'succeeded', $2, $3, $4)`,
    [order.id, value, row.id + '-mahsup', row.id],
  );
  await history(q, id, `${order.id} siparişinin değişimi`, {
    status: 'to_prepare',
    kind: 'status',
    staff,
  });
  return id;
}

/* Accepting the goods moves stock, reduces the order and opens the refund in one transaction. */
async function approve(q, order, row, body, staff) {
  const lines = await q(
    `select x.id as pick, x.qty as picked, l.* from return_lines x join order_lines l on l.id = x.order_line_id
      where x.return_id = $1 order by l.variant_id for update of l`,
    [row.id],
  );
  const early = unshipped.includes(order.status);
  const choice = new Map(list(body.lines, 50).map((l) => [l.id, l]));
  let value = 0;
  for (const line of lines) {
    const pick = choice.get(line.pick) || { restocked: early ? 0 : line.picked, damaged: 0 };
    check(
      early ||
        (Number.isInteger(pick.restocked) &&
          Number.isInteger(pick.damaged) &&
          pick.restocked >= 0 &&
          pick.damaged >= 0 &&
          pick.restocked + pick.damaged === line.picked),
      'Her ürün için satılabilir ve hasarlı adetlerin toplamı iade adedine eşit olmalı.',
    );
    value += portion(line, line.picked);
    await q('update order_lines set returned = returned + $2 where id = $1', [
      line.id,
      line.picked,
    ]);
    const base = {
      variant: line.variant_id,
      warehouse: order.warehouse_id,
      ref: row.id,
      staff: staff?.id,
      cost: line.unit_cost,
    };
    if (early) await moveStock(q, { ...base, kind: 'release', reserved: -line.picked });
    else {
      if (pick.restocked) await moveStock(q, { ...base, kind: 'return', onHand: pick.restocked });
      if (pick.damaged)
        await moveStock(q, { ...base, kind: 'return_damaged', damaged: pick.damaged });
      await q('update return_lines set restocked = $2, damaged = $3 where id = $1', [
        line.pick,
        pick.restocked,
        pick.damaged,
      ]);
    }
  }
  await q(
    'update orders set refunded_total = refunded_total + $2, updated_at = now() where id = $1',
    [order.id, value],
  );
  const shipping =
    body.shipping_cost === undefined || body.shipping_cost === ''
      ? row.shipping_cost
      : kurus(body.shipping_cost, 'Kargo maliyeti');
  await q('update returns set refund = $2, shipping_cost = $3, decided_at = now() where id = $1', [
    row.id,
    value,
    shipping,
  ]);
  if (row.kind === 'exchange') {
    const next = await createExchange(q, order, row, lines[0], lines[0].picked, value, staff);
    await q(`update returns set exchange_order_id = $2, completed_at = now() where id = $1`, [
      row.id,
      next,
    ]);
    await step(q, row, 'completed', `Değişim siparişi ${next}`);
    return { exchange: next, refund: 0 };
  }
  const refund = await openRefund(q, order, value, { returnId: row.id, staff });
  if (refund) await step(q, row, 'refund_pending', 'Ürün kabul edildi, ücret iadesi bekliyor');
  else {
    await q('update returns set completed_at = now() where id = $1', [row.id]);
    await step(q, row, 'completed', 'İade tamamlandı');
  }
  if (early) {
    const left = await one(
      q,
      `select 1 from order_lines where order_id = $1 and qty > cancelled + returned limit 1`,
      [order.id],
    );
    if (!left)
      await setStatus(q, order, 'cancelled', staff, 'Bütün ürünler kargodan önce iade edildi');
  }
  return { refund: value };
}
export async function finishReturn(q, returnId) {
  const row = await one(
    q,
    `update returns set completed_at = now() where id = $1 and status = 'refund_pending' returning *`,
    [returnId],
  );
  if (row) await step(q, row, 'completed', 'İade tamamlandı');
}

const sorts = { requested_at: 'r.requested_at', refund: 'r.refund', status: 'r.status' };
export const actions = {
  'returns.list': {
    need: 'returns.view',
    async run({ q, body }) {
      const f = filters();
      if (body.status === 'open') f.add(`r.status not in ('completed', 'rejected')`);
      else if (body.status) f.add('r.status = ?', body.status);
      if (body.kind) f.add('r.kind = ?', body.kind);
      if (body.reason) f.add('r.reason = ?', body.reason);
      if (text(body.search))
        f.add(
          `(r.id ilike ? or o.delivery ->> 'name' ilike ? or r.tracking ilike ?)`,
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(body, sorts, 'requested_at');
      const [rows, counts] = await Promise.all([
        q(
          `select r.*, o.status as order_status, o.city, o.delivery ->> 'name' as customer, count(*) over ()::int as full_count,
             (select json_agg(json_build_object('id', x.id, 'line', l.id, 'name', l.name, 'color', l.color, 'size', l.size, 'sku', l.sku,
                'qty', x.qty, 'restocked', x.restocked, 'damaged', x.damaged, 'image', coalesce(i.url, p.image)) order by x.id)
                from return_lines x join order_lines l on l.id = x.order_line_id join products p on p.id = l.product_id
                left join product_images i on i.product_id = l.product_id and i.color = l.color and i.position = 1 where x.return_id = r.id) as lines,
             (select json_build_object('id', y.id, 'status', y.status, 'amount', y.amount) from payments y where y.return_id = r.id and y.kind = 'refund' limit 1) as payment,
             (select concat_ws(' · ', v.color, v.size) from variants v where v.id = r.exchange_variant_id) as exchange_to
           from returns r join orders o on o.id = r.order_id ${f.sql} ${page.sql}`,
          f.params,
        ),
        q('select status, count(*)::int as n from returns group by 1'),
      ]);
      return {
        rows,
        total: rows[0]?.full_count || 0,
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      };
    },
  },
  'returns.open': {
    need: 'returns.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const order = await lockOrder(q, body.order);
      const id = await openReturn(
        q,
        order,
        {
          kind: oneOf(body.kind, ['return', 'exchange'], 'Tür'),
          lines: list(body.lines, 50),
          reason: body.reason,
          description: body.description,
          exchange: body.exchange ? Number(body.exchange) : null,
        },
        staff,
      );
      await audit('İade kaydı açıldı', 'return', id);
      return { id };
    },
  },
  'returns.transit': {
    need: 'returns.edit',
    writes: true,
    async run({ q, body, audit }) {
      const { row } = await lockReturn(q, body.id, ['requested']);
      await step(q, row, 'in_transit', 'Ürün yolda', {
        tracking: need(body.tracking, 'İade takip numarası', 80),
        carrier_id: text(body.carrier, 40) || null,
      });
      await audit('İade yolda', 'return', row.id);
      return {};
    },
  },
  'returns.receive': {
    need: 'returns.edit',
    writes: true,
    async run({ q, body, audit }) {
      const { row } = await lockReturn(q, body.id, ['requested', 'in_transit']);
      await step(q, row, 'inspection', 'Ürün teslim alındı, inceleniyor');
      await audit('İade teslim alındı', 'return', row.id);
      return {};
    },
  },
  'returns.approve': {
    need: 'returns.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const { order, row } = await lockReturn(q, body.id, ['requested', 'inspection', 'approved']);
      check(
        row.status !== 'requested' || unshipped.includes(order.status),
        'Önce ürünü teslim al ve incele.',
        409,
      );
      const done = await approve(q, order, row, body, staff);
      await audit('İade kabul edildi', 'return', row.id, done);
      return done;
    },
  },
  'returns.reject': {
    need: 'returns.edit',
    writes: true,
    async run({ q, body, audit }) {
      const { row } = await lockReturn(q, body.id, ['requested', 'in_transit', 'inspection']);
      const decision = need(body.reason, 'Ret nedeni', 500);
      await step(q, row, 'rejected', `Reddedildi: ${decision}`, {
        decision,
        decided_at: new Date().toISOString(),
      });
      await audit('İade reddedildi', 'return', row.id, { decision });
      return {};
    },
  },
  'returns.insights': {
    need: 'returns.view',
    async run({ q, body }) {
      const days = Math.min(Math.max(Number(body.days) || 90, 7), 730);
      const by = (column, extra = '') => `
        select ${column} as label, sum(l.sold)::int as sold, sum(l.returned)::int as returned, sum(l.gross - l.net)::bigint as amount
          from sales_lines l ${extra} where l.placed_at > now() - $1 * interval '1 day'
         group by 1 having sum(l.returned) > 0 order by sum(l.returned)::numeric / sum(l.sold) desc limit 12`;
      const [products, sizes, colors, suppliers, reasons, cost] = await Promise.all([
        q(by('l.name'), [days]),
        q(by('l.size'), [days]),
        q(by('l.color'), [days]),
        q(
          by(
            's.name',
            `join lateral (select u.name from purchase_lines pl join purchase_orders po on po.id = pl.purchase_id
               join suppliers u on u.id = po.supplier_id where pl.variant_id = l.variant_id order by po.created_at desc limit 1) s on true`,
          ),
          [days],
        ),
        q(
          `select reason as label, count(*)::int as n from returns where requested_at > now() - $1 * interval '1 day' group by 1 order by 2 desc`,
          [days],
        ),
        one(
          q,
          `select count(*)::int as n, coalesce(sum(r.refund), 0)::bigint as refund, coalesce(sum(r.shipping_cost), 0)::bigint as shipping,
             coalesce(sum((select sum(x.damaged * l.unit_cost) from return_lines x join order_lines l on l.id = x.order_line_id where x.return_id = r.id)), 0)::bigint as damaged,
             coalesce(sum((select sum(s.cost) from shipments s where s.order_id = r.order_id and s.direction = 'out')), 0)::bigint as outbound
           from returns r where r.status = 'completed' and r.completed_at > now() - $1 * interval '1 day'`,
          [days],
        ),
      ]);
      return { products, sizes, colors, suppliers, reasons, cost };
    },
  },
};
