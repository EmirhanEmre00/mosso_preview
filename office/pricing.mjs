import { allocate, check, list, text, one } from './kit.mjs';

const audienceSql = `
  select c.id from customers c join customer_segments s on s.id = c.id
  where c.anonymized_at is null
    and ($1::uuid is null or c.id = $1)
    and ($2 = '' or c.id::text = $2)
    and ($3 = '' or $3 = any(s.segments))
    and ($4 = '' or c.city = $4)
    and ($5 = '' or (c.analysis_ok and c.gender = $5))
    and ($6 = '' or (c.analysis_ok and c.birth_year is not null and
      case $6 when '18-24' then extract(year from now()) - c.birth_year between 18 and 24
        when '25-34' then extract(year from now()) - c.birth_year between 25 and 34
        when '35-44' then extract(year from now()) - c.birth_year between 35 and 44
        else extract(year from now()) - c.birth_year >= 45 end))
    and s.orders >= $7 and s.spent >= $8`;
const audienceParams = (a = {}, customer = null) => [
  customer,
  a.customer || '',
  a.segment || '',
  a.city || '',
  a.gender || '',
  a.age || '',
  a.min_orders || 0,
  a.min_spent || 0,
];
export async function audience(q, rules, customer = null) {
  return (await q(audienceSql, audienceParams(rules, customer))).map((row) => row.id);
}

/* Campaigns with these triggers always work through a personal code. */
export const personalTriggers = ['favorite', 'cart', 'inactive', 'views', 'loyalty'];

/* What has to be true in the last 30 days for behaviour campaigns. */
export async function behaviourMatches(q, campaign, ids) {
  if (!ids.length || campaign.trigger === 'manual') return ids;
  const product = campaign.rules.products?.length ? campaign.rules.products : null;
  const rows = {
    first_order: `select id from customer_stats where id = any($1::uuid[]) and orders = 0`,
    loyalty: `select id from customer_segments where id = any($1::uuid[]) and 'loyal' = any(segments)`,
    inactive: `select id from customer_segments where id = any($1::uuid[]) and orders > 0 and days_since >= 60`,
    favorite: `select c.id from customers c where c.id = any($1::uuid[]) and c.analysis_ok and exists (
      select 1 from events e where e.customer_id = c.id and e.type = 'favorite' and e.at > now() - interval '30 days'
        and e.at < now() - interval '1 day' and e.product_id = any(c.favorites)
        and ($2::text[] is null or e.product_id = any($2))
        and not exists (select 1 from sales_lines l where l.customer_id = c.id and l.product_id = e.product_id and l.placed_at > e.at))`,
    cart: `select c.id from customers c join carts b on b.customer_id = c.id where c.id = any($1::uuid[]) and c.analysis_ok
        and b.total > 0 and b.updated_at between now() - interval '30 days' and now() - interval '1 hour'
        and ($2::text[] is null or exists (select 1 from jsonb_array_elements(b.items) i where i ->> 'id' = any($2)))`,
    views: `select c.id from customers c where c.id = any($1::uuid[]) and c.analysis_ok and exists (
      select 1 from events e where e.customer_id = c.id and e.type = 'view' and e.at > now() - interval '30 days'
        and ($2::text[] is null or e.product_id = any($2)) group by e.product_id having count(*) >= 3
        and not exists (select 1 from sales_lines l where l.customer_id = c.id and l.product_id = e.product_id and l.placed_at > now() - interval '30 days'))`,
  }[campaign.trigger];
  return (await q(rows, rows.includes('$2') ? [ids, product] : [ids])).map((row) => row.id);
}

/* Prices always come from the database. The browser only sends product, colour, size and quantity. */
export async function loadLines(q, rows) {
  const wanted = list(rows, 50);
  check(wanted.length, 'Sepet boş.');
  const lines = [];
  const seen = new Set();
  for (const row of wanted) {
    const line = await one(
      q,
      `select v.id as variant_id, v.sku, v.color, v.size, v.cost, p.id as product_id, p.name, p.category,
              p.groups, p.price, greatest(p.price, coalesce(p.compare_price, p.price)) as list_price, p.vat_rate
         from variants v join products p on p.id = v.product_id
        where p.id = $1 and v.size = $2 and v.color = $3 and v.active and p.status = 'active'`,
      [text(row.id, 80), text(row.size, 40), text(row.color, 80)],
    );
    check(line, 'Sepetteki bir ürün artık satışta değil.', 409);
    check(
      Number.isInteger(row.quantity) && row.quantity > 0 && row.quantity <= 10,
      'Adet 1 ile 10 arasında olmalı.',
    );
    check(!seen.has(line.variant_id), 'Aynı ürün sepette iki kez yer alıyor.');
    seen.add(line.variant_id);
    lines.push({ ...line, qty: row.quantity, discount: 0 });
  }
  return lines;
}

async function findCampaign(q, code, customer, lock) {
  const row = await one(
    q,
    `select c.*, m.customer_id as member from campaigns c
       left join campaign_members m on m.campaign_id = c.id and m.code = $1
      where c.code = $1 or m.code = $1 ${lock ? 'for update of c' : ''}`,
    [code],
  );
  const closed = 'Kupon kullanılamıyor.';
  check(row && row.status === 'active', closed);
  check(new Date(row.starts_at) <= new Date() && new Date(row.ends_at) >= new Date(), closed);
  // A personal code works only for its owner.
  check(!row.member || row.member === customer, closed);
  const members = await one(
    q,
    `select count(*)::int as n, count(*) filter (where customer_id = $2)::int as mine
       from campaign_members where campaign_id = $1`,
    [row.id, customer],
  );
  check((!members.n && !personalTriggers.includes(row.trigger)) || members.mine, closed);
  const limited = Object.values(row.audience).some(Boolean);
  if (limited && !members.mine)
    check(customer && (await audience(q, row.audience, customer)).length, closed);
  if (row.trigger === 'first_order')
    check(
      !(await one(
        q,
        `select 1 from orders where customer_id = $1 and status not in ('cancelled', 'pending_payment') limit 1`,
        [customer],
      )),
      'Bu kupon yalnızca ilk alışverişte geçerli.',
    );
  const used = await one(
    q,
    `select count(*)::int as n, count(*) filter (where customer_id = $2)::int as mine
       from orders where campaign_id = $1 and status <> 'cancelled'`,
    [row.id, customer],
  );
  check(!row.usage_limit || used.n < row.usage_limit, 'Kuponun kullanım sınırı doldu.');
  check(used.mine < row.per_customer, 'Bu kuponu daha önce kullandın.');
  return row;
}

function matches(line, rules) {
  const products = rules.products || [],
    categories = rules.categories || [];
  if (!products.length && !categories.length) return true;
  return (
    products.includes(line.product_id) ||
    categories.includes(line.category) ||
    line.groups.some((group) => categories.includes(group))
  );
}

function discountFor(campaign, lines) {
  const rules = campaign.rules;
  const chosen = lines.filter((line) => matches(line, rules));
  const sum = chosen.reduce((total, line) => total + line.price * line.qty, 0);
  check(chosen.length, 'Kupon sepetindeki ürünlerde geçerli değil.');
  if (campaign.kind === 'percent') {
    const parts = allocate(
      Math.round((sum * campaign.value) / 100),
      chosen.map((l) => l.price * l.qty),
    );
    return chosen.map((line, i) => [line, parts[i]]);
  }
  if (campaign.kind === 'amount') {
    const parts = allocate(
      Math.min(campaign.value, sum),
      chosen.map((l) => l.price * l.qty),
    );
    return chosen.map((line, i) => [line, parts[i]]);
  }
  if (campaign.kind === 'bundle') {
    const sets = Math.min(
      ...rules.products.map((id) =>
        lines.filter((l) => l.product_id === id).reduce((n, l) => n + l.qty, 0),
      ),
    );
    check(sets > 0, 'Kampanya için kombindeki bütün ürünleri sepete ekle.');
    const parts = allocate(
      Math.min(campaign.value * sets, sum),
      chosen.map((l) => l.price * l.qty),
    );
    return chosen.map((line, i) => [line, parts[i]]);
  }
  if (campaign.kind === 'buy_x_pay_y') {
    const units = chosen
      .flatMap((line) => Array(line.qty).fill(line))
      .sort((a, b) => a.price - b.price);
    const free = Math.floor(units.length / rules.buy) * (rules.buy - rules.pay);
    check(free > 0, `Bu kampanya en az ${rules.buy} üründe geçerli.`);
    const gifts = new Map();
    for (const line of units.slice(0, free)) gifts.set(line, (gifts.get(line) || 0) + line.price);
    return [...gifts];
  }
  return [];
}

export async function quote(q, { rows, coupon = '', customer = null, lock = false }) {
  const lines = await loadLines(q, rows);
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.qty, 0);
  const shipping = (await one(q, `select value from settings where key = 'shipping'`))?.value || {};
  let fee =
    shipping.fee && (!shipping.free_over || subtotal < shipping.free_over) ? shipping.fee : 0;
  const code = text(coupon, 32).toUpperCase();
  let campaign = null;
  if (code) {
    campaign = await findCampaign(q, code, customer, lock);
    check(subtotal >= (campaign.rules.min_total || 0), 'Sepet tutarı bu kupon için yeterli değil.');
    if (campaign.kind === 'free_shipping') fee = 0;
    else for (const [line, amount] of discountFor(campaign, lines)) line.discount = amount;
  }
  const discount = lines.reduce((sum, line) => sum + line.discount, 0);
  return {
    lines,
    subtotal,
    discount,
    fee,
    total: subtotal - discount + fee,
    campaign,
    coupon: code,
  };
}
