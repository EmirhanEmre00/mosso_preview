-- Raw events are short lived. The daily table keeps the totals after raw rows are removed.
create table events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  visitor_id text not null,
  customer_id uuid references customers (id) on delete set null,
  session_id text not null default '',
  type text not null check (type in (
    'visit', 'view', 'dwell', 'favorite', 'unfavorite', 'cart', 'uncart',
    'checkout', 'order', 'search', 'category', 'filter'
  )),
  product_id text references products (id),
  from_product_id text references products (id),
  color text not null default '',
  size text not null default '',
  value text not null default '',
  results int,
  seconds int check (seconds between 0 and 3600),
  source text not null default '',
  device text not null default ''
);
create index events_at on events using brin (at);
create index events_type_at on events (type, at desc);
create index events_product on events (product_id, type, at desc);
create index events_from_product on events (from_product_id) where from_product_id is not null;
create index events_visitor on events (visitor_id, at desc);
create index events_customer on events (customer_id, at desc);

create table daily_product_stats (
  day date not null,
  product_id text not null references products (id),
  views int not null default 0,
  viewers int not null default 0,
  seconds bigint not null default 0,
  favorites int not null default 0,
  unfavorites int not null default 0,
  carts int not null default 0,
  uncarts int not null default 0,
  primary key (day, product_id)
);
create index daily_product_stats_product on daily_product_stats (product_id);

-- One open basket per customer or visitor. The job marks quiet baskets as abandoned.
create table carts (
  visitor_id text primary key,
  customer_id uuid references customers (id) on delete cascade,
  items jsonb not null default '[]',
  total bigint not null default 0,
  step text not null default 'cart' check (step in ('cart', 'checkout')),
  updated_at timestamptz not null default now()
);
create index carts_customer on carts (customer_id);
create index carts_updated on carts (updated_at desc);

-- One row per order line with the amounts that remain after cancellations and returns.
create view sales_lines with (security_invoker = true) as
select
  l.id,
  l.order_id,
  o.placed_at,
  (o.placed_at at time zone 'Europe/Istanbul')::date as day,
  o.customer_id,
  o.campaign_id,
  o.city,
  o.source,
  o.device,
  o.status,
  l.variant_id,
  l.product_id,
  l.name,
  p.category,
  l.color,
  l.size,
  l.qty,
  l.cancelled,
  l.returned,
  l.qty - l.cancelled as sold,
  l.qty - l.cancelled - l.returned as kept,
  l.vat_rate,
  (l.list_price - l.unit_price) * l.qty + l.discount as given_discount,
  round((l.unit_price * l.qty - l.discount) * (l.qty - l.cancelled)::numeric / l.qty)::bigint as gross,
  round((l.unit_price * l.qty - l.discount) * (l.qty - l.cancelled - l.returned)::numeric / l.qty)::bigint as net,
  round(
    (l.unit_price * l.qty - l.discount) * (l.qty - l.cancelled - l.returned)::numeric / l.qty
      * l.vat_rate / (100 + l.vat_rate)
  )::bigint as vat,
  l.unit_cost * (l.qty - l.cancelled - l.returned) as cost
from order_lines l
join orders o on o.id = l.order_id
join products p on p.id = l.product_id
where o.status not in ('pending_payment', 'cancelled');

create view customer_stats with (security_invoker = true) as
select
  c.id,
  count(o.id) filter (where o.status not in ('pending_payment', 'cancelled')) as orders,
  coalesce(
    sum(o.total - o.cancelled_total - o.refunded_total)
      filter (where o.status not in ('pending_payment', 'cancelled')), 0
  )::bigint as spent,
  min(o.placed_at) filter (where o.status not in ('pending_payment', 'cancelled')) as first_order_at,
  max(o.placed_at) filter (where o.status not in ('pending_payment', 'cancelled')) as last_order_at,
  count(o.id) filter (where o.coupon <> '' and o.status <> 'cancelled') as coupon_orders,
  count(o.id) filter (where o.refunded_total > 0) as returned_orders
from customers c
left join orders o on o.customer_id = c.id
group by c.id;

-- Recency, frequency and spend scores plus the automatic segments used by lists and campaigns.
create view customer_segments with (security_invoker = true) as
with base as (
  select
    c.id, c.created_at, s.orders, s.spent, s.first_order_at, s.last_order_at, s.coupon_orders,
    s.returned_orders,
    extract(day from now() - s.last_order_at)::int as days_since,
    case when s.orders > 1
      then greatest(extract(epoch from s.last_order_at - s.first_order_at) / 86400 / (s.orders - 1), 7)
    end as usual_gap,
    exists (
      select 1 from events e
      where e.customer_id = c.id and e.type in ('cart', 'favorite')
        and e.at > now() - interval '30 days'
        and e.at > coalesce(s.last_order_at, '-infinity')
    ) as interested
  from customers c join customer_stats s on s.id = c.id
  where c.anonymized_at is null
), scored as (
  select base.*,
    case when orders > 0 then ntile(5) over (partition by orders > 0 order by last_order_at, id) end as r,
    case when orders > 0 then ntile(5) over (partition by orders > 0 order by orders, spent, id) end as f,
    case when orders > 0 then ntile(5) over (partition by orders > 0 order by spent, id) end as m,
    case when orders > 0 then percent_rank() over (partition by orders > 0 order by spent) end as spend_rank,
    case when orders > 0
      then least(99, round(50 * days_since / greatest(coalesce(usual_gap, 60), 30)))::int
    end as churn
  from base
)
select scored.*,
  case when orders > 0 then (spent / orders)::bigint end as basket,
  case when orders > 1
    then round(spent::numeric / orders * 365 / greatest(usual_gap, 30) * (100 - churn) / 100)::bigint
  end as yearly_value,
  array_remove(array[
    case when orders >= 3 and spend_rank >= 0.9 and days_since <= 120 then 'vip' end,
    case when orders = 1 and days_since <= 30 then 'new' end,
    case when orders >= 4 and days_since <= 120 then 'loyal' end,
    case when spend_rank >= 0.8 then 'high_spender' end,
    case when orders >= 2 and days_since between 61 and 180 and churn >= 60 then 'at_risk' end,
    case when days_since > 180 then 'dormant' end,
    case when interested then 'potential' end,
    case when orders = 0 then 'no_order' end
  ], null) as segments
from scored;

-- The ledger and the audit trail can only grow. Corrections are new rows.
create function refuse_change() returns trigger language plpgsql
set search_path = '' as $$
begin
  raise exception 'Bu kayıt değiştirilemez veya silinemez.';
end $$;
create trigger stock_moves_fixed before update or delete on stock_moves
  for each row execute function refuse_change();
create trigger audit_log_fixed before update or delete on audit_log
  for each row execute function refuse_change();

-- The browser never talks to these tables. Row level security stays on without any policy, so the
-- public API roles can read nothing even if the schema is exposed by mistake.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I enable row level security', t.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute format('revoke all on schema %I from anon, authenticated', current_schema());
    execute format('revoke all on all tables in schema %I from anon, authenticated', current_schema());
    execute format('revoke all on all sequences in schema %I from anon, authenticated', current_schema());
  end if;
end $$;
