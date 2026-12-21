import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateCart } from '../lib/cart.mjs';
import { filterCatalog } from '../lib/catalog.mjs';
import { categoryTree } from '../lib/categories.mjs';
import { colorPhoto, colorPhotos, colorSizes, missingPhoto } from '../lib/photos.mjs';
import { products } from '../lib/products.ts';

test('katalogda 400 ürün, her alt başlıkta 20 ürün, her üründe 3 renk var', () => {
  assert.equal(new Set(products.map((p) => p.id)).size, 400);
  assert.equal(products.length, 400);
  const children = Object.values(categoryTree).flat();
  assert.equal(children.length, 20);
  for (const name of children)
    assert.equal(products.filter((p) => p.category === name).length, 20, name);
  for (const p of products) assert.equal(new Set(p.colors.map((c) => c.name)).size, 3, p.id);
  assert.equal(
    products.reduce((sum, p) => sum + p.colors.length * p.sizes.length, 0),
    5958,
  );
  assert.deepEqual(categoryTree['Dış Giyim'].includes('Deri Ceket'), true);
});

test('1200 fotoğrafın her biri tek bir ürünün tek bir rengine ait', () => {
  const urls = new Set(),
    contents = new Set();
  for (const p of products)
    for (const color of p.colors) {
      assert.equal(color.gallery.length, 1);
      const [url] = color.gallery;
      assert.ok(url.startsWith(`/images/catalog/${p.id}/`), url);
      urls.add(url);
      contents.add(
        createHash('sha256')
          .update(readFileSync(`public${url}`))
          .digest('hex'),
      );
    }
  assert.equal(urls.size, 1200);
  assert.equal(contents.size, 1200);
  assert.ok(products.every((p) => p.image === p.colors[0].gallery[0]));
});

test('renk başka bir rengin fotoğrafını göstermez', () => {
  const product = {
    id: 'x',
    image: '/a.webp',
    sizes: ['S', 'M'],
    colors: [
      { name: 'Siyah', hex: '#000000', gallery: ['/a.webp', '/a2.webp'] },
      { name: 'Ekru', hex: '#ffffff', sizes: ['M'] },
    ],
  };
  assert.deepEqual(colorPhotos(product, 'Siyah'), ['/a.webp', '/a2.webp']);
  assert.equal(colorPhoto(product, 'Ekru'), missingPhoto);
  assert.equal(colorPhoto(product), '/a.webp');
  assert.deepEqual(colorSizes(product, 'Ekru'), ['M']);
  assert.deepEqual(colorSizes(product, 'Siyah'), ['S', 'M']);
  assert.equal(filterCatalog([{ ...product, name: 'X' }], { color: 'Ekru', size: 'S' }).length, 0);
});

test('aynı ürünün farklı rengi ve bedeni sepette ayrı satırdır', () => {
  const p = products[0];
  const [a, b] = p.colors;
  const [s, m] = p.sizes;
  const rows = [
    [a.name, s],
    [b.name, s],
    [a.name, m],
  ].map(([color, size]) => ({ id: p.id, size, color, quantity: 1 }));
  assert.deepEqual(validateCart(rows, products), rows);
  assert.equal(validateCart([...rows, rows[0]], products).length, 3);
});
