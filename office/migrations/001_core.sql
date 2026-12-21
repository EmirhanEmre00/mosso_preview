-- Every object is created in the schema chosen by the migration runner (mosso_live or mosso_demo),
-- so real records and sample records never share a table. Money is stored in kuruş as bigint.

create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Staff, roles and the audit trail ---------------------------------------------------------------
create table roles (
  id text primary key,
  name text not null,
  permissions jsonb not null default '{}',
  built_in boolean not null default false
);
create table staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  password_hash text,
  role_id text not null references roles (id),
  totp_secret text,
  totp_enabled boolean not null default false,
  totp_last_step bigint not null default 0,
  active boolean not null default true,
  preferences jsonb not null default '{}',
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index staff_email on staff (lower(email));
create index staff_role on staff (role_id);
create table staff_sessions (
  token_hash text primary key,
  staff_id uuid not null references staff (id) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ip text,
  agent text
);
create index staff_sessions_staff on staff_sessions (staff_id);
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  staff_id uuid references staff (id),
  staff_name text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb not null default '{}',
  ip text
);
create index audit_at on audit_log (at desc);
create index audit_entity on audit_log (entity, entity_id);
create index audit_staff on audit_log (staff_id);
create table idempotency (
  scope text not null,
  key text not null,
  response jsonb,
  at timestamptz not null default now(),
  primary key (scope, key)
);

-- Catalogue --------------------------------------------------------------------------------------
create table categories (
  id text primary key,
  name text not null unique,
  parent_id text references categories (id),
  sort int not null default 0,
  active boolean not null default true
);
create index categories_parent on categories (parent_id);
create table products (
  id text primary key check (id ~ '^[a-z0-9-]{2,80}$'),
  name text not null,
  category text not null,
  groups text[] not null default '{}',
  price bigint not null check (price >= 0),
  compare_price bigint check (compare_price is null or compare_price >= 0),
  vat_rate numeric(5, 2) not null default 10 check (vat_rate between 0 and 100),
  tag text,
  image text not null default '',
  gallery jsonb not null default '[]',
  description text not null default '',
  attributes jsonb not null default '{}',
  status text not null default 'active' check (status in ('draft', 'active', 'archived')),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table collections (
  id text primary key,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table collection_products (
  collection_id text not null references collections (id) on delete cascade,
  product_id text not null references products (id) on delete cascade,
  primary key (collection_id, product_id)
);
create index collection_products_product on collection_products (product_id);
create table variants (
  id bigint generated always as identity primary key,
  product_id text not null references products (id),
  color text not null,
  color_hex text not null default '#cccccc',
  size text not null,
  sku text not null unique,
  barcode text unique,
  min_stock int not null default 4 check (min_stock >= 0),
  cost bigint not null default 0 check (cost >= 0),
  desi numeric(6, 2) not null default 1,
  active boolean not null default true,
  unique (product_id, color, size)
);

-- Warehouses and the stock ledger ----------------------------------------------------------------
create table warehouses (
  id text primary key,
  name text not null,
  sellable boolean not null default true,
  active boolean not null default true
);
create table stock (
  variant_id bigint not null references variants (id),
  warehouse_id text not null references warehouses (id),
  on_hand int not null default 0 check (on_hand >= 0),
  reserved int not null default 0 check (reserved >= 0),
  damaged int not null default 0 check (damaged >= 0),
  bin text not null default '',
  primary key (variant_id, warehouse_id),
  constraint stock_not_oversold check (reserved <= on_hand)
);
create index stock_warehouse on stock (warehouse_id);
create table stock_moves (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  variant_id bigint not null references variants (id),
  warehouse_id text not null references warehouses (id),
  kind text not null check (kind in (
    'opening', 'purchase', 'manual_in', 'manual_out', 'reserve', 'release', 'ship',
    'return', 'return_damaged', 'damaged', 'lost', 'count', 'transfer_in', 'transfer_out'
  )),
  on_hand_delta int not null default 0,
  reserved_delta int not null default 0,
  damaged_delta int not null default 0,
  on_hand_after int not null,
  reserved_after int not null,
  unit_cost bigint,
  ref text,
  note text,
  staff_id uuid references staff (id)
);
create index stock_moves_variant on stock_moves (variant_id, at desc);
create index stock_moves_at on stock_moves (at desc);
create index stock_moves_ref on stock_moves (ref);
create index stock_moves_warehouse on stock_moves (warehouse_id);
create index stock_moves_staff on stock_moves (staff_id);
create table stock_counts (
  id bigint generated always as identity primary key,
  warehouse_id text not null references warehouses (id),
  title text not null,
  status text not null default 'open' check (status in ('open', 'applied', 'cancelled')),
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  staff_id uuid references staff (id)
);
create index stock_counts_warehouse on stock_counts (warehouse_id);
create index stock_counts_staff on stock_counts (staff_id);
create table stock_count_lines (
  count_id bigint not null references stock_counts (id) on delete cascade,
  variant_id bigint not null references variants (id),
  expected int not null,
  counted int check (counted >= 0),
  primary key (count_id, variant_id)
);
create index stock_count_lines_variant on stock_count_lines (variant_id);

-- Suppliers and purchasing -----------------------------------------------------------------------
create table suppliers (
  id bigint generated always as identity primary key,
  name text not null unique,
  contact text not null default '',
  phone text not null default '',
  email text not null default '',
  tax_no text not null default '',
  address text not null default '',
  lead_days int not null default 14 check (lead_days >= 0),
  payment_days int not null default 30 check (payment_days >= 0),
  quality_score int check (quality_score between 1 and 5),
  note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table supplier_prices (
  id bigint generated always as identity primary key,
  supplier_id bigint not null references suppliers (id),
  product_id text not null references products (id),
  unit_cost bigint not null check (unit_cost >= 0),
  at timestamptz not null default now()
);
create index supplier_prices_supplier on supplier_prices (supplier_id);
create index supplier_prices_product on supplier_prices (product_id, at desc);
create table purchase_orders (
  id text primary key,
  supplier_id bigint not null references suppliers (id),
  warehouse_id text not null references warehouses (id),
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'partial', 'received', 'closed', 'cancelled')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  due_on date,
  finished_at timestamptz,
  note text not null default '',
  staff_id uuid references staff (id)
);
create index purchase_orders_supplier on purchase_orders (supplier_id);
create index purchase_orders_warehouse on purchase_orders (warehouse_id);
create index purchase_orders_staff on purchase_orders (staff_id);
create table purchase_lines (
  id bigint generated always as identity primary key,
  purchase_id text not null references purchase_orders (id) on delete cascade,
  variant_id bigint not null references variants (id),
  qty int not null check (qty > 0),
  received int not null default 0 check (received >= 0),
  rejected int not null default 0 check (rejected >= 0),
  unit_cost bigint not null check (unit_cost >= 0),
  unique (purchase_id, variant_id),
  constraint purchase_not_over_received check (received + rejected <= qty)
);
create index purchase_lines_variant on purchase_lines (variant_id);
create table goods_receipts (
  id bigint generated always as identity primary key,
  purchase_id text not null references purchase_orders (id),
  at timestamptz not null default now(),
  document_no text not null default '',
  note text not null default '',
  staff_id uuid references staff (id)
);
create index goods_receipts_purchase on goods_receipts (purchase_id);
create index goods_receipts_staff on goods_receipts (staff_id);
create table goods_receipt_lines (
  receipt_id bigint not null references goods_receipts (id) on delete cascade,
  purchase_line_id bigint not null references purchase_lines (id),
  accepted int not null default 0 check (accepted >= 0),
  rejected int not null default 0 check (rejected >= 0),
  reason text not null default '',
  primary key (receipt_id, purchase_line_id)
);
create index goods_receipt_lines_line on goods_receipt_lines (purchase_line_id);
create table supplier_ledger (
  id bigint generated always as identity primary key,
  supplier_id bigint not null references suppliers (id),
  purchase_id text references purchase_orders (id),
  kind text not null check (kind in ('bill', 'payment', 'credit')),
  amount bigint not null check (amount > 0),
  at timestamptz not null default now(),
  due_on date,
  reference text not null default '',
  note text not null default '',
  staff_id uuid references staff (id)
);
create index supplier_ledger_supplier on supplier_ledger (supplier_id);
create index supplier_ledger_purchase on supplier_ledger (purchase_id);
create index supplier_ledger_staff on supplier_ledger (staff_id);

-- Customers and consent --------------------------------------------------------------------------
create table customers (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  email text,
  phone text,
  password_hash text,
  city text not null default '',
  district text not null default '',
  birth_year int check (birth_year between 1900 and 2100),
  gender text not null default '',
  analysis_ok boolean not null default false,
  email_ok boolean not null default false,
  sms_ok boolean not null default false,
  favorites text[] not null default '{}',
  addresses jsonb not null default '[]',
  profile jsonb not null default '{}',
  tags text[] not null default '{}',
  source text not null default '',
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  anonymized_at timestamptz
);
create unique index customers_email on customers (lower(email)) where email is not null;
create index customers_city on customers (city);
create table customer_sessions (
  token_hash text primary key,
  customer_id uuid not null references customers (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index customer_sessions_customer on customer_sessions (customer_id);
create table visitors (
  id text primary key,
  customer_id uuid references customers (id) on delete set null,
  analysis_ok boolean not null default false,
  first_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index visitors_customer on visitors (customer_id);
create table customer_notes (
  id bigint generated always as identity primary key,
  customer_id uuid not null references customers (id) on delete cascade,
  at timestamptz not null default now(),
  body text not null,
  staff_id uuid references staff (id)
);
create index customer_notes_customer on customer_notes (customer_id);
create index customer_notes_staff on customer_notes (staff_id);
create table legal_texts (
  id bigint generated always as identity primary key,
  kind text not null,
  version text not null,
  title text not null,
  body text not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'retired')),
  expert_checked boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (kind, version)
);
create table consents (
  id bigint generated always as identity primary key,
  customer_id uuid references customers (id) on delete set null,
  visitor_id text,
  purpose text not null check (purpose in ('analysis', 'email', 'sms', 'contract', 'cookies')),
  granted boolean not null,
  text_version text not null default '',
  source text not null default '',
  at timestamptz not null default now(),
  iys_status text not null default 'not_connected'
    check (iys_status in ('not_connected', 'pending', 'synced', 'failed', 'not_required'))
);
create index consents_customer on consents (customer_id, at desc);

-- Campaigns --------------------------------------------------------------------------------------
create table campaigns (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,32}$'),
  name text not null,
  kind text not null
    check (kind in ('percent', 'amount', 'free_shipping', 'bundle', 'buy_x_pay_y')),
  value bigint not null default 0 check (value >= 0),
  rules jsonb not null default '{}',
  audience jsonb not null default '{}',
  trigger text not null default 'manual' check (trigger in (
    'manual', 'first_order', 'favorite', 'cart', 'inactive', 'views', 'loyalty'
  )),
  channel text not null default 'none' check (channel in ('none', 'email', 'sms')),
  message text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'active', 'paused', 'ended')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  usage_limit int check (usage_limit > 0),
  per_customer int not null default 1 check (per_customer > 0),
  budget bigint check (budget >= 0),
  spend bigint not null default 0 check (spend >= 0),
  created_at timestamptz not null default now(),
  staff_id uuid references staff (id),
  check (ends_at > starts_at)
);
create index campaigns_staff on campaigns (staff_id);
create table campaign_members (
  campaign_id bigint not null references campaigns (id) on delete cascade,
  customer_id uuid not null references customers (id) on delete cascade,
  code text not null unique,
  at timestamptz not null default now(),
  primary key (campaign_id, customer_id)
);
create index campaign_members_customer on campaign_members (customer_id);

-- Orders -----------------------------------------------------------------------------------------
create sequence order_numbers start 10001;
create table orders (
  id text primary key,
  customer_id uuid references customers (id),
  visitor_id text,
  status text not null check (status in (
    'pending_payment', 'paid', 'to_prepare', 'preparing', 'ready_to_ship',
    'shipped', 'delivered', 'cancelled'
  )),
  placed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  warehouse_id text not null references warehouses (id),
  subtotal bigint not null,
  discount bigint not null default 0,
  shipping_fee bigint not null default 0,
  total bigint not null,
  cancelled_total bigint not null default 0,
  refunded_total bigint not null default 0,
  coupon text not null default '',
  campaign_id bigint references campaigns (id),
  payment_method text not null,
  delivery jsonb not null,
  billing text not null default '',
  delivery_note text not null default '',
  email text not null default '',
  city text not null default '',
  source text not null default '',
  device text not null default '',
  contract_version text not null default '',
  client_key text unique,
  printed_at timestamptz,
  label_printed_at timestamptz,
  constraint order_amounts check (
    total >= 0 and discount >= 0 and cancelled_total + refunded_total <= total
  )
);
create index orders_status on orders (status, placed_at desc);
create index orders_placed on orders (placed_at desc);
create index orders_customer on orders (customer_id, placed_at desc);
create index orders_campaign on orders (campaign_id);
create index orders_city on orders (city);
create index orders_warehouse on orders (warehouse_id);
create table order_lines (
  id bigint generated always as identity primary key,
  order_id text not null references orders (id) on delete cascade,
  variant_id bigint not null references variants (id),
  product_id text not null references products (id),
  name text not null,
  color text not null,
  size text not null,
  sku text not null,
  qty int not null check (qty > 0),
  cancelled int not null default 0 check (cancelled >= 0),
  returned int not null default 0 check (returned >= 0),
  unit_price bigint not null,
  list_price bigint not null,
  discount bigint not null default 0,
  vat_rate numeric(5, 2) not null,
  unit_cost bigint not null default 0,
  constraint line_quantities check (cancelled + returned <= qty)
);
create index order_lines_order on order_lines (order_id);
create index order_lines_product on order_lines (product_id);
create index order_lines_variant on order_lines (variant_id);
create table order_history (
  id bigint generated always as identity primary key,
  order_id text not null references orders (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null default 'status' check (kind in ('status', 'note', 'event')),
  status text,
  body text not null default '',
  staff_id uuid references staff (id),
  staff_name text
);
create index order_history_order on order_history (order_id, at);
create index order_history_staff on order_history (staff_id);
create table payments (
  id bigint generated always as identity primary key,
  order_id text not null references orders (id),
  kind text not null check (kind in ('charge', 'refund')),
  provider text not null,
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  amount bigint not null check (amount >= 0),
  fee bigint not null default 0 check (fee >= 0),
  reference text not null default '',
  test boolean not null default false,
  at timestamptz not null default now(),
  settled_on date,
  return_id text,
  staff_id uuid references staff (id)
);
create index payments_order on payments (order_id);
create index payments_at on payments (at desc);
create index payments_staff on payments (staff_id);
create unique index payments_reference on payments (provider, reference) where reference <> '';

-- Shipping ---------------------------------------------------------------------------------------
create table carriers (
  id text primary key,
  name text not null,
  tracking_url text not null default '',
  base_price bigint not null default 0,
  desi_included numeric(6, 2) not null default 1,
  price_per_desi bigint not null default 0,
  return_price bigint not null default 0,
  promised_days int not null default 3 check (promised_days > 0),
  adapter text not null default 'manual',
  active boolean not null default true
);
create table shipments (
  id bigint generated always as identity primary key,
  order_id text not null references orders (id),
  carrier_id text not null references carriers (id),
  direction text not null default 'out' check (direction in ('out', 'return')),
  tracking text not null,
  carrier_barcode text not null default '',
  status text not null default 'handed_over' check (status in (
    'handed_over', 'in_transit', 'out_for_delivery', 'delivered', 'undelivered', 'returned'
  )),
  desi numeric(6, 2) not null default 1,
  cost bigint not null default 0,
  packages int not null default 1 check (packages > 0),
  shipped_at timestamptz not null default now(),
  promised_on date,
  delivered_at timestamptz,
  checked_at timestamptz,
  unique (carrier_id, tracking)
);
create index shipments_order on shipments (order_id);
create index shipments_status on shipments (status);
create table shipment_events (
  id bigint generated always as identity primary key,
  shipment_id bigint not null references shipments (id) on delete cascade,
  at timestamptz not null default now(),
  status text not null,
  place text not null default '',
  note text not null default '',
  source text not null default 'manual'
);
create index shipment_events_shipment on shipment_events (shipment_id, at);

-- Returns and exchanges --------------------------------------------------------------------------
create table returns (
  id text primary key,
  order_id text not null references orders (id),
  kind text not null default 'return' check (kind in ('return', 'exchange')),
  status text not null default 'requested' check (status in (
    'requested', 'in_transit', 'inspection', 'approved', 'refund_pending', 'completed', 'rejected'
  )),
  reason text not null,
  description text not null default '',
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  completed_at timestamptz,
  decision text not null default '',
  tracking text not null default '',
  carrier_id text references carriers (id),
  shipping_cost bigint not null default 0 check (shipping_cost >= 0),
  refund bigint not null default 0 check (refund >= 0),
  refund_reference text not null default '',
  exchange_variant_id bigint references variants (id),
  exchange_order_id text references orders (id)
);
create index returns_order on returns (order_id);
create index returns_status on returns (status, requested_at desc);
create index returns_carrier on returns (carrier_id);
create index returns_exchange_variant on returns (exchange_variant_id);
create index returns_exchange_order on returns (exchange_order_id);
create table return_lines (
  id bigint generated always as identity primary key,
  return_id text not null references returns (id) on delete cascade,
  order_line_id bigint not null references order_lines (id),
  qty int not null check (qty > 0),
  restocked int not null default 0 check (restocked >= 0),
  damaged int not null default 0 check (damaged >= 0),
  unique (return_id, order_line_id),
  check (restocked + damaged <= qty)
);
create index return_lines_line on return_lines (order_line_id);

-- Finance ----------------------------------------------------------------------------------------
create table expenses (
  id bigint generated always as identity primary key,
  on_date date not null default current_date,
  category text not null,
  vendor text not null default '',
  amount bigint not null check (amount > 0),
  vat bigint not null default 0 check (vat >= 0 and vat <= amount),
  campaign_id bigint references campaigns (id),
  document_no text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  staff_id uuid references staff (id)
);
create index expenses_date on expenses (on_date desc);
create index expenses_campaign on expenses (campaign_id);
create index expenses_staff on expenses (staff_id);
create table invoices (
  id bigint generated always as identity primary key,
  order_id text not null references orders (id),
  return_id text references returns (id),
  kind text not null check (kind in ('e_archive', 'e_invoice', 'paper', 'credit_note')),
  number text not null unique,
  issued_on date not null,
  amount bigint not null check (amount >= 0),
  vat bigint not null default 0,
  source text not null default 'manual' check (source in ('manual', 'integrator')),
  at timestamptz not null default now(),
  staff_id uuid references staff (id)
);
create index invoices_order on invoices (order_id);
create index invoices_return on invoices (return_id);
create index invoices_staff on invoices (staff_id);

-- Messaging --------------------------------------------------------------------------------------
create table message_templates (
  id text primary key,
  name text not null,
  channel text not null check (channel in ('email', 'sms')),
  kind text not null check (kind in ('transactional', 'marketing', 'support')),
  subject text not null default '',
  body text not null,
  event text not null default '',
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create table messages (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers (id) on delete set null,
  order_id text references orders (id),
  campaign_id bigint references campaigns (id),
  template_id text references message_templates (id),
  channel text not null check (channel in ('email', 'sms')),
  kind text not null check (kind in ('transactional', 'marketing', 'support')),
  target text not null,
  subject text not null default '',
  body text not null,
  status text not null default 'queued' check (status in (
    'queued', 'sending', 'sent', 'delivered', 'failed', 'stopped'
  )),
  scheduled_at timestamptz not null default now(),
  attempts int not null default 0,
  provider_ref text not null default '',
  last_error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  staff_id uuid references staff (id)
);
create index messages_queue on messages (scheduled_at) where status = 'queued';
create index messages_created on messages (created_at desc);
create index messages_customer on messages (customer_id);
create index messages_order on messages (order_id);
create index messages_campaign on messages (campaign_id);
create index messages_template on messages (template_id);
create index messages_staff on messages (staff_id);

-- Compliance and company records -----------------------------------------------------------------
create table privacy_requests (
  id bigint generated always as identity primary key,
  customer_id uuid references customers (id) on delete set null,
  kind text not null check (kind in ('access', 'rectify', 'erase', 'anonymize', 'object')),
  applicant text not null default '',
  detail text not null default '',
  received_on date not null default current_date,
  due_on date not null,
  status text not null default 'open' check (status in ('open', 'completed', 'rejected')),
  result text not null default '',
  closed_at timestamptz,
  staff_id uuid references staff (id)
);
create index privacy_requests_customer on privacy_requests (customer_id);
create index privacy_requests_staff on privacy_requests (staff_id);
create table obligations (
  id bigint generated always as identity primary key,
  area text not null,
  title text not null,
  detail text not null default '',
  source_url text not null default '',
  owner text not null default '',
  due_on date,
  repeats text not null default '' check (repeats in ('', 'monthly', 'yearly')),
  needs text not null default '' check (needs in ('', 'expert', 'integration')),
  status text not null default 'open' check (status in ('open', 'done')),
  document_ref text not null default '',
  done_at timestamptz,
  created_at timestamptz not null default now()
);

-- Work that runs on a schedule, and print history -------------------------------------------------
create table jobs (
  name text primary key,
  last_run_at timestamptz,
  last_ok boolean,
  last_note text not null default ''
);
create table print_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  order_ids text[] not null,
  staff_id uuid references staff (id)
);
create index print_log_staff on print_log (staff_id);
