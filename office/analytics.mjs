import { filters, one, text } from './kit.mjs';
import { period, profit, productProfit } from './finance.mjs';
import { stockRows } from './inventory.mjs';
import { allowed } from './security.mjs';

const ages = `case when c.birth_year is null then null
  when extract(year from now()) - c.birth_year < 25 then '18-24'
  when extract(year from now()) - c.birth_year < 35 then '25-34'
  when extract(year from now()) - c.birth_year < 45 then '35-44' else '45+' end`;
export const regions = {
  Marmara: [
    'İstanbul',
    'Bursa',
    'Kocaeli',
    'Sakarya',
    'Tekirdağ',
    'Edirne',
    'Kırklareli',
    'Balıkesir',
    'Çanakkale',
    'Yalova',
    'Bilecik',
  ],
  Ege: ['İzmir', 'Aydın', 'Denizli', 'Muğla', 'Manisa', 'Uşak', 'Kütahya', 'Afyonkarahisar'],
  Akdeniz: [
    'Antalya',
    'Adana',
    'Mersin',
    'Hatay',
    'Isparta',
    'Burdur',
    'Osmaniye',
    'Kahramanmaraş',
  ],
  'İç Anadolu': [
    'Ankara',
    'Konya',
    'Kayseri',
    'Eskişehir',
    'Sivas',
    'Yozgat',
    'Aksaray',
    'Niğde',
    'Nevşehir',
    'Kırşehir',
    'Karaman',
    'Kırıkkale',
    'Çankırı',
  ],
  Karadeniz: [
    'Samsun',
    'Trabzon',
    'Ordu',
    'Giresun',
    'Rize',
    'Artvin',
    'Gümüşhane',
    'Bayburt',
    'Tokat',
    'Amasya',
    'Çorum',
    'Sinop',
    'Kastamonu',
    'Zonguldak',
    'Bartın',
    'Karabük',
    'Bolu',
    'Düzce',
  ],
  'Doğu Anadolu': [
    'Erzurum',
    'Malatya',
    'Elazığ',
    'Van',
    'Erzincan',
    'Kars',
    'Ağrı',
    'Iğdır',
    'Ardahan',
    'Muş',
    'Bitlis',
    'Bingöl',
    'Tunceli',
    'Hakkari',
  ],
  'Güneydoğu Anadolu': [
    'Gaziantep',
    'Şanlıurfa',
    'Diyarbakır',
    'Mardin',
    'Batman',
    'Siirt',
    'Şırnak',
    'Adıyaman',
    'Kilis',
  ],
};
export const regionOf = (city) =>
  Object.keys(regions).find((name) => regions[name].includes(city)) || '';

/* The same filter set works on browsing and on sales, so every chart on a page answers the same
   question. Age and gender are used only for people who allowed analysis. */
function narrow(f, body, { product, category, city, device, source }) {
  if (body.product) f.add(`${product} = ?`, body.product);
  if (body.category) f.add(`${category} = ?`, body.category);
  if (body.city) f.add(`${city} = ?`, body.city);
  if (body.region && regions[body.region]) f.add(`${city} = any(?::text[])`, regions[body.region]);
  if (body.device) f.add(`${device} = ?`, body.device);
  if (body.source) f.add(`${source} = ?`, body.source);
  if (body.gender) f.add('c.analysis_ok and c.gender = ?', body.gender);
  if (body.age) f.add(`c.analysis_ok and ${ages} = ?`, body.age);
  if (body.segment)
    f.add('c.id in (select id from customer_segments where ? = any(segments))', body.segment);
}
function eventScope(body, range) {
  const f = filters();
  f.add(
    `e.at >= (?::date)::timestamp at time zone 'Europe/Istanbul' and e.at < (?::date + 1)::timestamp at time zone 'Europe/Istanbul'`,
    range.from,
    range.to,
  );
  narrow(f, body, {
    product: 'e.product_id',
    category: 'p.category',
    city: 'c.city',
    device: 'e.device',
    source: 'e.source',
  });
  return {
    where: f.sql,
    params: f.params,
    from: 'events e left join customers c on c.id = e.customer_id left join products p on p.id = e.product_id',
  };
}
function salesScope(body, range) {
  const f = filters();
  f.add('l.day between ?::date and ?::date', range.from, range.to);
  narrow(f, body, {
    product: 'l.product_id',
    category: 'l.category',
    city: 'l.city',
    device: 'l.device',
    source: 'l.source',
  });
  return {
    where: f.sql,
    params: f.params,
    from: 'sales_lines l left join customers c on c.id = l.customer_id',
  };
}

const alertsFor = async (q, staff, stock) => {
  const can = (area) => allowed(staff.permissions, `${area}.view`);
  const out = [];
  const add = (area, level, count, label, to) =>
    count > 0 && can(area) && out.push({ level, count, label, to });
  const n = await one(
    q,
    `select (select count(*) from orders where status in ('paid', 'to_prepare') and placed_at < now() - interval '24 hours')::int as late_orders,
       (select count(*) from orders where status = 'pending_payment' and placed_at < now() - interval '24 hours')::int as unpaid,
       (select count(*) from orders where status = 'ready_to_ship')::int as ready,
       (select count(*) from shipments where status not in ('delivered', 'returned') and direction = 'out' and promised_on < current_date)::int as late_cargo,
       (select count(*) from shipments where status = 'undelivered')::int as undelivered,
       (select count(*) from returns where status in ('requested', 'inspection'))::int as returns,
       (select count(*) from payments where kind = 'refund' and status = 'pending')::int as refunds,
       (select count(*) from purchase_orders where status in ('sent', 'partial') and due_on < current_date)::int as late_purchases,
       (select count(*) from privacy_requests where status = 'open' and due_on <= current_date + 7)::int as privacy,
       (select count(*) from obligations where status = 'open' and due_on <= current_date + 14)::int as obligations,
       (select count(*) from messages where status = 'failed')::int as messages,
       (select count(*) from jobs where last_ok = false)::int as jobs`,
  );
  add(
    'orders',
    'high',
    n.late_orders,
    'sipariş 24 saattir hazırlanmadı',
    'orders?status=to_prepare',
  );
  add(
    'stock',
    'high',
    stock.filter((r) => r.level === 'out' && r.sold90).length,
    'satılan varyant tükendi',
    'stock?level=out',
  );
  add(
    'stock',
    'mid',
    stock.filter((r) => r.level === 'critical' && r.sold90).length,
    'varyant kritik stokta',
    'stock?level=critical',
  );
  add('compliance', 'high', n.privacy, 'KVKK başvurusunun süresi doluyor', 'compliance');
  add('shipping', 'high', n.undelivered, 'gönderi teslim edilemedi', 'shipping?view=problem');
  add('shipping', 'mid', n.late_cargo, 'gönderi gecikti', 'shipping?view=late');
  add('returns', 'mid', n.returns, 'iade kararını bekliyor', 'returns?status=open');
  add(
    'finance',
    'mid',
    n.refunds,
    'ücret iadesi yapılacak',
    'finance?tab=payments&state=refund_pending',
  );
  add(
    'purchasing',
    'mid',
    n.late_purchases,
    'satın alma siparişi gecikti',
    'purchasing?status=late',
  );
  add('orders', 'low', n.ready, 'sipariş kargoya hazır', 'orders?status=ready_to_ship');
  add(
    'orders',
    'low',
    n.unpaid,
    'sipariş 24 saattir ödeme bekliyor',
    'orders?status=pending_payment',
  );
  add(
    'compliance',
    'mid',
    n.obligations,
    'yükümlülüğün tarihi yaklaştı',
    'compliance?tab=obligations',
  );
  add('messages', 'mid', n.messages, 'mesaj gönderilemedi', 'messages?status=failed');
  add('staff', 'high', n.jobs, 'arka plan işi hata verdi', 'system');
  return out;
};

async function visits(q, from, to) {
  const row = await one(
    q,
    `select count(distinct visitor_id)::int as visitors, count(distinct (visitor_id, session_id))::int as sessions,
       count(distinct customer_id)::int as active, count(distinct visitor_id) filter (where type = 'order')::int as converted
     from events where at >= ($1::date)::timestamp at time zone 'Europe/Istanbul' and at < ($2::date + 1)::timestamp at time zone 'Europe/Istanbul'`,
    [from, to],
  );
  const people = await one(
    q,
    `select count(*) filter (where (s.first_order_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date)::int as first_time,
       count(*) filter (where (s.first_order_at at time zone 'Europe/Istanbul')::date < $1::date)::int as returning
     from customer_stats s where exists (select 1 from orders o where o.customer_id = s.id and o.status not in ('pending_payment', 'cancelled')
       and (o.placed_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date)`,
    [from, to],
  );
  return {
    ...row,
    ...people,
    conversion: row.visitors ? Math.round((1000 * row.converted) / row.visitors) / 10 : null,
  };
}

export const actions = {
  'dashboard.get': {
    need: 'dashboard.view',
    async run({ q, body, staff }) {
      const range = period(body);
      const money = allowed(staff.permissions, 'finance.view');
      const summary = async (from, to) => {
        const p = await profit(q, from, to);
        const base = {
          net_sales: p.net_sales,
          orders: p.orders,
          units: p.units,
          basket: p.basket,
          return_rate:
            p.units + p.returned_units
              ? Math.round((1000 * p.returned_units) / (p.units + p.returned_units)) / 10
              : 0,
        };
        return {
          ...base,
          ...(money
            ? {
                revenue: p.revenue,
                net_profit: p.net_profit,
                expenses: p.total_costs,
                margin: p.margin,
              }
            : {}),
          ...(await visits(q, from, to)),
        };
      };
      const step = range.length > 180 ? 'month' : range.length > 62 ? 'week' : 'day';
      const line = (from, to) =>
        q(
          `select to_char(date_trunc('${step}', d), 'YYYY-MM-DD') as day, coalesce(sum(s.net), 0)::bigint as net, coalesce(sum(s.orders), 0)::int as orders
           from generate_series($1::date::timestamp, $2::date::timestamp, '1 day') d
           left join (select day, sum(net) as net, count(distinct order_id) as orders from sales_lines where day between $1::date and $2::date group by 1) s on s.day = d::date
           group by 1 order by 1`,
          [from, to],
        );
      const stock = await stockRows(q);
      const [current, before, series, previous, best, pending, channels, latest] =
        await Promise.all([
          summary(range.from, range.to),
          summary(range.before.from, range.before.to),
          line(range.from, range.to),
          line(range.before.from, range.before.to),
          q(
            `select l.product_id as id, max(l.name) as name, max(p.image) as image, sum(l.sold)::int as sold, sum(l.net)::bigint as net,
             coalesce((select sum(on_hand - reserved) from stock s join variants v on v.id = s.variant_id where v.product_id = l.product_id), 0)::int as stock
           from sales_lines l join products p on p.id = l.product_id where l.day between $1::date and $2::date group by 1 order by sold desc, net desc limit 8`,
            [range.from, range.to],
          ),
          q(
            `select status, count(*)::int as n, sum(total - cancelled_total)::bigint as amount from orders where status not in ('delivered', 'cancelled') group by 1`,
          ),
          q(
            `select coalesce(nullif(source, ''), 'Doğrudan') as name, count(distinct order_id)::int as orders, sum(net)::bigint as net from sales_lines where day between $1::date and $2::date group by 1 order by 3 desc`,
            [range.from, range.to],
          ),
          q(
            `select id, status, placed_at, total, city from orders order by placed_at desc limit 8`,
          ),
        ]);
      return {
        range,
        step,
        current,
        before,
        series,
        previous,
        best,
        pending,
        channels,
        latest,
        money,
        critical: stock
          .filter((r) => ['out', 'critical', 'low'].includes(r.level) && r.sold90 > 0)
          .sort((a, b) => (a.days_left ?? 999) - (b.days_left ?? 999))
          .slice(0, 8)
          .map(({ id, name, color, size, sku, available, days_left, level, suggest, image }) => ({
            id,
            name,
            color,
            size,
            sku,
            available,
            days_left,
            level,
            suggest,
            image,
          })),
        alerts: await alertsFor(q, staff, stock),
      };
    },
  },
  'system.alerts': {
    need: '',
    run: async ({ q, staff }) => ({
      alerts: await alertsFor(
        q,
        staff,
        allowed(staff.permissions, 'stock.view') ? await stockRows(q) : [],
      ),
      latest: allowed(staff.permissions, 'orders.view')
        ? await one(
            q,
            `select count(*)::int as n, max(placed_at) as at from orders where status in ('paid', 'to_prepare', 'pending_payment')`,
          )
        : null,
    }),
  },
  'system.search': {
    need: '',
    async run({ q, body, staff }) {
      const s = text(body.search, 80);
      if (s.length < 2) return { groups: [] };
      const p = [`%${s.replace(/[\\%_]/g, '\\$&')}%`];
      const can = (area) => allowed(staff.permissions, `${area}.view`);
      const groups = [];
      const add = async (area, label, to, sql) => {
        if (!can(area)) return;
        const rows = await q(sql, p);
        if (rows.length)
          groups.push({
            label,
            rows: rows.map((r) => ({ ...r, to: to + encodeURIComponent(r.id) })),
          });
      };
      await add(
        'orders',
        'Siparişler',
        'orders/',
        `select id, id as title, concat_ws(' · ', delivery ->> 'name', city) as detail from orders
        where id ilike $1 or delivery ->> 'name' ilike $1 or exists (select 1 from shipments x where x.order_id = orders.id and x.tracking ilike $1) order by placed_at desc limit 6`,
      );
      await add(
        'products',
        'Ürünler',
        'products/',
        `select id, name as title, category as detail from products where name ilike $1 or id ilike $1
        or exists (select 1 from variants v where v.product_id = products.id and (v.sku ilike $1 or v.barcode ilike $1)) order by sort limit 6`,
      );
      await add(
        'customers',
        'Müşteriler',
        'customers/',
        `select id, name as title, city as detail from customers where anonymized_at is null and (name ilike $1 or email ilike $1 or phone ilike $1) limit 6`,
      );
      await add(
        'campaigns',
        'Kampanyalar',
        'campaigns/',
        `select id::text, name as title, code as detail from campaigns where name ilike $1 or code ilike $1 limit 4`,
      );
      await add(
        'purchasing',
        'Satın alma',
        'purchasing/',
        `select p.id, p.id as title, s.name as detail from purchase_orders p join suppliers s on s.id = p.supplier_id where p.id ilike $1 or s.name ilike $1 order by p.created_at desc limit 4`,
      );
      return { groups };
    },
  },
  'analytics.behavior': {
    need: 'analytics.view',
    async run({ q, body }) {
      const range = period(body);
      const e = eventScope(body, range),
        s = salesScope(body, range);
      const ev = (sql) =>
        q(
          sql.replace('SCOPE', () => `${e.from} ${e.where}`),
          e.params,
        );
      const [
        funnel,
        products,
        searches,
        categories,
        used,
        paths,
        variants,
        sources,
        devices,
        frequency,
        hours,
        sold,
        baskets,
      ] = await Promise.all([
        ev(`select count(distinct e.visitor_id)::int as visitors, count(distinct e.visitor_id) filter (where e.type = 'view')::int as viewed,
              count(distinct e.visitor_id) filter (where e.type = 'favorite')::int as favorited, count(distinct e.visitor_id) filter (where e.type = 'cart')::int as carted,
              count(distinct e.visitor_id) filter (where e.type = 'checkout')::int as checkout, count(distinct e.visitor_id) filter (where e.type = 'order')::int as ordered,
              count(*) filter (where e.type = 'view')::int as views, count(*) filter (where e.type = 'favorite')::int as favorites, count(*) filter (where e.type = 'unfavorite')::int as unfavorites,
              count(*) filter (where e.type = 'cart')::int as carts, count(*) filter (where e.type = 'uncart')::int as uncarts,
              coalesce(round(avg(e.seconds) filter (where e.type = 'dwell')), 0)::int as seconds from SCOPE`),
        ev(`select e.product_id as id, max(p.name) as name, max(p.image) as image, max(p.category) as category,
              count(*) filter (where e.type = 'view')::int as views, count(distinct e.visitor_id) filter (where e.type = 'view')::int as viewers,
              coalesce(round(avg(e.seconds) filter (where e.type = 'dwell')), 0)::int as seconds, count(*) filter (where e.type = 'favorite')::int as favorites,
              count(*) filter (where e.type = 'unfavorite')::int as unfavorites, count(*) filter (where e.type = 'cart')::int as carts, count(*) filter (where e.type = 'uncart')::int as uncarts,
              count(distinct e.visitor_id) filter (where e.type = 'cart')::int as carters, count(distinct e.customer_id) filter (where e.type = 'favorite')::int as fans,
              count(distinct e.customer_id) filter (where e.type = 'favorite' and exists (select 1 from sales_lines l where l.customer_id = e.customer_id and l.product_id = e.product_id and l.placed_at >= e.at))::int as fans_bought
            from SCOPE and e.product_id is not null group by 1 order by views desc`),
        ev(
          `select lower(e.value) as term, count(*)::int as n, max(e.results)::int as results, count(*) filter (where e.results = 0)::int as empty from SCOPE and e.type = 'search' and e.value <> '' group by 1 order by 2 desc limit 60`,
        ),
        ev(
          `select e.value as name, count(*)::int as n, count(distinct e.visitor_id)::int as visitors from SCOPE and e.type = 'category' group by 1 order by 2 desc limit 30`,
        ),
        ev(
          `select e.value as name, count(*)::int as n from SCOPE and e.type = 'filter' group by 1 order by 2 desc limit 30`,
        ),
        ev(`select e.from_product_id as from_id, (select name from products x where x.id = e.from_product_id) as from_name, e.product_id as to_id, max(p.name) as to_name, count(*)::int as n
            from SCOPE and e.type = 'view' and e.from_product_id is not null and e.from_product_id <> e.product_id group by 1, 2, 3 order by 5 desc limit 25`),
        ev(`select 'size' as kind, e.size as name, count(*)::int as n from SCOPE and e.type = 'cart' and e.size <> '' group by 2 union all
            select 'color', e.color, count(*)::int from ${e.from} ${e.where} and e.type = 'cart' and e.color <> '' group by 2 order by 3 desc`),
        ev(
          `select coalesce(nullif(e.source, ''), 'Doğrudan') as name, count(distinct e.visitor_id)::int as visitors, count(distinct e.visitor_id) filter (where e.type = 'order')::int as buyers from SCOPE group by 1 order by 2 desc`,
        ),
        ev(
          `select coalesce(nullif(e.device, ''), 'Bilinmiyor') as name, count(distinct e.visitor_id)::int as visitors, count(distinct e.visitor_id) filter (where e.type = 'order')::int as buyers from SCOPE group by 1 order by 2 desc`,
        ),
        ev(`select case when n = 1 then '1' when n <= 3 then '2-3' when n <= 7 then '4-7' else '8+' end as name, count(*)::int as n
            from (select e.visitor_id, count(distinct e.session_id) as n from SCOPE group by 1) x group by 1 order by 1`),
        ev(
          `select extract(isodow from e.at at time zone 'Europe/Istanbul')::int as day, extract(hour from e.at at time zone 'Europe/Istanbul')::int as hour, count(*)::int as n from SCOPE and e.type = 'view' group by 1, 2`,
        ),
        q(
          `select l.product_id as id, sum(l.sold)::int as sold, count(distinct l.customer_id)::int as buyers from ${s.from} ${s.where} group by 1`,
          s.params,
        ),
        q(`select count(*)::int as n, coalesce(sum(total), 0)::bigint as total, count(*) filter (where step = 'checkout')::int as checkout,
             count(*) filter (where customer_id is not null)::int as known from carts where total > 0 and updated_at < now() - interval '1 hour' and updated_at > now() - interval '30 days'`),
      ]);
      const bought = new Map(sold.map((row) => [row.id, row]));
      return {
        range,
        funnel: funnel[0],
        searches,
        categories,
        filters: used,
        paths,
        sources,
        devices,
        frequency,
        hours,
        abandoned: baskets[0],
        sizes: variants.filter((v) => v.kind === 'size').slice(0, 12),
        colors: variants.filter((v) => v.kind === 'color').slice(0, 12),
        products: products.map((row) => {
          const sale = bought.get(row.id) || { sold: 0, buyers: 0 };
          const rate = (a, b) => (b ? Math.min(100, Math.round((1000 * a) / b) / 10) : null);
          return {
            ...row,
            sold: sale.sold,
            view_to_cart: rate(row.carters, row.viewers),
            cart_to_sale: rate(sale.buyers, row.carters),
            favorite_to_sale: rate(row.fans_bought, row.fans),
            conversion: rate(sale.buyers, row.viewers),
          };
        }),
      };
    },
  },
  'analytics.people': {
    need: 'analytics.view',
    async run({ q, body }) {
      const range = period(body);
      const s = salesScope(body, range);
      const [cities, products, groups, sizes, options] = await Promise.all([
        q(
          `select l.city as name, count(distinct l.order_id)::int as orders, count(distinct l.customer_id)::int as customers, sum(l.sold)::int as sold, sum(l.net)::bigint as net,
             round(100.0 * sum(l.returned) / nullif(sum(l.sold), 0), 1) as return_rate from ${s.from} ${s.where} and l.city <> '' group by 1 order by 5 desc`,
          s.params,
        ),
        q(
          `select l.product_id as id, max(l.name) as name, max(l.category) as category, sum(l.sold)::int as sold, sum(l.net)::bigint as net from ${s.from} ${s.where} group by 1 order by 4 desc limit 15`,
          s.params,
        ),
        // Groups under five people are folded together, so a single customer cannot be read from a chart.
        q(
          `select case when n < 5 then 'Az veri' else gender end as gender, case when n < 5 then 'Az veri' else age end as age, sum(n)::int as customers, sum(sold)::int as sold, sum(net)::bigint as net
             from (select coalesce(nullif(c.gender, ''), 'Belirtmedi') as gender, coalesce(${ages}, 'Belirtmedi') as age, count(distinct c.id) as n, sum(l.sold) as sold, sum(l.net) as net
               from ${s.from} ${s.where} and c.analysis_ok group by 1, 2) x group by 1, 2 order by 5 desc`,
          s.params,
        ),
        q(
          `select l.size as name, sum(l.sold)::int as sold from ${s.from} ${s.where} group by 1 order by 2 desc limit 12`,
          s.params,
        ),
        q(
          `select array_agg(distinct city) filter (where city <> '') as cities, array_agg(distinct gender) filter (where gender <> '') as genders from customers`,
        ),
      ]);
      const areas = {};
      for (const row of cities) {
        const name = regionOf(row.name) || 'Diğer';
        areas[name] ||= { name, orders: 0, net: 0, sold: 0 };
        for (const key of ['orders', 'net', 'sold']) areas[name][key] += row[key];
      }
      return {
        range,
        cities,
        regions: Object.values(areas).sort((a, b) => b.net - a.net),
        products,
        groups,
        sizes,
        options: options[0],
        region_names: Object.keys(regions),
      };
    },
  },
  'analytics.insights': {
    need: 'analytics.view',
    async run({ q, staff }) {
      const money = allowed(staff.permissions, 'finance.view');
      const stock = await stockRows(q);
      const [interest, pairs, people, seasons, returned, profits] = await Promise.all([
        q(`select p.id, p.name, p.image, p.price, coalesce(d.views, 0)::int as views, coalesce(d.favorites, 0)::int as favorites, coalesce(d.carts, 0)::int as carts, coalesce(l.sold, 0)::int as sold
           from products p left join (select product_id, sum(views) as views, sum(favorites) as favorites, sum(carts) as carts from daily_product_stats where day > current_date - 60 group by 1) d on d.product_id = p.id
           left join (select product_id, sum(sold) as sold from sales_lines where placed_at > now() - interval '60 days' group by 1) l on l.product_id = p.id where p.status = 'active'`),
        q(`with base as (select distinct order_id, product_id from sales_lines where placed_at > now() - interval '365 days'),
             counts as (select product_id, count(*) as n from base group by 1), total as (select count(distinct order_id)::numeric as n from base)
           select a.product_id as a, b.product_id as b, pa.name as a_name, pb.name as b_name, pa.image as a_image, pb.image as b_image, count(*)::int as n,
             round(count(*) * total.n / (ca.n * cb.n), 1) as lift, round(100.0 * count(*) / ca.n, 0)::int as share
           from base a join base b on b.order_id = a.order_id and a.product_id < b.product_id join counts ca on ca.product_id = a.product_id join counts cb on cb.product_id = b.product_id
           join products pa on pa.id = a.product_id join products pb on pb.id = b.product_id cross join total
           group by 1, 2, 3, 4, 5, 6, ca.n, cb.n, total.n having count(*) >= 4 and count(*) * total.n / (ca.n * cb.n) >= 1.3 order by n desc, lift desc limit 12`),
        q(`select x as segment, count(distinct s.id)::int as customers, coalesce(sum(l.net), 0)::bigint as net, coalesce(sum(l.net - l.vat - l.cost), 0)::bigint as profit
           from customer_segments s cross join unnest(s.segments) x left join sales_lines l on l.customer_id = s.id and l.placed_at > now() - interval '365 days' group by 1 order by 4 desc`),
        q(
          `select category, to_char(date_trunc('month', day), 'YYYY-MM') as month, sum(sold)::int as sold from sales_lines where placed_at > date_trunc('month', now()) - interval '12 months' group by 1, 2 order by 2`,
        ),
        q(`select l.product_id as id, max(l.name) as name, max(p.image) as image, sum(l.sold)::int as sold, sum(l.returned)::int as returned, round(100.0 * sum(l.returned) / sum(l.sold), 1) as rate,
             (select r.reason from returns r join return_lines x on x.return_id = r.id join order_lines y on y.id = x.order_line_id where y.product_id = l.product_id group by 1 order by count(*) desc limit 1) as reason
           from sales_lines l join products p on p.id = l.product_id where l.placed_at > now() - interval '180 days' group by 1 having sum(l.sold) >= 10 and sum(l.returned) > 0 order by rate desc limit 10`),
        money ? productProfit(q, period({}).from, period({}).to) : [],
      ]);
      const average =
        interest.reduce((n, r) => n + r.sold, 0) /
        Math.max(
          1,
          interest.reduce((n, r) => n + r.views, 0),
        );
      const lost = new Map();
      for (const row of stock.filter((r) => r.level === 'out' && r.rate > 0)) {
        const item = lost.get(row.product_id) || {
          id: row.product_id,
          name: row.name,
          image: row.image,
          variants: 0,
          weekly_units: 0,
          weekly_loss: 0,
        };
        item.variants++;
        item.weekly_units += row.rate * 7;
        item.weekly_loss += Math.round(row.rate * 7 * row.price);
        lost.set(row.product_id, item);
      }
      return {
        looked_not_bought: interest
          .filter((r) => r.views >= 40 && r.sold / r.views < average * 0.6)
          .sort((a, b) => b.views - a.views)
          .slice(0, 10),
        loved_not_bought: interest
          .filter((r) => r.favorites >= 8 && r.sold < r.favorites * 0.3)
          .sort((a, b) => b.favorites - a.favorites)
          .slice(0, 10),
        lost_sales: [...lost.values()]
          .map((r) => ({ ...r, weekly_units: Math.round(r.weekly_units * 10) / 10 }))
          .sort((a, b) => b.weekly_loss - a.weekly_loss)
          .slice(0, 10),
        idle: Object.values(
          stock
            .filter((r) => r.sold90 === 0 && r.on_hand > 0)
            .reduce((all, r) => {
              all[r.product_id] ||= {
                id: r.product_id,
                name: r.name,
                image: r.image,
                units: 0,
                value: 0,
              };
              all[r.product_id].units += r.on_hand;
              all[r.product_id].value += r.value;
              return all;
            }, {}),
        )
          .sort((a, b) => b.value - a.value)
          .slice(0, 10),
        returned,
        pairs,
        people: money ? people : people.map(({ profit: _, ...row }) => row),
        seasons,
        best_profit: profits.slice(0, 5),
        worst_profit: profits.filter((r) => r.profit < 0 || r.margin < 10).slice(-5),
      };
    },
  },
};
