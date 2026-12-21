import {
  check,
  filters,
  kurus,
  like,
  need,
  one,
  oneOf,
  paging,
  text,
  whole,
  list,
} from './kit.mjs';
import { deliverOrder, history, lockOrder } from './orders.mjs';

export const shipmentStatuses = {
  handed_over: 'Kargoya teslim edildi',
  in_transit: 'Yolda',
  out_for_delivery: 'Dağıtımda',
  delivered: 'Teslim edildi',
  undelivered: 'Teslim edilemedi',
  returned: 'Gönderene dönüyor',
};

/* Manual updates and carrier connections both come through here. */
export async function applyShipmentUpdate(
  q,
  id,
  { status, place = '', note = '', at = null, source = 'manual' },
  staff = null,
) {
  oneOf(status, Object.keys(shipmentStatuses), 'Kargo durumu');
  const head = await one(q, 'select order_id from shipments where id = $1', [id]);
  check(head, 'Gönderi bulunamadı.', 404);
  const order = await lockOrder(q, head.order_id);
  const row = await one(q, 'select * from shipments where id = $1 for update', [id]);
  check(row.status !== 'delivered', 'Gönderi zaten teslim edildi.', 409);
  if (row.status === status && source !== 'manual') return false;
  const when = at || new Date().toISOString();
  await q(
    'insert into shipment_events (shipment_id, at, status, place, note, source) values ($1, $2, $3, $4, $5, $6)',
    [id, when, status, text(place, 120), text(note, 300), source],
  );
  await q(
    `update shipments set status = $2, checked_at = now(), delivered_at = case when $2 = 'delivered' then $3::timestamptz end where id = $1`,
    [id, status, when],
  );
  if (status === 'delivered' && row.direction === 'out' && order.status === 'shipped')
    await deliverOrder(q, order, staff, 'Kargo teslim etti');
  else
    await history(q, order.id, `${shipmentStatuses[status]}${place ? ' · ' + place : ''}`, {
      staff,
    });
  return true;
}

const late = `s.status not in ('delivered', 'returned') and s.promised_on < current_date`;
const sorts = {
  shipped_at: 's.shipped_at',
  promised_on: 's.promised_on',
  cost: 's.cost',
  status: 's.status',
};
export const actions = {
  'shipping.list': {
    need: 'shipping.view',
    async run({ q, body }) {
      const f = filters();
      if (body.view === 'late') f.add(late);
      if (body.view === 'problem') f.add(`s.status in ('undelivered', 'returned')`);
      if (body.view === 'moving')
        f.add(`s.status in ('handed_over', 'in_transit', 'out_for_delivery')`);
      if (body.view === 'delivered') f.add(`s.status = 'delivered'`);
      if (body.carrier) f.add('s.carrier_id = ?', body.carrier);
      if (text(body.search))
        f.add(
          `(s.tracking ilike ? or s.order_id ilike ? or o.delivery ->> 'name' ilike ?)`,
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(body, sorts, 'shipped_at');
      const [rows, counts] = await Promise.all([
        q(
          `select s.*, k.name as carrier, k.tracking_url, k.adapter, o.city, o.delivery ->> 'name' as customer, (${late}) as late, count(*) over ()::int as full_count
             from shipments s join carriers k on k.id = s.carrier_id join orders o on o.id = s.order_id ${f.sql} ${page.sql}`,
          f.params,
        ),
        one(
          q,
          `select count(*) filter (where ${late})::int as late, count(*) filter (where s.status in ('undelivered', 'returned'))::int as problem,
             count(*) filter (where s.status in ('handed_over', 'in_transit', 'out_for_delivery'))::int as moving,
             count(*) filter (where s.status = 'delivered')::int as delivered from shipments s`,
        ),
      ]);
      return { rows, total: rows[0]?.full_count || 0, counts };
    },
  },
  'shipping.update': {
    need: 'shipping.edit',
    writes: true,
    batch: true,
    async run({ body, staff, each, audit }) {
      return each(list(body.ids, 200), async (q, id) => {
        await applyShipmentUpdate(q, whole(id, 'Gönderi', 1), body, staff);
        await audit('Kargo durumu', 'shipment', String(id), { status: body.status }, q);
      });
    },
  },
  'shipping.carriers': {
    need: 'shipping.view',
    run: async ({ q }) => ({
      rows: await q(
        `select k.*, count(s.id)::int as shipments, coalesce(avg(s.cost), 0)::bigint as average_cost,
           round(avg(extract(epoch from s.delivered_at - s.shipped_at) / 86400)::numeric, 1) as average_days,
           round(100.0 * count(s.id) filter (where s.delivered_at::date <= s.promised_on) / nullif(count(s.id) filter (where s.delivered_at is not null), 0), 1) as on_time,
           round(100.0 * count(s.id) filter (where s.status in ('undelivered', 'returned')) / nullif(count(s.id), 0), 1) as problem_rate
         from carriers k left join shipments s on s.carrier_id = k.id and s.direction = 'out' group by k.id order by k.active desc, k.name`,
      ),
    }),
  },
  'shipping.saveCarrier': {
    need: 'shipping.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id =
        text(body.id, 40) ||
        need(body.name, 'Firma adı', 80)
          .toLocaleLowerCase('tr')
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30) +
          '-' +
          Date.now().toString(36).slice(-3);
      const url = text(body.tracking_url, 300);
      check(!url || /^https:\/\//.test(url), 'Takip adresi https ile başlamalı.');
      await q(
        `insert into carriers (id, name, tracking_url, base_price, desi_included, price_per_desi, return_price, promised_days, active)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (id) do update set name = $2, tracking_url = $3, base_price = $4, desi_included = $5, price_per_desi = $6, return_price = $7, promised_days = $8, active = $9`,
        [
          id,
          need(body.name, 'Firma adı', 80),
          url,
          kurus(body.base_price, 'Taban ücret'),
          Number(body.desi_included) || 1,
          kurus(body.price_per_desi, 'Desi ücreti'),
          kurus(body.return_price, 'İade ücreti'),
          whole(body.promised_days, 'Teslim süresi', 1, 60),
          body.active !== false,
        ],
      );
      await audit('Kargo firması kaydedildi', 'carrier', id);
      return { id };
    },
  },
  'shipping.print': {
    need: 'shipping.view',
    async run({ q, body, staff }) {
      const ids = list(body.ids, 500);
      check(ids.length, 'Yazdırılacak sipariş seç.');
      const [orders, company] = await Promise.all([
        q(
          `select o.id, o.status, o.placed_at, o.delivery, o.delivery_note, o.total, o.cancelled_total, o.refunded_total, o.payment_method, o.printed_at,
             (select json_agg(json_build_object('name', l.name, 'color', l.color, 'size', l.size, 'sku', l.sku, 'barcode', v.barcode, 'qty', l.qty - l.cancelled - l.returned,
                'bin', coalesce(s.bin, ''), 'price', l.unit_price) order by s.bin, l.name) from order_lines l join variants v on v.id = l.variant_id
                left join stock s on s.variant_id = l.variant_id and s.warehouse_id = o.warehouse_id where l.order_id = o.id and l.qty > l.cancelled + l.returned) as lines,
             (select json_build_object('carrier', k.name, 'tracking', s.tracking, 'barcode', s.carrier_barcode, 'packages', s.packages, 'desi', s.desi)
                from shipments s join carriers k on k.id = s.carrier_id where s.order_id = o.id and s.direction = 'out' order by s.id desc limit 1) as shipment,
             (select json_agg(json_build_object('id', r.id, 'status', r.status, 'reason', r.reason)) from returns r where r.order_id = o.id) as returns
           from orders o where o.id = any($1::text[]) order by array_position($1::text[], o.id)`,
          [ids],
        ),
        one(q, `select value from settings where key = 'company'`),
      ]);
      return { orders, company: company?.value || {}, by: staff.name };
    },
  },
  'shipping.printed': {
    need: 'shipping.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const ids = list(body.ids, 500);
      const kind = oneOf(body.kind, ['pick', 'list', 'label'], 'Çıktı türü');
      await q(
        `update orders set ${kind === 'label' ? 'label_printed_at' : 'printed_at'} = now() where id = any($1::text[])`,
        [ids],
      );
      await q('insert into print_log (kind, order_ids, staff_id) values ($1, $2::text[], $3)', [
        kind,
        ids,
        staff.id,
      ]);
      await audit('Yazdırıldı olarak işaretlendi', 'print', kind, { count: ids.length });
      return {};
    },
  },
};
