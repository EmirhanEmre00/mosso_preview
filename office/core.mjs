import { check, json, one, text, UserError } from './kit.mjs';
import { allowed, hash } from './security.mjs';
import { findSession, login, logout, actions as staff } from './staff.mjs';
import { findCustomer, shopActions } from './shop.mjs';
import { actions as orders } from './orders.mjs';
import { actions as returns } from './returns.mjs';
import { actions as shipping } from './shipping.mjs';
import { actions as inventory } from './inventory.mjs';
import { actions as purchasing } from './purchasing.mjs';
import { actions as catalog } from './catalog.mjs';
import { actions as customers } from './customers.mjs';
import { actions as campaigns } from './campaigns.mjs';
import { actions as messages } from './messages.mjs';
import { actions as analytics } from './analytics.mjs';
import { actions as finance } from './finance.mjs';
import { actions as compliance } from './compliance.mjs';
import { actions as exporting } from './exports.mjs';
import { actions as system } from './system.mjs';

export const staffActions = {
  ...staff,
  ...orders,
  ...returns,
  ...shipping,
  ...inventory,
  ...purchasing,
  ...catalog,
  ...customers,
  ...campaigns,
  ...messages,
  ...analytics,
  ...finance,
  ...compliance,
  ...exporting,
  ...system,
};

/* Database rule names turned into something a person can act on. */
const known = {
  stock_not_oversold: ['Yeterli stok yok.', 409],
  line_quantities: ['Adetler değişti, sayfayı yenile.', 409],
  order_amounts: ['Sipariş tutarı uyuşmuyor, sayfayı yenile.', 409],
  purchase_not_over_received: ['Gelen adet sipariş adedini aşıyor.', 409],
  payments_reference: ['Bu işlem numarası daha önce kaydedilmiş.', 409],
};
export function explain(error) {
  if (error instanceof UserError) return { message: error.message, status: error.status };
  if (known[error.constraint])
    return { message: known[error.constraint][0], status: known[error.constraint][1] };
  if (['40001', '40P01'].includes(error.code))
    return { message: 'Aynı anda başka bir işlem yapıldı. Tekrar dene.', status: 409 };
  if (error.code === '23505') return { message: 'Bu kayıt zaten var.', status: 409 };
  if (error.code === '23503')
    return { message: 'Bağlı bir kayıt bulunamadı veya kullanımda.', status: 409 };
  if (['22P02', '22007', '22008', '22003', '23514'].includes(error.code))
    return { message: 'Gönderilen bilgi geçerli değil.', status: 400 };
  return {
    message: 'Beklenmeyen bir sorun oluştu. İşlem kaydedilmedi.',
    status: 500,
    unexpected: true,
  };
}

/* Runs the work once per key. A repeated request gets the first answer instead of a second effect. */
async function once(q, scope, key, work) {
  const fresh = await one(
    q,
    'insert into idempotency (scope, key) values ($1, $2) on conflict do nothing returning key',
    [scope, key],
  );
  if (!fresh) {
    const before = await one(q, 'select response from idempotency where scope = $1 and key = $2', [
      scope,
      key,
    ]);
    check(before?.response, 'Bu işlem hâlâ sürüyor.', 409);
    return before.response;
  }
  const out = await work();
  await q('update idempotency set response = $3::jsonb where scope = $1 and key = $2', [
    scope,
    key,
    json(out ?? {}),
  ]);
  return out;
}

export function createOffice(db, options) {
  const { seal, mode = db.mode } = options;

  async function staffCall(body, client, session) {
    const person = await findSession(db, session);
    check(person, 'Oturumun kapandı, yeniden giriş yap.', 401);
    const name = text(body.action, 60);
    check(Object.hasOwn(staffActions, name), 'Bilinmeyen işlem.', 404);
    const action = staffActions[name];
    check(
      !action.need || allowed(person.permissions, action.need),
      'Bu işlem için yetkin yok.',
      403,
    );
    const context = (q) => ({
      ...options,
      db,
      q,
      body,
      staff: person,
      session,
      mode,
      seal,
      audit: (what, entity, id, detail = {}, own = q) =>
        own(
          `insert into audit_log (staff_id, staff_name, action, entity, entity_id, detail, ip) values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [
            person.id,
            person.name,
            what,
            entity,
            id === undefined ? null : String(id),
            json(detail ?? {}),
            client.ip,
          ],
        ),
      async each(items, work, label = (item) => String(item)) {
        const done = [],
          failed = [];
        for (const item of items) {
          try {
            await db.tx((own) => work(own, item));
            done.push(label(item));
          } catch (error) {
            const { message, unexpected } = explain(error);
            if (unexpected) options.log?.(name, error);
            failed.push({ id: label(item), message });
          }
        }
        check(done.length || items.length !== 1, failed[0]?.message, 409);
        return { done, failed };
      },
    });
    if (!action.writes) return action.run(context(db.query));
    const key = text(body.key, 80);
    const scope = `staff:${person.id}:${name}`;
    if (action.batch) {
      const run = () => action.run(context(db.query));
      if (!key) return run();
      return once(db.query, scope, key, run).catch(async (error) => {
        await db.query(
          'delete from idempotency where scope = $1 and key = $2 and response is null',
          [scope, key],
        );
        throw error;
      });
    }
    return db.tx((q) => {
      const run = () => action.run(context(q));
      return key && action.replay !== false ? once(q, scope, key, run) : run();
    });
  }

  async function shopCall(body, client, session) {
    const name = text(body.action, 40);
    check(Object.hasOwn(shopActions, name), 'Bilinmeyen işlem.', 404);
    const visitor = text(body.visitor, 60);
    check(/^[0-9a-f-]{36}$/.test(visitor), 'Geçersiz istek.');
    const action = shopActions[name];
    /* Independent reads go out together: each round trip to a remote database costs ~70 ms. */
    const [customer, published] = await Promise.all([
      findCustomer(db, session),
      db.query(`select kind, version from legal_texts where status = 'published'`),
    ]);
    const texts = Object.fromEntries(published.map((row) => [row.kind, row.version]));
    const context = (q) => ({
      db,
      q,
      body,
      customer,
      session,
      mode,
      texts,
      device: client.device,
      visitor: hash('v:' + visitor).slice(0, 32),
    });
    return action.writes ? db.tx((q) => action.run(context(q))) : action.run(context(db.query));
  }

  return {
    staffCall,
    shopCall,
    login: (body, client) => login(db, body, client, seal),
    logout: (session) => logout(db, session),
  };
}
