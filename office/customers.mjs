import { check, filters, like, list, need, one, oneOf, paging, text } from './kit.mjs';
import { stopMarketing } from './messages.mjs';

export const segments = {
  vip: ['VIP', 'En az 3 sipariş, harcamada ilk %10, son 120 günde alışveriş'],
  new: ['Yeni', 'İlk siparişini son 30 günde verdi'],
  loyal: ['Sadık', 'En az 4 sipariş, son 120 günde alışveriş'],
  high_spender: ['Yüksek harcayan', 'Toplam harcamada ilk %20'],
  at_risk: ['Kayıp riski', 'Alışveriş aralığının çok üzerinde sessiz'],
  dormant: ['Uzun süredir yok', 'Son siparişi 180 günden eski'],
  potential: ['Potansiyel', 'Son 30 günde favori veya sepet, sipariş yok'],
  no_order: ['Siparişi yok', 'Üye oldu, henüz almadı'],
};

/* Consent is a log, never an edit: every change adds a row with the text version that was shown. */
export async function setConsent(q, customer, purpose, granted, { source, version = '' }) {
  const column = { analysis: 'analysis_ok', email: 'email_ok', sms: 'sms_ok' }[purpose];
  check(column, 'İzin türü geçerli değil.');
  const before = await one(q, `select ${column} as ok from customers where id = $1 for update`, [
    customer,
  ]);
  check(before, 'Müşteri bulunamadı.', 404);
  if (before.ok === granted) return false;
  await q(`update customers set ${column} = $2 where id = $1`, [customer, granted]);
  await q(
    `insert into consents (customer_id, purpose, granted, text_version, source, iys_status)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      customer,
      purpose,
      granted,
      version,
      source,
      purpose === 'analysis' ? 'not_required' : 'not_connected',
    ],
  );
  if (!granted && purpose === 'analysis') await forgetBehaviour(q, customer);
  if (!granted && purpose !== 'analysis') await stopMarketing(q, customer, purpose);
  return true;
}

/* Cuts the link between a person and their browsing. The anonymous totals stay usable. */
export async function forgetBehaviour(q, customer) {
  await q(
    `update events set customer_id = null, visitor_id = 'x' || md5(visitor_id || gen_random_uuid()::text)
     where customer_id = $1`,
    [customer],
  );
  await q('delete from carts where customer_id = $1', [customer]);
  await q('update visitors set customer_id = null, analysis_ok = false where customer_id = $1', [
    customer,
  ]);
}

const sorts = {
  name: 'c.name',
  orders: 's.orders',
  spent: 's.spent',
  basket: 's.basket',
  last_order_at: 's.last_order_at',
  created_at: 'c.created_at',
  churn: 's.churn',
  yearly_value: 's.yearly_value',
};
export function customerFilters(body) {
  const f = filters();
  f.add('c.anonymized_at is null');
  if (body.segment) f.add('? = any(s.segments)', body.segment);
  if (body.city) f.add('c.city = ?', body.city);
  if (body.tag) f.add('? = any(c.tags)', body.tag);
  if (['analysis', 'email', 'sms'].includes(body.consent)) f.add(`c.${body.consent}_ok`);
  if (body.r) f.add('s.r = ?', Number(body.r));
  if (body.f) f.add('s.f = ?', Number(body.f));
  if (text(body.search))
    f.add(
      '(c.name ilike ? or c.email ilike ? or c.phone ilike ?)',
      ...Array(3).fill(like(body.search)),
    );
  return f;
}

export const actions = {
  'customers.list': {
    need: 'customers.view',
    async run({ q, body }) {
      const f = customerFilters(body);
      const page = paging(body, sorts, 'last_order_at');
      const rows = await q(
        `select c.id, c.name, c.email, c.phone, c.city, c.tags, c.created_at, c.analysis_ok, c.email_ok,
           c.sms_ok, s.orders, s.spent, s.basket, s.last_order_at, s.churn, s.yearly_value, s.segments,
           s.r, s.f, s.m, count(*) over ()::int as full_count
         from customers c join customer_segments s on s.id = c.id ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0 };
    },
  },
  'customers.overview': {
    need: 'customers.view',
    async run({ q }) {
      const groups = await q(
        `select x as segment, count(*)::int as n, coalesce(sum(spent), 0)::bigint as spent
         from customer_segments, unnest(segments) x group by 1`,
      );
      const grid = await q(
        `select r, f, count(*)::int as n, avg(spent)::bigint as spent from customer_segments
         where orders > 0 group by 1, 2`,
      );
      const totals = await one(
        q,
        `select count(*)::int as customers, count(*) filter (where orders > 0)::int as buyers,
           count(*) filter (where orders > 1)::int as repeaters,
           coalesce(avg(yearly_value), 0)::bigint as yearly_value,
           coalesce(sum(spent) / nullif(sum(orders), 0), 0)::bigint as basket,
           count(*) filter (where churn >= 60)::int as at_risk
         from customer_segments`,
      );
      const cohorts = await q(
        `with firsts as (
           select customer_id, date_trunc('month', min(placed_at)) as start from orders
           where status not in ('pending_payment', 'cancelled') and customer_id is not null group by 1
         ), active as (
           select distinct o.customer_id, f.start,
             ((extract(year from o.placed_at) - extract(year from f.start)) * 12
               + extract(month from o.placed_at) - extract(month from f.start))::int as step
           from orders o join firsts f using (customer_id)
           where o.status not in ('pending_payment', 'cancelled')
         )
         select to_char(start, 'YYYY-MM') as month, step, count(*)::int as n from active
         where start > date_trunc('month', now()) - interval '8 months' and step <= 6
         group by 1, 2 order by 1, 2`,
      );
      return { groups, grid, totals, cohorts, segments };
    },
  },
  'customers.get': {
    need: 'customers.view',
    async run({ q, body }) {
      const id = text(body.id, 40);
      const customer = await one(
        q,
        `select c.id, c.name, c.email, c.phone, c.city, c.district, c.birth_year, c.gender, c.analysis_ok,
           c.email_ok, c.sms_ok, c.favorites, c.tags, c.source, c.created_at, c.seen_at, c.anonymized_at,
           s.orders, s.spent, s.basket, s.first_order_at, s.last_order_at, s.days_since, s.usual_gap,
           s.churn, s.yearly_value, s.segments, s.r, s.f, s.m, s.coupon_orders, s.returned_orders
         from customers c left join customer_segments s on s.id = c.id where c.id = $1`,
        [id],
      );
      check(customer, 'Müşteri bulunamadı.', 404);
      const orders = await q(
        `select id, status, placed_at, total, cancelled_total, refunded_total, coupon from orders
         where customer_id = $1 order by placed_at desc limit 100`,
        [id],
      );
      const habits = await one(
        q,
        `select (select json_agg(x) from (select category as name, sum(sold)::int as n from sales_lines where customer_id = $1 group by 1 order by 2 desc limit 5) x) as categories,
           (select json_agg(x) from (select size as name, sum(sold)::int as n from sales_lines where customer_id = $1 group by 1 order by 2 desc limit 5) x) as sizes,
           (select json_agg(x) from (select color as name, sum(sold)::int as n from sales_lines where customer_id = $1 group by 1 order by 2 desc limit 5) x) as colors,
           (select round(100.0 * sum(returned) / nullif(sum(sold), 0), 1) from sales_lines where customer_id = $1) as return_rate`,
        [id],
      );
      const favorites = await q(
        `select p.id, p.name, coalesce(i.url, p.image) as image, i.color, p.price from products p
         left join product_images i on i.product_id = p.id and i.position = 1
           and i.color = (select favorite_colors ->> p.id from customers where id = $2)
         where p.id = any($1::text[])`,
        [customer.favorites, id],
      );
      const consents = await q(
        'select * from consents where customer_id = $1 order by at desc, id desc limit 100',
        [id],
      );
      const notes = await q(
        `select n.*, s.name as staff from customer_notes n left join staff s on s.id = n.staff_id
         where n.customer_id = $1 order by n.at desc`,
        [id],
      );
      const messages = await q(
        `select id, channel, kind, subject, body, status, created_at, sent_at, order_id from messages
         where customer_id = $1 order by created_at desc limit 50`,
        [id],
      );
      const coupons = await q(
        `select m.code, m.at, c.id, c.name, c.status, c.ends_at,
           exists (select 1 from orders o where o.customer_id = $1 and o.campaign_id = c.id and o.status <> 'cancelled') as used
         from campaign_members m join campaigns c on c.id = m.campaign_id where m.customer_id = $1 order by m.at desc`,
        [id],
      );
      // Browsing is shown only while the person allows it.
      const viewed = customer.analysis_ok
        ? await q(
            `select p.id, p.name, p.image, count(*)::int as n, max(e.at) as at from events e join products p on p.id = e.product_id
             where e.customer_id = $1 and e.type = 'view' group by p.id order by at desc limit 12`,
            [id],
          )
        : [];
      return {
        customer,
        orders,
        habits,
        favorites,
        consents,
        notes,
        messages,
        coupons,
        viewed,
        names: segments,
      };
    },
  },
  'customers.note': {
    need: 'customers.edit',
    writes: true,
    async run({ q, body, staff }) {
      const row = await one(
        q,
        `insert into customer_notes (customer_id, body, staff_id) values ($1, $2, $3) returning id`,
        [need(body.id, 'Müşteri', 40), need(body.body, 'Not', 2000), staff.id],
      );
      return row;
    },
  },
  'customers.tags': {
    need: 'customers.edit',
    writes: true,
    async run({ q, body, audit }) {
      const ids = list(body.ids, 1000);
      check(ids.length, 'Müşteri seç.');
      const tags = list(body.tags, 20)
        .map((tag) => text(tag, 40))
        .filter(Boolean);
      if (body.mode === 'set')
        await q('update customers set tags = $2 where id = any($1::uuid[])', [ids, tags]);
      else
        await q(
          `update customers set tags = (select coalesce(array_agg(distinct t), '{}') from unnest(tags || $2::text[]) t)
           where id = any($1::uuid[])`,
          [ids, tags],
        );
      await audit('Müşteri etiketi', 'customer', ids[0], { count: ids.length, tags });
      return {};
    },
  },
  'customers.withdraw': {
    need: 'customers.edit',
    writes: true,
    /* Staff can record a withdrawal on request. Giving consent is left to the customer. */
    async run({ q, body, staff, audit }) {
      const purpose = oneOf(body.purpose, ['analysis', 'email', 'sms'], 'İzin');
      const changed = await setConsent(q, need(body.id, 'Müşteri', 40), purpose, false, {
        source: `Panel: ${staff.name}`,
      });
      check(changed, 'Bu izin zaten kapalı.', 409);
      await audit('İzin geri çekildi', 'customer', body.id, { purpose });
      return {};
    },
  },
};
