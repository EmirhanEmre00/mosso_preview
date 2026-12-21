import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openStore, shopper, stockAll } from './support/office.mjs';
import { ensureBase } from '../office/base.mjs';
import { checkCatalogue, importCatalogue, undoImport } from '../office/catalogue.mjs';
import { openDatabase } from '../office/db.mjs';
import { products } from '../lib/products.ts';

const full = { products: 400, variants: 5958, skus: 5958, photos: 1200 };
const clean = { missing_variants: 0, missing_photos: 0, shared_photos: 0 };
const old = products.filter((p) => !p.draft).map((p) => p.id);
const added = products.filter((p) => p.draft).map((p) => p.id);
let store, q, call;
/* The store as it was before the catalogue grew: 40 products with one general picture. */
async function shrink(query) {
  await query(
    'delete from stock where variant_id in (select id from variants where product_id = any($1::text[]))',
    [added],
  );
  await query('delete from variants where product_id = any($1::text[])', [added]);
  await query('delete from products where id = any($1::text[])', [added]);
  await query('delete from product_images');
  await query(`update products set image = '/images/dress.webp'`);
  await query(`delete from categories where name = 'Deri Ceket'`);
}
const kept = () =>
  q(
    `select p.id, p.name, p.price, p.compare_price, p.status, p.description, v.id as variant, v.sku, v.barcode, v.cost, s.on_hand, s.reserved
     from products p join variants v on v.product_id = p.id join stock s on s.variant_id = v.id
     where p.id = any($1::text[]) order by v.id, s.warehouse_id`,
    [old],
  );

before(async () => {
  store = await openStore();
  ({ q, call } = store);
});
after(() => store.close());

test('yeni bir mağaza tüm kataloğu eksiksiz alır', async () => {
  assert.deepEqual(await checkCatalogue(q), { ...full, ...clean });
});

test('aktarım mevcut 40 ürünün bilgisini korur, 360 ürün ekler, tekrar çalışınca bir şey yapmaz', async () => {
  await shrink(q);
  await stockAll(q, 7);
  const ada = await shopper(store, 1);
  const order = await ada.order([{ id: 'lila-tunik', color: 'Ekru', size: 'M', quantity: 1 }]);
  await ada.shop('keep', { favorites: ['lila-tunik'] });
  const state = await kept();

  const dry = await importCatalogue(store.db);
  assert.equal(dry.products, 360);
  assert.equal((await q('select count(*)::int as n from products'))[0].n, 40);

  const out = await importCatalogue(store.db, { apply: true });
  assert.deepEqual(
    [out.products, out.photos, out.updated, out.state.products],
    [360, 1200, 40, 400],
  );
  assert.deepEqual(out.state, { ...full, ...clean });
  assert.deepEqual(await kept(), state);
  const { order: seen } = await call('orders.get', { id: order.id });
  assert.equal(seen.id, order.id);
  assert.deepEqual((await ada.shop('mine')).favorites, ['lila-tunik']);

  const again = await importCatalogue(store.db, { apply: true });
  assert.deepEqual([again.products, again.variants, again.photos, again.updated], [0, 0, 0, 0]);
  assert.deepEqual(again.state, out.state);
  assert.equal((await q('select count(*)::int as n from catalogue_imports'))[0].n, 1);
});

test('SKU çakışırsa hiçbir şey yazılmaz', async () => {
  const other = await openDatabase({ mode: 'test', url: '' });
  try {
    await ensureBase(other);
    const [{ sku }] = await other.query('select sku from variants where product_id = $1 limit 1', [
      added[0],
    ]);
    await shrink(other.query);
    await other.query('update variants set sku = $1 where id = (select min(id) from variants)', [
      sku,
    ]);
    await assert.rejects(importCatalogue(other, { apply: true }), /SKU başka bir üründe/);
    assert.equal((await other.query('select count(*)::int as n from products'))[0].n, 40);
    assert.equal((await other.query('select count(*)::int as n from product_images'))[0].n, 0);
  } finally {
    await other.close();
  }
});

test('aktarım geri alınır ve yeniden yapılır', async () => {
  const out = await undoImport(store.db);
  assert.deepEqual(out, { archived: 360, restored: 40 });
  assert.equal(
    (await q(`select count(*)::int as n from products where status = 'active'`))[0].n,
    40,
  );
  assert.equal(
    (await q(`select image from products where id = 'lila-tunik'`))[0].image,
    '/images/dress.webp',
  );
  const back = await importCatalogue(store.db, { apply: true });
  assert.deepEqual([back.restored, back.updated, back.products], [360, 40, 0]);
  assert.deepEqual(back.state, { ...full, ...clean });
});

test('gerçek mağazada doğrulanmamış ürünler taslak gelir ve satılamaz', async () => {
  const live = await openDatabase({ mode: 'live', url: '' });
  try {
    await ensureBase(live);
    const rows = await live.query(
      'select status, count(*)::int as n from products group by status order by status',
    );
    assert.deepEqual(rows, [
      { status: 'active', n: 40 },
      { status: 'draft', n: 360 },
    ]);
    const [{ n }] = await live.query(
      `select count(*)::int as n from variants v join products p on p.id = v.product_id where p.status = 'draft' and v.barcode is not null`,
    );
    assert.equal(n, 0);
  } finally {
    await live.close();
  }
});

test('panelde değişen renk fotoğrafı mağazada görünür ve yeni aktarım onu ezmez', async () => {
  const { product, variants, photos } = await call('products.get', { id: 'lila-tunik' });
  const body = {
    ...product,
    price: String(product.price / 100),
    compare_price: product.compare_price ? String(product.compare_price / 100) : '',
    vat_rate: String(product.vat_rate),
    variants: variants.map(({ cost, ...v }) => ({ ...v, min_stock: String(v.min_stock) })),
  };
  const next = photos.map((row) =>
    row.color === 'Ekru' ? { ...row, images: ['/media/yeni.webp', ...row.images] } : row,
  );
  await call('products.save', { ...body, photos: next });
  const shown = async () =>
    (await store.shop('mine')).products
      .find((p) => p.id === 'lila-tunik')
      .colors.find((c) => c.name === 'Ekru').gallery;
  assert.equal((await shown())[0], '/media/yeni.webp');
  await importCatalogue(store.db, { apply: true });
  assert.equal((await shown()).length, 2);
  await assert.rejects(
    call('products.save', {
      ...body,
      photos: [...next, { color: 'Olmayan', images: ['/media/a.webp'] }],
    }),
  );
  await assert.rejects(
    call('products.save', {
      ...body,
      photos: photos.map((row) => ({ ...row, images: ['/media/ayni.webp'] })),
    }),
    /iki renkte/,
  );
});

test('favori rengi ve sipariş satırı seçilen rengin fotoğrafını taşır', async () => {
  const ada = await shopper(store, 2);
  await ada.shop('keep', {
    favorites: ['mor-sal', 'lila-tunik'],
    favoriteColors: { 'lila-tunik': 'Siyah', 'mor-sal': 'Olmayan renk', baska: 'Siyah' },
  });
  const [row] = await q(
    `select favorite_colors from customers where email = 'musteri2@example.com'`,
  );
  assert.deepEqual(row.favorite_colors, { 'lila-tunik': 'Siyah' });
  const order = await ada.order([{ id: 'lila-tunik', color: 'Siyah', size: 'M', quantity: 1 }]);
  const { lines } = await call('orders.get', { id: order.id });
  assert.equal(lines[0].image, '/images/catalog/lila-tunik/siyah-front.webp');
});

test('stok sınırları yalnız değiştiğinde yeniden gönderilir', async () => {
  const ada = await shopper(store, 3);
  const first = await ada.shop('mine');
  assert.ok(first.limits.length);
  const same = await ada.shop('mine', { stock: first.stock });
  assert.equal(same.limits, undefined);
  assert.equal(same.stock, first.stock);
});
