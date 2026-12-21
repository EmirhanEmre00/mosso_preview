-- Every color of a product has its own photos. Position 1 is the cover of that color.
create table product_images (
  product_id text not null references products (id) on delete cascade,
  color text not null,
  position int not null default 1 check (position > 0),
  url text not null,
  alt text not null default '',
  primary key (product_id, color, position)
);

-- What a catalogue import changed, so that it can be taken back.
create table catalogue_imports (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  added text[] not null default '{}',
  covers jsonb not null default '{}',
  undone_at timestamptz
);

-- The color a favorite was saved in, by product id.
alter table customers add column favorite_colors jsonb;

alter table product_images enable row level security;
alter table catalogue_imports enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute format('revoke all on all tables in schema %I from anon, authenticated', current_schema());
    execute format('revoke all on all sequences in schema %I from anon, authenticated', current_schema());
  end if;
end $$;
