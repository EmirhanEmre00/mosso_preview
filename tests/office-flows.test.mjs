import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { openStore, stockAll, shopper, ledgerMatches, password } from './support/office.mjs';
import { restoreBackup, writeBackup } from '../office/backup.mjs';
import { openDatabase } from '../office/db.mjs';
import { deliverDue } from '../office/messages.mjs';
import { jobs } from '../office/jobs.mjs';
import { sealer, totp } from '../office/security.mjs';
import { makeFile } from '../office/sheets.mjs';
import { today } from '../office/kit.mjs';

let store,
  q,
  call,
  as,
  variants,
  n = 0;
const dress = { id: 'bordo-elbise', color: 'Bordo', size: 'M', quantity: 1 };
const crop = { id: 'basic-crop', color: 'Ekru', size: 'S', quantity: 2 };
const one = async (sql, params) => (await q(sql, params))[0];
const stockOf = (row) =>
  one(
    `select s.on_hand, s.reserved, s.damaged, v.id from stock s join variants v on v.id = s.variant_id where s.warehouse_id = 'merkez' and v.product_id = $1 and v.color = $2 and v.size = $3`,
    [row.id, row.color, row.size],
  );
const buyer = () => shopper(store, ++n);
async function deliver(id) {
  await call('orders.move', { ids: [id], to: 'ready_to_ship' });
  await call('orders.ship', { carrier: 'test-kargo', items: [{ id, tracking: 'T' + id }] });
  await call('orders.move', { ids: [id], to: 'delivered' });
}

before(async () => {
  store = await openStore();
  ({ q, call, as } = store);
  await stockAll(q, 20);
  await q(
    `insert into carriers (id, name, tracking_url, base_price, price_per_desi, return_price) values ('test-kargo', 'Test Kargo', 'https://example.com/{takip}', 7000, 900, 6000)`,
  );
  variants = await q('select * from variants order by id');
});
after(() => store.close());
beforeEach(async () => assert.ok(await ledgerMatches(q), 'stok ile hareketler aynı olmalı'));

test('a store order reserves stock, is priced on the server and ships once', async () => {
  const ada = await buyer();
  const start = await stockOf(dress);
  const order = await ada.order([dress, crop], { total: 1997 });
  assert.equal(order.status, 'received');
  assert.equal((await stockOf(dress)).reserved, start.reserved + 1);
  const row = await one('select * from orders where id = $1', [order.id]);
  assert.equal(row.total, 199700);
  await deliver(order.id);
  const now = await stockOf(dress);
  assert.deepEqual([now.on_hand, now.reserved], [start.on_hand - 1, start.reserved]);
  await assert.rejects(
    call('orders.ship', { carrier: 'test-kargo', items: [{ id: order.id, tracking: 'baska' }] }),
    /hazır değil/,
  );
  const { order: seen, history } = await call('orders.get', { id: order.id });
  assert.equal(seen.status, 'delivered');
  assert.ok(history.length >= 5);
});

test('the same checkout sent twice makes one order, and changed prices are refused', async () => {
  const ada = await buyer();
  const key = crypto.randomUUID();
  const [a, b] = await Promise.all([ada.order([dress], { key }), ada.order([dress], { key })]);
  assert.equal(a.id, b.id);
  await assert.rejects(ada.order([dress], { total: 1 }), /Fiyat veya indirim değişti/);
  await assert.rejects(store.shop('checkout', { rows: [dress], key: 'x' }), /giriş yap/);
});

test('stock can not be sold twice', async () => {
  const last = variants.find(
    (v) => v.product_id === 'lila-tunik' && v.size === 'XL' && v.color === 'Lila',
  );
  await call('stock.adjust', {
    kind: 'count',
    warehouse: 'merkez',
    note: 'Sayım',
    items: [{ variant: last.id, qty: 1 }],
  });
  const row = { id: 'lila-tunik', color: 'Lila', size: 'XL', quantity: 1 };
  const buyers = [await buyer(), await buyer(), await buyer()];
  const results = await Promise.allSettled(buyers.map((b) => b.order([row])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const { limits } = await buyers[0].shop('mine');
  assert.equal(
    limits.find((l) => l.id === 'lila-tunik' && l.size === 'XL' && l.color === 'Lila').free,
    0,
  );
});

test('twenty buyers at once can not oversell five pieces', async () => {
  const v = variants.find((x) => x.product_id === 'lila-tunik' && x.size === 'M');
  await call('stock.adjust', {
    kind: 'count',
    warehouse: 'merkez',
    note: 'Sayım',
    items: [{ variant: v.id, qty: 5 }],
  });
  const row = { id: v.product_id, color: v.color, size: v.size, quantity: 1 };
  const buyers = await Promise.all(Array.from({ length: 20 }, buyer));
  const results = await Promise.allSettled(buyers.map((b) => b.order([row])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  const left = await one(
    'select on_hand, reserved from stock where variant_id = $1 and warehouse_id = $2',
    [v.id, 'merkez'],
  );
  assert.deepEqual([left.on_hand, left.reserved], [5, 5]);
});

test('cancelling gives the stock back and opens exactly one refund', async () => {
  const ada = await buyer();
  const start = await stockOf(crop);
  const order = await ada.order([dress, crop]);
  const part = await ada.shop('cancel', { id: order.id, items: [{ ...crop, quantity: 1 }] });
  assert.equal(part.cancelledRows[0].quantity, 1);
  assert.equal(part.status, 'received');
  const done = await ada.shop('cancel', { id: order.id, items: [dress, { ...crop, quantity: 1 }] });
  assert.equal(done.status, 'cancelled');
  assert.equal((await stockOf(crop)).reserved, start.reserved);
  const money = await one(
    `select sum(amount)::bigint as n, count(*)::int as c from payments where order_id = $1 and kind = 'refund'`,
    [order.id],
  );
  assert.deepEqual([money.n, money.c], [199700, 2]);
  const other = await buyer();
  await assert.rejects(other.shop('cancel', { id: order.id, items: [dress] }), /bulunamadı/);
});

test('a return is inspected, restocked or set aside, then refunded', async () => {
  const ada = await buyer();
  const order = await ada.order([crop], { coupon: '' });
  await deliver(order.id);
  const start = await stockOf(crop);
  const asked = await ada.shop('return', {
    id: order.id,
    selection: { category: 'size', description: 'Dar geldi', items: [crop] },
  });
  const id = asked.returnRequests[0].id;
  assert.equal(asked.returnRequests[0].status, 'requested');
  await assert.rejects(
    ada.shop('return', {
      id: order.id,
      selection: { category: 'size', description: '', items: [crop] },
    }),
    /yenile/,
  );
  await assert.rejects(call('returns.approve', { id }), /incele/);
  await call('returns.receive', { id });
  const { rows } = await call('returns.list', { search: order.id });
  const line = rows[0].lines[0];
  await assert.rejects(
    call('returns.approve', { id, lines: [{ id: line.id, restocked: 2, damaged: 1 }] }),
    /eşit olmalı/,
  );
  await call('returns.approve', { id, lines: [{ id: line.id, restocked: 1, damaged: 1 }] });
  const now = await stockOf(crop);
  assert.deepEqual([now.on_hand - start.on_hand, now.damaged - start.damaged], [1, 1]);
  const refund = await one(`select id, amount, status from payments where return_id = $1`, [id]);
  assert.deepEqual([refund.amount, refund.status], [69800, 'pending']);
  await call('orders.refundDone', { payment: refund.id, reference: 'BANKA-1' });
  assert.equal((await one('select status from returns where id = $1', [id])).status, 'completed');
  await assert.rejects(
    call('orders.refundDone', { payment: refund.id, reference: 'BANKA-2' }),
    /sonuçlandı/,
  );
});

test('an exchange sends the new size without taking money again', async () => {
  const ada = await buyer();
  const order = await ada.order([dress]);
  await deliver(order.id);
  const target = variants.find(
    (v) => v.product_id === dress.id && v.color === dress.color && v.size === 'L',
  );
  const { lines } = await call('orders.get', { id: order.id });
  const { id } = await call('returns.open', {
    order: order.id,
    kind: 'exchange',
    reason: 'Beden uygun değil',
    exchange: target.id,
    lines: [{ line: lines[0].id, qty: 1 }],
  });
  await call('returns.receive', { id });
  const done = await call('returns.approve', { id });
  const next = await one('select * from orders where id = $1', [done.exchange]);
  assert.deepEqual([next.status, next.total], ['to_prepare', 129900]);
});

test('coupons are checked on the server', async () => {
  const make = (body) =>
    call('campaigns.save', { starts_at: today(-1), ends_at: today(30), per_customer: 1, ...body });
  const c = await make({ code: 'YUZDE20', name: 'Yüzde', kind: 'percent', value: 20 });
  const ada = await buyer();
  await assert.rejects(ada.shop('quote', { rows: [dress], coupon: 'YUZDE20' }), /kullanılamıyor/);
  await call('campaigns.status', { id: c.id, to: 'active' });
  assert.equal((await ada.shop('quote', { rows: [dress], coupon: 'yuzde20' })).total, 1039.2);
  const order = await ada.order([dress], { coupon: 'YUZDE20', total: 1039.2 });
  assert.equal(order.discount, 259.8);
  await assert.rejects(ada.order([dress], { coupon: 'YUZDE20' }), /daha önce kullandın/);
  const three = await make({
    code: 'UCAL',
    name: '3 al 2 öde',
    kind: 'buy_x_pay_y',
    rules: { buy: 3, pay: 2, categories: ['Crop'] },
  });
  await call('campaigns.status', { id: three.id, to: 'active' });
  assert.equal(
    (await ada.shop('quote', { rows: [{ ...crop, quantity: 3 }], coupon: 'UCAL' })).discount,
    349,
  );
  await assert.rejects(ada.shop('quote', { rows: [crop], coupon: 'UCAL' }), /en az 3/);
  const vip = await make({
    code: 'SADECE',
    name: 'Şehir',
    kind: 'amount',
    value: 50,
    audience: { city: 'Van' },
  });
  await call('campaigns.status', { id: vip.id, to: 'active' });
  await assert.rejects(ada.shop('quote', { rows: [dress], coupon: 'SADECE' }), /kullanılamıyor/);
});

test('campaign messages wait for consent and for İYS', async () => {
  const yes = await buyer(),
    no = await buyer();
  for (const b of [yes, no]) {
    const order = await b.order([dress]);
    await q(`update orders set placed_at = now() - interval '90 days' where id = $1`, [order.id]);
  }
  await yes.shop('prefs', { analysis: true, emailOpt: true, smsOpt: false });
  const { id } = await call('campaigns.save', {
    code: 'OZLEDIK',
    name: 'Özledik',
    kind: 'percent',
    value: 10,
    trigger: 'inactive',
    channel: 'email',
    message: 'Merhaba {ad}: {kod}',
    starts_at: today(-1),
    ends_at: today(30),
  });
  const out = await call('campaigns.status', { id, to: 'active' });
  assert.deepEqual([out.added, out.queued], [2, 1]);
  let sent = [];
  const send = async (m) => (sent.push(m), { reference: 'r' + sent.length });
  await deliverDue(store.db, { send, iys: null });
  assert.ok(
    sent.every((m) => m.kind !== 'marketing'),
    'İYS bağlı değilken kampanya gitmez',
  );
  await yes.shop('prefs', { analysis: true, emailOpt: false, smsOpt: false });
  sent = [];
  await deliverDue(store.db, { send, iys: async () => true });
  assert.ok(
    sent.every((m) => m.kind !== 'marketing'),
    'geri çekilen izinden sonra gitmez',
  );
  const log = await q(`select granted from consents where purpose = 'email' order by id`);
  assert.deepEqual(
    log.slice(-2).map((r) => r.granted),
    [true, false],
  );
});

test('purchasing receives part by part and averages the cost', async () => {
  const supplier = await call('purchasing.saveSupplier', {
    name: 'Deneme Tekstil',
    lead_days: 10,
    payment_days: 30,
  });
  const v = variants.find((x) => x.product_id === 'bordo-elbise' && x.size === 'S');
  await q('update variants set cost = 10000 where id = $1', [v.id]);
  const { id } = await call('purchasing.save', {
    supplier: supplier.id,
    warehouse: 'merkez',
    due_on: today(10),
    send: true,
    lines: [{ variant: v.id, qty: 20, unit_cost: 200 }],
  });
  const { lines } = await call('purchasing.get', { id });
  await call('purchasing.receive', {
    id,
    document_no: 'IRS1',
    lines: [{ id: lines[0].id, accepted: 10, rejected: 2, reason: 'Leke' }],
  });
  assert.equal(
    (await one('select status from purchase_orders where id = $1', [id])).status,
    'partial',
  );
  const held = await one('select on_hand from stock where variant_id = $1 and warehouse_id = $2', [
    v.id,
    'merkez',
  ]);
  const before = held.on_hand - 10;
  assert.equal(
    (await one('select cost from variants where id = $1', [v.id])).cost,
    Math.round((before * 10000 + 10 * 20000) / (before + 10)),
  );
  await assert.rejects(
    call('purchasing.receive', { id, lines: [{ id: lines[0].id, accepted: 9 }] }),
    /fazla/,
  );
  await call('purchasing.receive', { id, lines: [{ id: lines[0].id, accepted: 8 }] });
  const { head } = await call('purchasing.supplier', { id: supplier.id });
  assert.equal(head.balance, 18 * 20000);
  await call('purchasing.ledger', {
    supplier: supplier.id,
    kind: 'payment',
    amount: '1000',
    reference: 'EFT',
  });
  assert.equal(
    (await call('purchasing.supplier', { id: supplier.id })).head.balance,
    18 * 20000 - 100000,
  );
});

test('counting adds the difference to what is on the shelf now', async () => {
  const { id } = await call('stock.startCount', {
    warehouse: 'merkez',
    title: 'Şal sayımı',
    category: 'Şal & Eşarp',
  });
  const { rows } = await call('stock.count', { id });
  const ada = await buyer();
  const v = variants.find((x) => x.id === rows[0].variant_id);
  const before = await one(
    'select on_hand from stock where variant_id = $1 and warehouse_id = $2',
    [v.id, 'merkez'],
  );
  const order = await ada.order([{ id: v.product_id, color: v.color, size: v.size, quantity: 1 }]);
  await deliver(order.id);
  await call('stock.saveCount', {
    id,
    lines: [{ variant: v.id, counted: rows[0].expected - 2 }],
    apply: true,
  });
  const now = await one('select on_hand from stock where variant_id = $1 and warehouse_id = $2', [
    v.id,
    'merkez',
  ]);
  assert.equal(now.on_hand, before.on_hand - 3);
});

test('roles see and do only what they are allowed to', async () => {
  const ada = await buyer();
  const order = await ada.order([dress]);
  await assert.rejects(as('warehouse', 'finance.summary'), /yetkin yok/);
  await assert.rejects(as('support', 'stock.adjust', {}), /yetkin yok/);
  await assert.rejects(as('marketing', 'staff.list'), /yetkin yok/);
  await assert.rejects(
    as('warehouse', 'export.make', { list: 'customers', format: 'csv' }),
    /yetkin yok/,
  );
  await as('warehouse', 'orders.move', { ids: [order.id], to: 'preparing' });
  const row = await one(
    `select staff_name, action from audit_log where entity_id = $1 order by id desc`,
    [order.id],
  );
  assert.equal(row.staff_name, 'Test warehouse');
  await assert.rejects(q('delete from audit_log'), /değiştirilemez/);
  await assert.rejects(
    store.office.staffCall({ action: 'orders.list' }, store.client, 'yanlis'),
    /giriş yap/,
  );
});

test('two step login accepts a code once', async () => {
  const { id, password: temporary } = await call('staff.save', {
    name: 'Yeni Kişi',
    email: 'yeni@example.com',
    role: 'support',
  });
  const login = (extra) =>
    store.office.login({ email: 'yeni@example.com', password: temporary, ...extra }, store.client);
  const { session } = await login();
  const own = (action, body = {}) =>
    store.office.staffCall({ ...body, action }, store.client, session);
  const { secret } = await own('me.totpStart', { password: temporary });
  await own('me.totpEnable', { code: totp(secret) });
  assert.deepEqual(await login(), { totp: true });
  await assert.rejects(
    login({ code: totp(secret) }),
    /kodu hatalı/,
    'kurulumda kullanılan kod tekrar geçmez',
  );
  const next = totp(secret, Math.floor(Date.now() / 30000) + 1);
  assert.ok((await login({ code: next })).session);
  await call('staff.save', {
    id,
    name: 'Yeni Kişi',
    email: 'yeni@example.com',
    role: 'support',
    active: false,
  });
  await assert.rejects(own('me.get'), /giriş yap/);
});

test('login locks after repeated mistakes', async () => {
  const { password: good } = await call('staff.save', {
    name: 'Kilit',
    email: 'kilit@example.com',
    role: 'support',
  });
  for (let i = 0; i < 8; i++)
    await assert.rejects(
      store.office.login({ email: 'kilit@example.com', password: 'yanlis' }, store.client),
    );
  await assert.rejects(
    store.office.login({ email: 'kilit@example.com', password: good }, store.client),
    /hatalı/,
  );
});

test('behaviour is recorded only with consent and disappears when it is withdrawn', async () => {
  const visitor = '00000000-0000-4000-8000-00000000abcd';
  const guest = (action, body) => store.shop(action, body, '', visitor);
  const count = async () =>
    (
      await one(
        `select count(*)::int as n from events where value = 'kaban' or product_id = 'basic-crop'`,
      )
    ).n;
  const events = [
    { type: 'search', value: 'kaban', results: 2 },
    { type: 'view', product: 'basic-crop' },
    { type: 'search', value: 'ada@example.com' },
  ];
  await guest('events', { events });
  assert.equal(await count(), 0);
  await guest('prefs', { analysis: true });
  await guest('events', { events });
  assert.equal(await count(), 2);
  assert.equal((await q(`select 1 from events where value like '%@%'`)).length, 0);
  await assert.rejects(guest('prefs', { emailOpt: true }), /giriş yap/);
  await guest('prefs', { analysis: false });
  assert.equal(await count(), 0);
});

test('an erased customer keeps only the order record', async () => {
  const ada = await buyer();
  const order = await ada.order([dress]);
  const { customer_id: customer } = await one('select customer_id from orders where id = $1', [
    order.id,
  ]);
  const { id } = await call('compliance.openRequest', {
    kind: 'erase',
    customer,
    applicant: 'Ada',
    received_on: today(),
    detail: 'Sil',
  });
  const request = await one('select * from privacy_requests where id = $1', [id]);
  await assert.rejects(
    call('compliance.closeRequest', { id, status: 'completed', result: 'Silindi' }),
    /açık sipariş/,
  );
  await deliver(order.id);
  assert.equal((new Date(request.due_on) - new Date(request.received_on)) / 86400000, 30);
  await call('compliance.closeRequest', { id, status: 'completed', result: 'Silindi' });
  const row = await one('select * from customers where id = $1', [customer]);
  assert.ok(row.anonymized_at && !row.email && !row.phone && !row.password_hash);
  await assert.rejects(ada.shop('checkout', { rows: [dress] }), /giriş yap/);
});

test('legal texts can not be published without expert approval', async () => {
  const { texts } = await call('compliance.overview');
  const draft = texts.find((t) => t.kind === 'notice');
  await assert.rejects(
    call('compliance.saveText', { ...draft, publish: true, expert_checked: false }),
    /uzman/i,
  );
});

test('a product file is previewed first and then applied as a whole', async () => {
  const head = ['Ürün kodu', 'Ürün adı', 'Kategori', 'Fiyat', 'Durum', 'Renk', 'Beden'];
  const file = (rows) => {
    const f = makeFile('xlsx', 'liste', [head, ...rows]);
    return { name: f.file, data: f.data };
  };
  const good = file([
    ['deneme-bluz', 'Deneme Bluz', 'Bluz', '599,90', 'Satışta', 'Mavi', 'S'],
    ['deneme-bluz', 'Deneme Bluz', 'Bluz', '599,90', 'Satışta', 'Mavi', 'M'],
  ]);
  const view = await call('products.import', { file: good });
  assert.deepEqual([view.created, view.variants, view.error_count], [1, 2, 0]);
  assert.equal(await one(`select 1 from products where id = 'deneme-bluz'`), undefined);
  await call('products.import', { file: good, apply: true });
  assert.equal((await one(`select price from products where id = 'deneme-bluz'`)).price, 59990);
  const bad = file([['x-bluz', 'X', 'Bluz', '-5', 'Satışta', 'Mavi', 'S']]);
  await assert.rejects(call('products.import', { file: bad, apply: true }), /hataları düzelt/);
});

test('bulk prices keep the old price for a sale and give it back', async () => {
  const id = (await one('select id from products where compare_price is null order by id limit 1'))
    .id;
  const read = () => one('select price, compare_price from products where id = $1', [id]);
  const start = await read();
  await call('products.bulk', { ids: [id], kind: 'sale', value: -20 });
  const sale = await read();
  assert.ok(sale.price < start.price && sale.compare_price === start.price);
  await call('products.bulk', { ids: [id], kind: 'sale_end' });
  assert.deepEqual(await read(), start);
});

test('repeating a panel action with the same key changes nothing twice', async () => {
  const v = variants[5];
  const body = {
    key: 'ayni',
    kind: 'manual_in',
    warehouse: 'merkez',
    note: 'Bulundu',
    items: [{ variant: v.id, qty: 5 }],
  };
  const before = (
    await one(`select on_hand from stock where variant_id = $1 and warehouse_id = 'merkez'`, [v.id])
  ).on_hand;
  await call('stock.adjust', body);
  await call('stock.adjust', body);
  assert.equal(
    (
      await one(`select on_hand from stock where variant_id = $1 and warehouse_id = 'merkez'`, [
        v.id,
      ])
    ).on_hand,
    before + 5,
  );
});

test('finance adds up from orders, costs and expenses', async () => {
  await call('finance.saveExpense', {
    on_date: today(),
    category: 'Kira',
    amount: '1200',
    vat: '200',
    vendor: 'Deneme',
  });
  const { current: c } = await call('finance.summary', { from: today(-120), to: today() });
  assert.equal(c.net_sales - c.vat, c.revenue);
  assert.equal(c.revenue - c.total_costs, c.net_profit);
  const direct = await one('select sum(net)::bigint as n from sales_lines');
  assert.equal(c.net_sales, direct.n);
});

test('every background job runs', async () => {
  for (const [name, [, , work]] of Object.entries(jobs))
    if (name !== 'backup')
      assert.ok((await work(store.db, { services: {} })).note !== undefined, name);
});

test('a backup restores into an empty store', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mosso-'));
  const seal = sealer('yedek');
  const { file } = await writeBackup(store.db, { backupFolder: folder, seal });
  const copy = await openDatabase({ mode: 'demo' });
  const done = await restoreBackup(copy, join(folder, file), seal);
  assert.ok(done.count > 1000);
  for (const table of ['orders', 'stock_moves', 'customers', 'audit_log'])
    assert.equal(
      (await copy.query(`select count(*)::int as n from ${table}`))[0].n,
      (await one(`select count(*)::int as n from ${table}`)).n,
      table,
    );
  await assert.rejects(restoreBackup(copy, join(folder, file), seal), /boş değil/);
  await copy.close();
  rmSync(folder, { recursive: true });
});

test('signing up needs a phone and records only the permissions ticked', async () => {
  const base = { name: 'Ece', surname: 'Deniz', password: 'Uzun-ve-guvenli-1' };
  await assert.rejects(
    store.shop('register', { ...base, email: 'telsiz@example.com', phone: '123' }),
    /10 rakam/,
  );
  const visitor = '00000000-0000-4000-8000-999999999999';
  await store.shop(
    'register',
    { ...base, email: 'izinli@example.com', phone: '+90 532 999 88 77', smsOpt: true },
    '',
    visitor,
  );
  const row = await one('select * from customers where email = $1', ['izinli@example.com']);
  assert.deepEqual(
    [row.name, row.phone, row.sms_ok, row.email_ok, row.analysis_ok],
    ['Ece Deniz', '05329998877', true, false, false],
  );
  const given = await q('select purpose, granted, source from consents where customer_id = $1', [
    row.id,
  ]);
  assert.deepEqual(given, [{ purpose: 'sms', granted: true, source: 'Kayıt' }]);
});

test('password rules and wrong customer logins', async () => {
  await assert.rejects(
    store.shop('register', { name: 'X', email: 'kisa@example.com', password: 'kisa' }),
    /12 karakter/,
  );
  const ada = await buyer();
  await assert.rejects(
    store.shop('login', { email: `musteri${n}@example.com`, password: 'yanlis-sifre' }),
    /hatalı/,
  );
  const again = await store.shop(
    'login',
    { email: `musteri${n}@example.com`, password, remember: true },
    '',
    ada.visitor,
  );
  assert.ok(again.session && again.remember);
  await store.shop('logout', {}, again.session);
  assert.equal((await store.shop('mine', {}, again.session)).signed, false);
});
