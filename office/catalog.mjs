import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { syncCovers } from './catalogue.mjs';
import { hash } from './security.mjs';
import { readTable } from './sheets.mjs';

export const productStatuses = { draft: 'Taslak', active: 'Satışta', archived: 'Arşiv' };
const turkish = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const slug = (value) =>
  String(value)
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşüâîû]/g, (c) => turkish[c])
    .normalize('NFD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
export const makeSku = (product, color, size) =>
  ['MS', product, color, size]
    .map((part) => slug(part))
    .join('-')
    .toUpperCase();

/* A valid EAN-13 from the 20-29 range, which GS1 reserves for use inside a company. */
export function innerBarcode(id) {
  const base = '29' + String(id).padStart(10, '0');
  const sum = [...base].reduce((n, digit, i) => n + digit * (i % 2 ? 3 : 1), 0);
  return base + ((10 - (sum % 10)) % 10);
}

const localPhoto = /^\/(images|media)\/[\w./-]+$/;
function readProduct(body) {
  const price = kurus(body.price, 'Fiyat', { min: 1 });
  const compare =
    body.compare_price === '' || body.compare_price == null
      ? null
      : kurus(body.compare_price, 'Eski fiyat');
  check(compare === null || compare >= price, 'Eski fiyat, satış fiyatından düşük olamaz.');
  const vat = Number(String(body.vat_rate ?? 10).replace(',', '.'));
  check(vat >= 0 && vat <= 100, 'KDV oranı geçerli değil.');
  const image = text(body.image, 300);
  check(!image || localPhoto.test(image), 'Görsel adresi geçerli değil.');
  return {
    name: need(body.name, 'Ürün adı', 160),
    category: need(body.category, 'Kategori', 80),
    groups: list(body.groups, 20)
      .map((g) => text(g, 80))
      .filter(Boolean),
    price,
    compare_price: compare,
    vat_rate: vat,
    tag: text(body.tag, 40) || null,
    image,
    gallery: json(list(body.gallery, 12).filter((url) => localPhoto.test(url))),
    description: text(body.description, 4000),
    attributes: json(
      Object.fromEntries(
        Object.entries(body.attributes || {})
          .slice(0, 30)
          .map(([key, value]) => [text(key, 60), text(String(value), 200)])
          .filter(([key, value]) => key && value),
      ),
    ),
    status: oneOf(body.status || 'draft', Object.keys(productStatuses), 'Durum'),
  };
}

async function writeVariants(q, product, variants, canSeeCost) {
  const kept = [];
  for (const item of variants) {
    const color = need(item.color, 'Renk', 60),
      size = need(item.size, 'Beden', 40);
    const hex = /^#[0-9a-f]{6}$/i.test(item.color_hex || '') ? item.color_hex : '#cccccc';
    const sku = (text(item.sku, 80) || makeSku(product, color, size)).toUpperCase();
    const taken = await one(
      q,
      `select sku from variants where (sku = $1 or ($2::text is not null and barcode = $2))
         and not (product_id = $3 and color = $4 and size = $5)`,
      [sku, text(item.barcode, 60) || null, product, color, size],
    );
    check(!taken, `${sku} SKU veya barkodu başka bir varyantta kullanılıyor.`);
    const min = whole(item.min_stock === '' ? 4 : (item.min_stock ?? 4), 'Alt sınır', 0, 100000);
    const row = await one(
      q,
      `insert into variants (product_id, color, color_hex, size, sku, barcode, min_stock, active)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (product_id, color, size) do update set color_hex = $3, sku = $5,
         barcode = coalesce($6, variants.barcode), min_stock = $7, active = $8
       returning id, barcode`,
      [product, color, hex, size, sku, text(item.barcode, 60) || null, min, item.active !== false],
    );
    if (!row.barcode)
      await q('update variants set barcode = $2 where id = $1', [row.id, innerBarcode(row.id)]);
    if (canSeeCost && item.cost !== undefined && item.cost !== '')
      await q('update variants set cost = $2 where id = $1', [row.id, kurus(item.cost, 'Maliyet')]);
    kept.push(row.id);
  }
  // A variant that was sold or counted before stays in the records and is only taken off sale.
  await q('update variants set active = false where product_id = $1 and id <> all($2::bigint[])', [
    product,
    kept,
  ]);
  return kept.length;
}

/* Replaces the photos of every color. Photos of a color the product does not have are refused. */
async function writePhotos(q, product, name, photos) {
  const colors = (
    await q('select distinct color from variants where product_id = $1', [product])
  ).map((row) => row.color);
  const rows = list(photos, 60).flatMap((item) => {
    const color = oneOf(item?.color, colors, 'Fotoğrafın rengi');
    return [...new Set(list(item.images, 12))].map((url, i) => {
      check(typeof url === 'string' && localPhoto.test(url), 'Görsel adresi geçerli değil.');
      return { product_id: product, color, position: i + 1, url, alt: `${name} · ${color}` };
    });
  });
  for (const row of rows)
    check(
      !rows.some((x) => x.url === row.url && x.color !== row.color),
      `Aynı fotoğraf iki renkte kullanılamaz: ${row.color}`,
    );
  await q('delete from product_images where product_id = $1', [product]);
  await q(
    `insert into product_images (product_id, color, position, url, alt)
     select product_id, color, position, url, alt from jsonb_populate_recordset(null::product_images, $1::jsonb)`,
    [json(rows)],
  );
}

const columns = [
  ['id', 'Ürün kodu'],
  ['name', 'Ürün adı'],
  ['category', 'Kategori'],
  ['price', 'Fiyat'],
  ['compare_price', 'Eski fiyat'],
  ['vat_rate', 'KDV oranı'],
  ['status', 'Durum'],
  ['tag', 'Etiket'],
  ['color', 'Renk'],
  ['color_hex', 'Renk kodu'],
  ['size', 'Beden'],
  ['sku', 'SKU'],
  ['barcode', 'Barkod'],
  ['min_stock', 'Alt sınır'],
  ['cost', 'Maliyet'],
  ['desi', 'Desi'],
  ['stock', 'Stok (bilgi)'],
  ['image', 'Görsel'],
  ['description', 'Açıklama'],
];
const moneyColumns = ['price', 'compare_price', 'cost'];
export async function catalogRows(q) {
  const rows = await q(
    `select p.id, p.name, p.category, p.price, p.compare_price, p.vat_rate, p.status, p.tag, v.color,
       v.color_hex, v.size, v.sku, v.barcode, v.min_stock, v.cost, v.desi,
       (select coalesce(sum(on_hand), 0)::int from stock where variant_id = v.id) as stock,
       p.image, p.description
     from products p join variants v on v.product_id = p.id order by p.sort, p.id, v.color, v.id`,
  );
  return [
    columns.map(([, label]) => label),
    ...rows.map((row) =>
      columns.map(([key]) =>
        key === 'status'
          ? productStatuses[row.status]
          : moneyColumns.includes(key) && row[key] !== null
            ? row[key] / 100
            : row[key],
      ),
    ),
  ];
}

/* Turns a sheet into products. Every row is checked before anything is written. */
export function parseCatalog(rows) {
  const plain = (value) => slug(String(value).replace(/\(.*\)/, ''));
  const names = new Map(columns.map(([key, label]) => [plain(label), key]));
  const keys = rows[0].map((label) => names.get(plain(label)) || null);
  for (const key of ['id', 'name', 'category', 'price', 'color', 'size'])
    check(keys.includes(key), `"${columns.find(([k]) => k === key)[1]}" sütunu eksik.`);
  const products = new Map(),
    errors = [];
  rows.slice(1).forEach((cells, i) => {
    const row = Object.fromEntries(keys.map((key, x) => [key, cells[x] ?? '']).filter(([k]) => k));
    try {
      const id = slug(row.id);
      check(id.length >= 2, 'Ürün kodu geçerli değil.');
      const status = row.status
        ? Object.keys(productStatuses).find(
            (key) => plain(productStatuses[key]) === plain(row.status) || key === row.status,
          )
        : 'draft';
      check(status, 'Durum; Taslak, Satışta veya Arşiv olmalı.');
      const text2 = Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'number' && !moneyColumns.includes(key) ? String(value) : value,
        ]),
      );
      const data = { ...text2, id, status };
      if (!products.has(id)) {
        readProduct(data);
        products.set(id, { ...data, variants: [] });
      }
      const variant = {
        color: need(data.color, 'Renk', 60),
        size: need(data.size, 'Beden', 40),
        color_hex: data.color_hex,
        sku: data.sku,
        barcode: data.barcode,
        min_stock: data.min_stock === undefined ? '' : data.min_stock,
        cost: data.cost,
      };
      if (variant.min_stock !== '') whole(variant.min_stock, 'Alt sınır', 0, 100000);
      if (variant.cost !== undefined && variant.cost !== '') kurus(variant.cost, 'Maliyet');
      const own = products.get(id).variants;
      check(
        !own.some((v) => v.color === variant.color && v.size === variant.size),
        'Aynı renk ve beden iki kez yazılmış.',
      );
      own.push(variant);
    } catch (error) {
      errors.push({ row: i + 2, message: error.message });
    }
  });
  return { products: [...products.values()], errors };
}

export async function saveProduct(q, id, body, { costs = true } = {}) {
  const data = readProduct(body);
  await q(`insert into categories (id, name) values ($1, $2) on conflict do nothing`, [
    slug(data.category),
    data.category,
  ]);
  const keys = Object.keys(data),
    values = Object.values(data);
  await q(
    `insert into products (id, ${keys.join(', ')}, sort)
     values ($1, ${keys.map((_, i) => `$${i + 2}`).join(', ')}, (select coalesce(max(sort), 0) + 1 from products))
     on conflict (id) do update set ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')}, updated_at = now()`,
    [id, ...values],
  );
  const variants = list(body.variants, 500);
  check(variants.length, 'En az bir renk ve beden ekle.');
  await writeVariants(q, id, variants, costs);
  if (Array.isArray(body.photos)) await writePhotos(q, id, data.name, body.photos);
  await syncCovers(q, [id]);
}

const sorts = {
  name: 'p.name',
  price: 'p.price',
  stock: 'stock',
  sold: 'sold',
  revenue: 'revenue',
  views: 'views',
  sort: 'p.sort',
  profit: 'profit',
};
export const actions = {
  'products.list': {
    need: 'products.view',
    async run({ q, body }) {
      const f = filters();
      if (body.status) f.add('p.status = ?', body.status);
      else f.add(`p.status <> 'archived'`);
      if (body.category)
        f.add('(p.category = ? or ? = any(p.groups))', body.category, body.category);
      if (body.collection)
        f.add(
          'exists (select 1 from collection_products c where c.product_id = p.id and c.collection_id = ?)',
          body.collection,
        );
      if (text(body.search))
        f.add(
          `(p.name ilike ? or p.id ilike ? or exists (select 1 from variants v where v.product_id = p.id
             and (v.sku ilike ? or v.barcode ilike ?)))`,
          ...Array(4).fill(like(body.search)),
        );
      const page = paging({ dir: body.sort ? body.dir : 'asc', ...body }, sorts, 'sort');
      const rows = await q(
        `select p.id, p.name, p.category, p.price, p.compare_price, p.image, p.tag, p.status, p.sort, p.vat_rate,
           coalesce(s.stock, 0)::int as stock, coalesce(s.variants, 0)::int as variants, coalesce(s.out, 0)::int as out_of_stock,
           coalesce(l.sold, 0)::int as sold, coalesce(l.net, 0)::bigint as revenue, coalesce(l.profit, 0)::bigint as profit,
           l.return_rate, coalesce(d.views, 0)::int as views, count(*) over ()::int as full_count
         from products p
         left join (
           select v.product_id, sum(t.on_hand - t.reserved) as stock, count(distinct v.id) as variants,
             count(distinct v.id) filter (where coalesce(t.on_hand - t.reserved, 0) <= 0) as out
           from variants v left join stock t on t.variant_id = v.id where v.active group by 1
         ) s on s.product_id = p.id
         left join (
           select product_id, sum(sold) as sold, sum(net) as net, sum(net - vat - cost) as profit,
             round(100.0 * sum(returned) / nullif(sum(sold), 0), 1) as return_rate
           from sales_lines where placed_at > now() - interval '30 days' group by 1
         ) l on l.product_id = p.id
         left join (select product_id, sum(views) as views from daily_product_stats
           where day > current_date - 30 group by 1) d on d.product_id = p.id
         ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0 };
    },
  },
  'products.options': {
    need: 'products.view',
    run: async ({ q, body }) => ({
      categories: await q(
        `select c.*, count(p.id)::int as products from categories c
         left join products p on p.category = c.name and p.status <> 'archived'
         group by c.id order by c.sort, c.name`,
      ),
      collections: await q(
        `select c.*, coalesce(json_agg(x.product_id) filter (where x.product_id is not null), '[]') as products
         from collections c left join collection_products x on x.collection_id = c.id
         group by c.id order by c.name`,
      ),
      products: await q(
        `select id, name, category, price, image from products where status <> 'archived' order by sort, name`,
      ),
      /* Thousands of rows, so only the asked products. */
      variants: await q(
        `select v.id, v.product_id, v.color, v.size, v.sku, v.cost from variants v join products p on p.id = v.product_id
         where v.active and p.status <> 'archived' and p.id = any($1::text[]) order by v.product_id, v.color, v.id`,
        [list(body.products, 100).map(String)],
      ),
    }),
  },
  'products.get': {
    need: 'products.view',
    async run({ q, body }) {
      const id = text(body.id, 80);
      const product = await one(q, 'select * from products where id = $1', [id]);
      check(product, 'Ürün bulunamadı.', 404);
      const variants = await q(
        `select v.*, coalesce(sum(s.on_hand), 0)::int as on_hand, coalesce(sum(s.reserved), 0)::int as reserved,
           coalesce((select sum(l.sold) from sales_lines l where l.variant_id = v.id and l.placed_at > now() - interval '90 days'), 0)::int as sold90
         from variants v left join stock s on s.variant_id = v.id where v.product_id = $1
         group by v.id order by v.active desc, v.color, v.id`,
        [id],
      );
      const weeks = await q(
        `select to_char(date_trunc('week', day), 'YYYY-MM-DD') as week, sum(sold)::int as sold, sum(net)::bigint as net
         from sales_lines where product_id = $1 and placed_at > now() - interval '26 weeks' group by 1 order by 1`,
        [id],
      );
      const totals = await one(
        q,
        `select coalesce(sum(sold), 0)::int as sold, coalesce(sum(returned), 0)::int as returned, coalesce(sum(net), 0)::bigint as net,
           coalesce(sum(vat), 0)::bigint as vat, coalesce(sum(cost), 0)::bigint as cost
         from sales_lines where product_id = $1 and placed_at > now() - interval '90 days'`,
        [id],
      );
      const interest = await one(
        q,
        `select coalesce(sum(views), 0)::int as views, coalesce(sum(favorites), 0)::int as favorites, coalesce(sum(carts), 0)::int as carts,
           coalesce(round(sum(seconds)::numeric / nullif(sum(views), 0)), 0)::int as seconds
         from daily_product_stats where product_id = $1 and day > current_date - 90`,
        [id],
      );
      const prices = await q(
        `select at, action, detail, staff_name from audit_log where entity = 'product' and entity_id = $1 order by id desc limit 20`,
        [id],
      );
      const photos = await q(
        `select color, json_agg(url order by position) as images from product_images where product_id = $1 group by color`,
        [id],
      );
      return { product, variants, photos, weeks, totals, interest, log: prices };
    },
  },
  'products.save': {
    need: 'products.edit',
    writes: true,
    async run({ q, body, audit }) {
      let id = text(body.id, 80);
      const before =
        id &&
        (await one(
          q,
          'select price, compare_price, status from products where id = $1 for update',
          [id],
        ));
      if (!id) {
        id = slug(need(body.name, 'Ürün adı'));
        check(id.length > 1, 'Ürün adı geçerli değil.');
        if (await one(q, 'select 1 from products where id = $1', [id]))
          id += '-' + Date.now().toString(36);
      } else check(before, 'Ürün bulunamadı.', 404);
      await saveProduct(q, id, body);
      const after = await one(
        q,
        'select price, compare_price, status from products where id = $1',
        [id],
      );
      await audit(before ? 'Ürün güncellendi' : 'Ürün eklendi', 'product', id, { before, after });
      return { id };
    },
  },
  'products.bulk': {
    need: 'products.edit',
    writes: true,
    async run({ q, body, audit }) {
      const ids = list(body.ids, 1000).map((id) => text(id, 80));
      check(ids.length, 'Ürün seç.');
      const kind = oneOf(
        body.kind,
        ['price', 'sale', 'sale_end', 'status', 'category', 'tag', 'collection'],
        'İşlem',
      );
      if (kind === 'price' || kind === 'sale') {
        const percent = Number(String(body.value).replace(',', '.'));
        check(
          percent >= -90 && percent <= 500 && percent !== 0,
          'Yüzde -90 ile 500 arasında olmalı.',
        );
        check(kind !== 'sale' || percent < 0, 'İndirim için eksi bir yüzde yaz.');
        // Prices are rounded to whole lira. A sale keeps the previous price as the crossed-out price.
        await q(
          `update products set compare_price = case when $3 then greatest(coalesce(compare_price, price), price) else compare_price end,
             price = greatest(100, round(price * (100 + $2::numeric) / 10000) * 100)::bigint, updated_at = now()
           where id = any($1::text[])`,
          [ids, percent, kind === 'sale'],
        );
        await q(
          'update products set compare_price = null where id = any($1::text[]) and compare_price < price',
          [ids],
        );
      } else if (kind === 'sale_end')
        await q(
          'update products set price = compare_price, compare_price = null, updated_at = now() where id = any($1::text[]) and compare_price > price',
          [ids],
        );
      else if (kind === 'status')
        await q('update products set status = $2, updated_at = now() where id = any($1::text[])', [
          ids,
          oneOf(body.value, Object.keys(productStatuses), 'Durum'),
        ]);
      else if (kind === 'category')
        await q(
          'update products set category = $2, updated_at = now() where id = any($1::text[])',
          [ids, need(body.value, 'Kategori', 80)],
        );
      else if (kind === 'tag')
        await q('update products set tag = $2, updated_at = now() where id = any($1::text[])', [
          ids,
          text(body.value, 40) || null,
        ]);
      else
        await q(
          'insert into collection_products (collection_id, product_id) select $2, x from unnest($1::text[]) x on conflict do nothing',
          [ids, need(body.value, 'Koleksiyon', 60)],
        );
      await audit('Toplu ürün işlemi', 'product', ids[0], {
        kind,
        value: text(String(body.value ?? ''), 80),
        count: ids.length,
        ids: ids.slice(0, 50),
      });
      return { count: ids.length };
    },
  },
  'products.saveCategory': {
    need: 'products.edit',
    writes: true,
    async run({ q, body, audit }) {
      const name = need(body.name, 'Kategori adı', 80);
      const id = text(body.id, 80) || slug(name);
      const before = await one(q, 'select name from categories where id = $1', [id]);
      check(text(body.parent, 80) !== id, 'Kategori kendi altında olamaz.');
      await q(
        `insert into categories (id, name, parent_id, sort, active) values ($1, $2, $3, $4, $5)
         on conflict (id) do update set name = $2, parent_id = $3, sort = $4, active = $5`,
        [
          id,
          name,
          text(body.parent, 80) || null,
          whole(body.sort || 0, 'Sıra', 0, 10000),
          body.active !== false,
        ],
      );
      if (before && before.name !== name)
        await q('update products set category = $2 where category = $1', [before.name, name]);
      await audit('Kategori kaydedildi', 'category', id);
      return { id };
    },
  },
  'products.saveCollection': {
    need: 'products.edit',
    writes: true,
    async run({ q, body, audit }) {
      const name = need(body.name, 'Koleksiyon adı', 80);
      const id = text(body.id, 80) || slug(name);
      await q(
        `insert into collections (id, name, active) values ($1, $2, $3) on conflict (id) do update set name = $2, active = $3`,
        [id, name, body.active !== false],
      );
      if (Array.isArray(body.products)) {
        await q('delete from collection_products where collection_id = $1', [id]);
        await q(
          'insert into collection_products (collection_id, product_id) select $1, id from products where id = any($2::text[])',
          [id, body.products],
        );
      }
      await audit('Koleksiyon kaydedildi', 'collection', id);
      return { id };
    },
  },
  'products.import': {
    need: 'products.edit',
    writes: true,
    replay: false,
    async run({ q, body, audit }) {
      const { products, errors } = parseCatalog(readTable(body.file));
      const known = new Set((await q('select id from products')).map((row) => row.id));
      const summary = {
        products: products.length,
        variants: products.reduce((n, p) => n + p.variants.length, 0),
        created: products.filter((p) => !known.has(p.id)).length,
        updated: products.filter((p) => known.has(p.id)).length,
        errors: errors.slice(0, 50),
        error_count: errors.length,
      };
      if (!body.apply) return summary;
      check(!errors.length, 'Önce dosyadaki hataları düzelt. Hiçbir ürün değiştirilmedi.');
      for (const product of products) {
        const old = await one(
          q,
          'select groups, gallery, attributes, image, description, variants.n from products, lateral (select count(*) as n from variants where product_id = products.id) variants where id = $1',
          [product.id],
        );
        // Columns that are not in the sheet keep their current value, and so do variants it leaves out.
        const missing = old
          ? (
              await q(
                'select color, color_hex, size, sku, barcode, min_stock, active from variants where product_id = $1',
                [product.id],
              )
            ).filter((v) => !product.variants.some((n) => n.color === v.color && n.size === v.size))
          : [];
        // A new picture in the sheet is the cover, and the cover is the first photo of the first color.
        if (old && product.image && product.image !== old.image)
          await q(
            `update product_images set url = $2 where product_id = $1 and position = 1
               and color = (select color from variants where product_id = $1 order by active desc, id limit 1)`,
            [product.id, product.image],
          );
        await saveProduct(q, product.id, {
          ...product,
          groups: old?.groups || [],
          gallery: old?.gallery || [],
          attributes: old?.attributes || {},
          image: product.image || old?.image || '',
          description: product.description || old?.description || '',
          variants: [...product.variants, ...missing],
        });
      }
      await audit('Ürün dosyası yüklendi', 'product', products[0]?.id, {
        created: summary.created,
        updated: summary.updated,
      });
      return { ...summary, applied: true };
    },
  },
  'products.upload': {
    need: 'products.edit',
    writes: true,
    async run({ body, audit, mediaFolder }) {
      const data = Buffer.from(String(body.data || ''), 'base64');
      check(data.length > 100 && data.length <= 4_000_000, 'Görsel en fazla 4 MB olabilir.');
      const kind =
        data.readUInt32BE(0) === 0x89504e47
          ? 'png'
          : data.readUInt16BE(0) === 0xffd8
            ? 'jpg'
            : data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP'
              ? 'webp'
              : '';
      check(kind, 'Yalnızca JPG, PNG veya WebP yüklenebilir.');
      const name = `${hash(data).slice(0, 24)}.${kind}`;
      mkdirSync(mediaFolder, { recursive: true });
      writeFileSync(join(mediaFolder, name), data);
      await audit('Görsel yüklendi', 'media', name);
      return { url: '/media/' + name };
    },
  },
};
