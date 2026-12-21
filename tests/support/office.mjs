import { openDatabase } from '../../office/db.mjs';
import { ensureBase } from '../../office/base.mjs';
import { createOffice } from '../../office/core.mjs';
import { sealer } from '../../office/security.mjs';
import { createStaff } from '../../office/staff.mjs';

export const password = 'deneme-sifresi-1';
const client = { ip: '127.0.0.1', agent: 'test', device: 'desktop' };

/* An empty store in memory, or on a real server when TEST_DATABASE_URL is set. */
export async function openStore({ seed, options = {}, mode = 'test' } = {}) {
  const url = process.env.TEST_DATABASE_URL || '';
  if (url) {
    const { default: pg } = await import('pg');
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`drop schema if exists mosso_${mode} cascade`);
    await admin.end();
  }
  const db = await openDatabase({ mode, url });
  await ensureBase(db);
  if (seed) await seed(db);
  const office = createOffice(db, { seal: sealer('test'), secure: false, ...options });
  const staff = {};
  for (const role of ['owner', 'warehouse', 'support', 'accounting', 'marketing'])
    staff[role] = (
      await createStaff(db.query, {
        name: `Test ${role}`,
        email: `${role}@example.com`,
        role,
        password,
      })
    ).id;
  const sessions = {};
  async function as(role, action, body = {}) {
    sessions[role] ||= (
      await office.login({ email: `${role}@example.com`, password }, client)
    ).session;
    return office.staffCall({ ...body, action }, client, sessions[role]);
  }
  const call = (action, body) => as('owner', action, body);
  const shop = (
    action,
    body = {},
    session = '',
    visitor = '00000000-0000-4000-8000-000000000001',
  ) => office.shopCall({ visitor, ...body, action }, client, session);
  return {
    db,
    q: db.query,
    office,
    staff,
    sessions,
    as,
    call,
    shop,
    client,
    close: () => db.close(),
  };
}

/* Fills the shelves and gives every product a cost. */
export async function stockAll(q, qty = 10) {
  await q(`update stock set on_hand = $1 where warehouse_id = 'merkez'`, [qty]);
  await q(
    `insert into stock_moves (variant_id, warehouse_id, kind, on_hand_delta, on_hand_after, reserved_after) select variant_id, warehouse_id, 'opening', $1, $1, 0 from stock where warehouse_id = 'merkez'`,
    [qty],
  );
  await q(
    `update variants v set cost = p.price * 4 / 10 from products p where p.id = v.product_id`,
  );
}
export async function shopper(store, n = 1) {
  const visitor = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const { session } = await store.shop(
    'register',
    {
      name: `Ada Örnek${n}`,
      email: `musteri${n}@example.com`,
      phone: `0532${String(n).padStart(7, '0')}`,
      password,
    },
    '',
    visitor,
  );
  return {
    session,
    visitor,
    shop: (action, body) => store.shop(action, body, session, visitor),
    async order(rows, extra = {}) {
      return this.shop('checkout', {
        rows,
        key: crypto.randomUUID(),
        paymentMethod: 'Kredi Kartı',
        delivery: {
          name: 'Ada Örnek',
          phone: '05000000001',
          city: 'Sakarya',
          district: 'Serdivan',
          address: 'Örnek Mahallesi No 1',
        },
        ...extra,
      });
    },
  };
}
export const ledgerMatches = async (q) =>
  (
    await q(`select count(*)::int as n from stock s where s.on_hand <> (select coalesce(sum(on_hand_delta), 0) from stock_moves m where m.variant_id = s.variant_id and m.warehouse_id = s.warehouse_id)
      or s.reserved <> (select coalesce(sum(reserved_delta), 0) from stock_moves m where m.variant_id = s.variant_id and m.warehouse_id = s.warehouse_id)`)
  )[0].n === 0;
