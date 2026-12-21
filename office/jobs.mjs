import { one } from './kit.mjs';
import { deliverDue } from './messages.mjs';
import { runCampaigns } from './campaigns.mjs';
import { runRetention } from './compliance.mjs';
import { cancelLines, lockOrder } from './orders.mjs';
import { applyShipmentUpdate } from './shipping.mjs';
import { writeBackup } from './backup.mjs';

/* Totals per product and day. The last days are rebuilt, so late events are counted too. */
export async function rollup(db, days = 3) {
  await db.query(
    `insert into daily_product_stats (day, product_id, views, viewers, seconds, favorites, unfavorites, carts, uncarts)
     select (at at time zone 'Europe/Istanbul')::date, product_id, count(*) filter (where type = 'view'),
       count(distinct visitor_id) filter (where type = 'view'), coalesce(sum(seconds) filter (where type = 'dwell'), 0),
       count(*) filter (where type = 'favorite'), count(*) filter (where type = 'unfavorite'),
       count(*) filter (where type = 'cart'), count(*) filter (where type = 'uncart')
     from events where product_id is not null
       and at >= ((now() at time zone 'Europe/Istanbul')::date - $1::int)::timestamp at time zone 'Europe/Istanbul'
     group by 1, 2
     on conflict (day, product_id) do update set views = excluded.views, viewers = excluded.viewers, seconds = excluded.seconds,
       favorites = excluded.favorites, unfavorites = excluded.unfavorites, carts = excluded.carts, uncarts = excluded.uncarts`,
    [days],
  );
  return { note: `Son ${days} gün hesaplandı` };
}

async function expireUnpaid(db) {
  const rule =
    (await one(db.query, `select value from settings where key = 'orders'`))?.value || {};
  if (!(rule.unpaid_hours > 0)) return { note: 'Kapalı' };
  const rows = await db.query(
    `select id from orders where status = 'pending_payment' and placed_at < now() - $1::int * interval '1 hour' limit 200`,
    [rule.unpaid_hours],
  );
  let done = 0;
  for (const { id } of rows)
    await db.tx(async (q) => {
      const order = await lockOrder(q, id);
      if (order.status !== 'pending_payment') return;
      await cancelLines(q, order, null, {
        reason: `${rule.unpaid_hours} saat içinde ödeme gelmedi`,
      });
      done++;
    });
  return { note: `${done} sipariş iptal edildi, stok geri açıldı` };
}

async function trackCargo(db, track) {
  if (!track) return { note: 'Kargo servisi bağlı değil' };
  const rows = await db.query(
    `select * from shipments where status not in ('delivered', 'returned') and (checked_at is null or checked_at < now() - interval '25 minutes') order by checked_at nulls first limit 50`,
  );
  let changed = 0,
    failed = 0;
  for (const row of rows) {
    try {
      const { events = [] } = await track(row);
      const last = events.at(-1);
      if (
        last &&
        (await db.tx((q) => applyShipmentUpdate(q, row.id, { ...last, source: 'carrier' })))
      )
        changed++;
    } catch {
      failed++;
    }
    await db.query('update shipments set checked_at = now() where id = $1', [row.id]);
  }
  return { note: `${changed} gönderi değişti, ${failed} sorgu başarısız` };
}

/* name: [label, minutes between runs, work] */
export const jobs = {
  messages: [
    'Mesaj gönderimi',
    1,
    async (db, o) => {
      // A crash in the middle leaves the outcome unknown, so a person decides about sending again.
      await db.query(
        `update messages set status = 'failed', last_error = 'Gönderim yarıda kaldı, sonucu belirsiz' where status = 'sending' and scheduled_at < now() - interval '15 minutes'`,
      );
      return deliverDue(db, o.services);
    },
  ],
  campaigns: ['Kampanya otomasyonu', 10, (db) => runCampaigns(db)],
  stats: ['Ürün ilgisi özeti', 15, (db) => rollup(db)],
  unpaid: ['Ödenmeyen siparişler', 30, (db) => expireUnpaid(db)],
  cargo: ['Kargo takibi', 30, (db, o) => trackCargo(db, o.services?.track)],
  retention: ['Saklama süresi temizliği', 1440, (db) => runRetention(db)],
  backup: ['Yedekleme', 1440, (db, o) => writeBackup(db, o)],
};

/* Several servers may run the same schedule. The update below lets only one of them take a job. */
export async function runJob(db, name, options, force = false) {
  const [, minutes, work] = jobs[name];
  await db.query('insert into jobs (name) values ($1) on conflict do nothing', [name]);
  const mine = await one(
    db.query,
    `update jobs set last_run_at = now() where name = $1 and ($2 or last_run_at is null or last_run_at < now() - $3::int * interval '1 minute') returning name`,
    [name, force, minutes],
  );
  if (!mine) return null;
  try {
    const { note = 'Tamam' } = await work(db, options);
    await db.query('update jobs set last_ok = true, last_note = $2 where name = $1', [name, note]);
    return { ok: true, note };
  } catch (error) {
    options.log?.(`job ${name}`, error);
    await db.query('update jobs set last_ok = false, last_note = $2 where name = $1', [
      name,
      String(error.message).slice(0, 300),
    ]);
    return { ok: false, note: error.message };
  }
}
export function startJobs(db, options) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    for (const name of Object.keys(jobs))
      await runJob(db, name, options).catch((error) => options.log?.(name, error));
    busy = false;
  };
  const timer = setInterval(tick, 60_000);
  const first = setTimeout(tick, 5_000);
  return () => (clearInterval(timer), clearTimeout(first));
}
