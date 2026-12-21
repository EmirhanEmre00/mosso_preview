import { products } from '../lib/products.ts';
import { categoryTree } from '../lib/categories.mjs';
import { innerBarcode, makeSku, slug } from './catalog.mjs';
import { check, json, one } from './kit.mjs';

/* The catalogue in lib/data/catalog.json as table rows. Products are matched by id, variants by
   product, color and size, photos by product, color and position. Never by order or by name. */
export function catalogueRows() {
  const rows = { products: [], variants: [], photos: [] };
  products.forEach((p, sort) => {
    rows.products.push({
      id: p.id,
      name: p.name,
      category: p.category,
      groups: p.groups || [],
      price: Math.round(p.price * 100),
      compare_price: p.oldPrice ? Math.round(p.oldPrice * 100) : null,
      tag: p.tag || null,
      image: p.image,
      description: p.description,
      attributes: p.texture ? { Doku: p.texture } : {},
      draft: !!p.draft,
      sort,
    });
    for (const color of p.colors) {
      color.gallery.forEach((url, i) =>
        rows.photos.push({
          product_id: p.id,
          color: color.name,
          position: i + 1,
          url,
          alt: `${p.name} · ${color.name}`,
        }),
      );
      for (const size of p.sizes)
        rows.variants.push({
          product_id: p.id,
          color: color.name,
          color_hex: color.hex,
          size,
          sku: makeSku(p.id, color.name, size),
        });
    }
  });
  return rows;
}

/* Adds what is missing and never changes the name, price, stock, SKU or status of a product that is
   already there. In a real store the unconfirmed products arrive as drafts: they are not on sale, have
   no barcode and no stock until someone completes them in the panel. Run it inside a transaction. */
export async function addCatalogue(q, mode) {
  const rows = catalogueRows();
  const known = new Map(
    (await q('select id, image from products for update')).map((row) => [row.id, row.image]),
  );
  const report = { products: 0, variants: 0, photos: 0, covers: {}, added: [], skipped: [] };

  let sort = 0;
  for (const [parent, children] of Object.entries(categoryTree)) {
    await q(
      `insert into categories (id, name, sort) select $1, $2, $3
       where not exists (select 1 from categories where id = $1 or name = $2)`,
      [slug(parent), parent, sort++],
    );
    for (const name of children)
      await q(
        `insert into categories (id, name, parent_id, sort) select $1, $2, (select id from categories where name = $3), $4
         where not exists (select 1 from categories where id = $1 or name = $2)`,
        [slug(name), name, parent, sort++],
      );
  }

  const fresh = rows.products.filter((p) => !known.has(p.id));
  const added = new Set(fresh.map((p) => p.id));
  const last = (await one(q, 'select coalesce(max(sort), -1)::int as n from products')).n;
  await q(
    `insert into products (id, name, category, groups, price, compare_price, tag, image, description, attributes, status, sort)
     select id, name, category, groups, price, compare_price, tag, image, description, attributes, status, sort
     from jsonb_populate_recordset(null::products, $1::jsonb)`,
    [
      json(
        fresh.map(({ draft, ...p }, i) => ({
          ...p,
          status: draft && mode === 'live' ? 'draft' : 'active',
          sort: last + 1 + i,
        })),
      ),
    ],
  );
  const variants = rows.variants.filter((v) => added.has(v.product_id));
  const taken = await q('select sku from variants where sku = any($1::text[])', [
    variants.map((v) => v.sku),
  ]);
  check(!taken.length, `Bu SKU başka bir üründe kullanılıyor: ${taken[0]?.sku}`, 409);
  const made = await q(
    `with fresh as (
       insert into variants (product_id, color, color_hex, size, sku)
       select product_id, color, color_hex, size, sku from jsonb_populate_recordset(null::variants, $1::jsonb)
       returning id, product_id
     ) select f.id, p.status from fresh f join jsonb_to_recordset($2::jsonb) as p(id text, status text) on p.id = f.product_id`,
    [
      json(variants),
      json(
        fresh.map((p) => ({ id: p.id, status: p.draft && mode === 'live' ? 'draft' : 'active' })),
      ),
    ],
  );
  const sellable = made.filter((row) => row.status === 'active');
  await q(
    `update variants v set barcode = x.code from unnest($1::bigint[], $2::text[]) as x(id, code) where v.id = x.id`,
    [sellable.map((row) => row.id), sellable.map((row) => innerBarcode(row.id))],
  );
  await q(
    `insert into stock (variant_id, warehouse_id) select x, 'merkez' from unnest($1::bigint[]) x`,
    [made.map((row) => row.id)],
  );

  /* A product that has color photos already keeps them, also when they were changed in the panel. */
  const done = new Set(
    (await q('select distinct product_id as id from product_images')).map((row) => row.id),
  );
  const colors = new Set(
    (await q('select distinct product_id, color from variants')).map((v) =>
      json([v.product_id, v.color]),
    ),
  );
  const photos = rows.photos.filter((photo) => {
    if (done.has(photo.product_id) || !(known.has(photo.product_id) || added.has(photo.product_id)))
      return false;
    if (colors.has(json([photo.product_id, photo.color]))) return true;
    report.skipped.push(`${photo.product_id} / ${photo.color}`);
    return false;
  });
  await q(
    `insert into product_images (product_id, color, position, url, alt)
     select product_id, color, position, url, alt from jsonb_populate_recordset(null::product_images, $1::jsonb)`,
    [json(photos)],
  );
  const changed = [...new Set(photos.map((photo) => photo.product_id))].filter((id) =>
    known.has(id),
  );
  for (const id of changed) report.covers[id] = known.get(id);
  await syncCovers(q, changed);

  return Object.assign(report, {
    products: fresh.length,
    variants: made.length,
    photos: photos.length,
    added: [...added],
  });
}

/* The main picture of a product always belongs to its first color on sale that has a photo. */
export async function syncCovers(q, ids) {
  await q(
    `update products p set image = x.url, updated_at = now()
     from (select distinct on (v.product_id) v.product_id, i.url from variants v
           join product_images i on i.product_id = v.product_id and i.color = v.color and i.position = 1
           where v.product_id = any($1::text[]) order by v.product_id, v.active desc, v.id) x
     where p.id = x.product_id and p.image is distinct from x.url`,
    [ids],
  );
}

/* Every catalogue product, color and size must be there with exactly its own photos. */
export async function checkCatalogue(q) {
  const rows = catalogueRows();
  const ids = rows.products.map((p) => p.id);
  const [have, photos] = [
    await q(
      'select product_id, color, size, sku from variants where product_id = any($1::text[])',
      [ids],
    ),
    await q(
      'select product_id, color, position, url from product_images where product_id = any($1::text[])',
      [ids],
    ),
  ];
  const variants = new Set(have.map((v) => json([v.product_id, v.color, v.size])));
  const owners = new Map();
  for (const photo of photos) {
    const owner = json([photo.product_id, photo.color]);
    if (!owners.has(photo.url)) owners.set(photo.url, new Set());
    owners.get(photo.url).add(owner);
  }
  return {
    products: (
      await one(q, 'select count(*)::int as n from products where id = any($1::text[])', [ids])
    ).n,
    variants: have.length,
    skus: new Set(have.map((v) => v.sku)).size,
    photos: photos.length,
    missing_variants: rows.variants.filter(
      (v) => !variants.has(json([v.product_id, v.color, v.size])),
    ).length,
    missing_photos: rows.photos.filter(
      (photo) => !photos.some((p) => p.product_id === photo.product_id && p.color === photo.color),
    ).length,
    shared_photos: [...owners.values()].filter((set) => set.size > 1).length,
  };
}

class DryRun extends Error {}
/* Without apply the same work is done and then rolled back, so the report shows what would happen. */
export async function importCatalogue(db, { apply = false } = {}) {
  let out;
  try {
    await db.tx(async (q) => {
      await q("select pg_advisory_xact_lock(hashtext('mosso-base'))");
      const undone = await one(
        q,
        `select added from catalogue_imports where id = (select max(id) from catalogue_imports) and undone_at is not null`,
      );
      const { added, covers, ...report } = await addCatalogue(q, db.mode);
      const back = undone?.added || [];
      if (back.length)
        await q(
          `update products set status = $2, updated_at = now() where id = any($1::text[]) and status = 'archived'`,
          [back, db.mode === 'live' ? 'draft' : 'active'],
        );
      const state = await checkCatalogue(q);
      check(
        !state.missing_variants && !state.missing_photos && !state.shared_photos,
        `Katalog eksik kaldı, hiçbir şey yazılmadı: ${json(state)}`,
      );
      if (added.length || back.length || Object.keys(covers).length)
        await q('insert into catalogue_imports (added, covers) values ($1, $2::jsonb)', [
          [...added, ...back],
          json(covers),
        ]);
      out = { ...report, restored: back.length, updated: Object.keys(covers).length, state };
      if (!apply) throw new DryRun();
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  return { ...out, applied: apply };
}

/* Takes the last import back without deleting anything that an order or a stock record may point to:
   added products go to the archive, and the older products get their previous pictures again. */
export async function undoImport(db) {
  return db.tx(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('mosso-base'))");
    const last = await one(
      q,
      'select id, added, covers from catalogue_imports where undone_at is null order by id desc limit 1',
    );
    check(last, 'Geri alınacak bir katalog aktarımı yok.');
    await q(
      `update products set status = 'archived', updated_at = now() where id = any($1::text[])`,
      [last.added],
    );
    const ids = Object.keys(last.covers);
    await q('delete from product_images where product_id = any($1::text[])', [ids]);
    await q(
      `update products p set image = x.value, updated_at = now() from jsonb_each_text($1::jsonb) x where p.id = x.key`,
      [json(last.covers)],
    );
    await q('update catalogue_imports set undone_at = now() where id = $1', [last.id]);
    return { archived: last.added.length, restored: ids.length };
  });
}
