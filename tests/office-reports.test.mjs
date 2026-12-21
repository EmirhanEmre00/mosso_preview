import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openStore, ledgerMatches } from './support/office.mjs';
import { seedDemo } from '../office/seed.mjs';
import { lists } from '../office/exports.mjs';
import { readTable } from '../office/sheets.mjs';
import { today } from '../office/kit.mjs';

let store;
before(async () => {
  store = await openStore({ mode: 'demo', seed: (db) => seedDemo(db, { days: 200, scale: 0.5 }) });
});
after(() => store.close());

test('every screen can read the sample store', async () => {
  const { call, q } = store;
  const first = async (sql) => Object.values((await q(sql))[0])[0];
  const order = await first('select id from orders where refunded_total > 0 limit 1');
  const calls = {
    'me.get': {},
    'me.sessions': {},
    'staff.list': {},
    'staff.audit': { search: 'a', from: today(-5), to: today() },
    'system.status': {},
    'system.alerts': {},
    'system.search': { search: 'MS-1' },
    'dashboard.get': { range: 'month' },
    'analytics.behavior': {},
    'analytics.people': {},
    'analytics.insights': {},
    'orders.list': {
      search: 'a',
      status: 'delivered',
      from: today(-90),
      to: today(),
      min: '100',
      printed: 'yes',
      sort: 'total',
      desc: false,
    },
    'orders.get': { id: order },
    'returns.list': {},
    'returns.insights': {},
    'shipping.list': { view: 'late', search: 'x' },
    'shipping.carriers': {},
    'shipping.print': { ids: [order] },
    'stock.table': {},
    'stock.moves': {},
    'stock.counts': {},
    'purchasing.list': {},
    'purchasing.get': { id: await first('select id from purchase_orders limit 1') },
    'purchasing.suppliers': {},
    'purchasing.supplier': { id: 1 },
    'products.list': { search: 'a' },
    'products.options': {},
    'products.get': { id: 'bordo-elbise' },
    'customers.list': { search: 'a' },
    'customers.overview': {},
    'customers.get': { id: await first('select customer_id from orders limit 1') },
    'campaigns.list': {},
    'campaigns.get': { id: 1 },
    'campaigns.preview': {
      kind: 'percent',
      value: 10,
      code: 'DENEME',
      name: 'Deneme',
      audience: { segment: 'vip' },
      starts_at: today(),
      ends_at: today(5),
    },
    'messages.list': { search: 'a' },
    'messages.templates': {},
    'finance.summary': {},
    'finance.products': {},
    'finance.expenses': {},
    'finance.payments': {},
    'finance.invoices': {},
    'compliance.overview': {},
    'compliance.consents': {},
  };
  const errors = [];
  for (const [action, body] of Object.entries(calls))
    await call(action, body).catch((error) =>
      errors.push(`${action}: ${error.message} ${error.position || ''}`),
    );
  assert.deepEqual(errors, []);
});

test('exports open as files and carry the same rows', async () => {
  for (const list of Object.keys(lists))
    for (const format of ['csv', 'xlsx']) {
      const file = await store.call('export.make', { list, format, from: today(-60), to: today() });
      const rows = readTable({ name: file.file, data: file.data });
      assert.ok(rows[0].length > 4, list);
    }
});

test('the sample ledger matches the shelves', async () => {
  assert.ok(await ledgerMatches(store.q));
});
