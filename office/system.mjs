import { check, oneOf, kurus, whole, one } from './kit.mjs';
import { integrationList } from './integrations.mjs';
import { jobs, runJob } from './jobs.mjs';
import { listBackups } from './backup.mjs';
import { save } from './compliance.mjs';

export const actions = {
  'system.status': {
    need: 'staff.view',
    async run({ q, db, mode, backupFolder, secure }) {
      const state = new Map((await q('select * from jobs')).map((row) => [row.name, row]));
      const size = await one(
        q,
        `select count(*)::int as tables, (select count(*)::int from orders) as orders, (select count(*)::int from customers) as customers, (select count(*)::int from events) as events from pg_tables where schemaname = current_schema()`,
      );
      const settings = Object.fromEntries(
        (
          await q(
            `select key, value from settings where key in ('shipping', 'orders', 'returns', 'main_warehouse')`,
          )
        ).map((r) => [r.key, r.value]),
      );
      const without = await one(
        q,
        `select count(*)::int as n from staff where role_id = 'owner' and active and not totp_enabled`,
      );
      return {
        mode,
        database: {
          kind: db.kind,
          schema: db.schema,
          verified: db.kind === 'local' || !!process.env.DATABASE_CA,
          ...size,
        },
        jobs: Object.entries(jobs).map(([name, [label, minutes]]) => ({
          name,
          label,
          minutes,
          ...state.get(name),
        })),
        integrations: integrationList(),
        backups: listBackups(backupFolder, db.schema),
        settings,
        secure,
        owners_without_totp: without.n,
      };
    },
  },
  'system.runJob': {
    need: 'staff.edit',
    writes: true,
    batch: true,
    async run(context) {
      const name = oneOf(context.body.name, Object.keys(jobs), 'İş');
      const out = await runJob(context.db, name, context, true);
      await context.audit('Arka plan işi çalıştırıldı', 'job', name, out);
      check(out.ok, out.note, 500);
      return out;
    },
  },
  'system.saveStore': {
    need: 'staff.edit',
    writes: true,
    async run({ q, body, audit }) {
      const value = {
        shipping: {
          fee: kurus(body.fee || 0, 'Kargo ücreti'),
          free_over: kurus(body.free_over || 0, 'Ücretsiz kargo sınırı'),
        },
        orders: {
          unpaid_hours: whole(body.unpaid_hours || 0, 'Ödeme bekleme süresi (saat)', 0, 720),
        },
        returns: { days: whole(body.return_days || 14, 'İade süresi (gün)', 14, 365) },
      };
      const main = await one(q, 'select id from warehouses where id = $1 and sellable and active', [
        String(body.main_warehouse || ''),
      ]);
      check(main, 'Satış yapılan depoyu seç.');
      for (const [key, data] of Object.entries(value)) await save(q, key, data);
      await save(q, 'main_warehouse', { id: main.id });
      await audit('Mağaza ayarları güncellendi', 'settings', 'store', value);
      return {};
    },
  },
};
