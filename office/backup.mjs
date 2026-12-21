import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { check } from './kit.mjs';

const skipped = ['schema_migrations', 'staff_sessions', 'customer_sessions', 'idempotency'];

/* Tables ordered so that every row finds the rows it points to. */
async function tables(q) {
  const names = (
    await q(
      `select tablename as name from pg_tables where schemaname = current_schema() order by 1`,
    )
  )
    .map((row) => row.name)
    .filter((name) => !skipped.includes(name));
  const links = await q(
    `select distinct c.relname as child, p.relname as parent from pg_constraint k join pg_class c on c.oid = k.conrelid
     join pg_class p on p.oid = k.confrelid join pg_namespace n on n.oid = c.relnamespace
     where k.contype = 'f' and n.nspname = current_schema() and c.oid <> p.oid`,
  );
  const sorted = [];
  while (sorted.length < names.length) {
    const next = names.filter(
      (name) =>
        !sorted.includes(name) &&
        links.every(
          (link) =>
            link.child !== name || skipped.includes(link.parent) || sorted.includes(link.parent),
        ),
    );
    if (!next.length) throw new Error('Tabloların sırası bulunamadı.');
    sorted.push(...next);
  }
  return sorted;
}

/* Backups hold personal data. They are encrypted with the same secret as the 2FA keys. */
export async function writeBackup(db, { backupFolder, seal, keep = 14 }) {
  if (!backupFolder) return { note: 'Yedek klasörü ayarlı değil' };
  mkdirSync(backupFolder, { recursive: true });
  const body = await db.tx(async (q) => {
    await q('set transaction isolation level repeatable read');
    const out = { schema: db.schema, at: new Date().toISOString(), tables: {}, sequences: {} };
    for (const name of await tables(q))
      out.tables[name] = (await q(`select to_jsonb(t) as row from ${name} t`)).map((r) => r.row);
    const order = await q('select last_value, is_called from order_numbers');
    out.sequences.order_numbers = order[0];
    return out;
  });
  const file = `${db.schema}-${body.at.replace(/[:.]/g, '-')}.yedek`;
  const sealed = seal.seal(gzipSync(JSON.stringify(body)).toString('base64'));
  writeFileSync(join(backupFolder, file), sealed, { mode: 0o600 });
  const old = listBackups(backupFolder, db.schema).slice(keep);
  for (const item of old) rmSync(join(backupFolder, item.file));
  const rows = Object.values(body.tables).reduce((n, list) => n + list.length, 0);
  return { file, note: `${rows} kayıt yedeklendi` };
}

export function listBackups(folder, schema) {
  try {
    return readdirSync(folder)
      .filter((file) => file.startsWith(schema + '-') && file.endsWith('.yedek'))
      .sort()
      .reverse()
      .map((file) => ({
        file,
        size: statSync(join(folder, file)).size,
        at: statSync(join(folder, file)).mtime,
      }));
  } catch {
    return [];
  }
}

/* Restores only into empty tables, so a restore can never overwrite newer records. */
export async function restoreBackup(db, path, seal) {
  const body = JSON.parse(gunzipSync(Buffer.from(seal.open(readFileSync(path, 'utf8')), 'base64')));
  return db.tx(async (q) => {
    const names = await tables(q);
    for (const name of names)
      check(
        !(await q(`select 1 from ${name} limit 1`)).length,
        `${name} tablosu boş değil. Yedek yalnızca boş veritabanına yüklenir.`,
      );
    let count = 0;
    for (const name of names) {
      const rows = body.tables[name] || [];
      const step = name === 'categories' ? Math.max(rows.length, 1) : 2000;
      for (let i = 0; i < rows.length; i += step)
        await q(
          `insert into ${name} overriding system value select * from jsonb_populate_recordset(null::${name}, $1::jsonb)`,
          [JSON.stringify(rows.slice(i, i + step))],
        );
      count += rows.length;
    }
    const ids = await q(
      `select table_name as t, column_name as c from information_schema.columns where table_schema = current_schema() and is_identity = 'YES'`,
    );
    for (const { t, c } of ids)
      await q(
        `select setval(pg_get_serial_sequence($1, $2), greatest((select coalesce(max(${c}), 0) from ${t}), 1), (select count(*) > 0 from ${t}))`,
        [`${db.schema}.${t}`, c],
      );
    const order = body.sequences.order_numbers;
    await q(`select setval('order_numbers', $1::bigint, $2)`, [order.last_value, order.is_called]);
    return { count, from: body.schema, at: body.at };
  });
}
