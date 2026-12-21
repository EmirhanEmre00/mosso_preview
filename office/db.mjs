import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const folder = new URL('./migrations/', import.meta.url);
const plain = (value) => value;
const parsers = { 20: Number, 1082: plain, 1700: Number };

/* Both drivers expose the same two calls: query for single statements and tx for units of work.
   Inside tx always use the query function it hands over. */
async function openServer(url, schema) {
  const { default: pg } = await import('pg');
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL || 8),
    ssl: local ? false : { rejectUnauthorized: process.env.DATABASE_CA ? true : false, ca: ca() },
    types: {
      getTypeParser: (oid, format) => parsers[oid] || pg.types.getTypeParser(oid, format),
    },
  });
  pool.on('connect', (client) => {
    client.query(`set search_path = ${schema}; set timezone = 'Europe/Istanbul'`).catch(() => {});
  });
  pool.on('error', () => {});
  return {
    kind: 'server',
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    /* Several statements on one connection, so a failed script can be rolled back where it ran. */
    async exec(sql) {
      const client = await pool.connect();
      try {
        return await client.query(sql);
      } catch (error) {
        await client.query('rollback').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await work(async (sql, params) => (await client.query(sql, params)).rows);
        await client.query('commit');
        return out;
      } catch (error) {
        await client.query('rollback').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function ca() {
  return process.env.DATABASE_CA ? readFileSync(process.env.DATABASE_CA, 'utf8') : undefined;
}

async function openLocal(folderName, schema) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (folderName) mkdirSync(folderName, { recursive: true });
  const lite = await PGlite.create(folderName || 'memory://', { parsers });
  await lite.exec(`create schema if not exists ${schema}; set search_path = ${schema};
    set timezone = 'Europe/Istanbul'`);
  return {
    kind: 'local',
    query: async (sql, params) => (await lite.query(sql, params)).rows,
    exec: (sql) => lite.exec(sql),
    tx: (work) =>
      lite.transaction((t) => work(async (sql, params) => (await t.query(sql, params)).rows)),
    close: () => lite.close(),
  };
}

export const schemas = { live: 'mosso_live', demo: 'mosso_demo', test: 'mosso_test' };

export async function openDatabase({ mode = 'demo', url = '', folder: path = '' } = {}) {
  const schema = schemas[mode];
  if (!schema) throw new Error('Veri modu live, demo veya test olmalı.');
  const db = url ? await openServer(url, schema) : await openLocal(path, schema);
  db.schema = schema;
  db.mode = mode;
  await migrate(db);
  return db;
}

export async function migrate(db) {
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  await db.tx(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('mosso-migrate'))");
    await q(`create schema if not exists ${db.schema}`);
    await q(`create table if not exists ${db.schema}.schema_migrations (
      name text primary key, checksum text not null, at timestamptz not null default now())`);
    await q(`alter table ${db.schema}.schema_migrations enable row level security`);
  });
  const done = new Map(
    (await db.query('select name, checksum from schema_migrations')).map((r) => [r.name, r]),
  );
  for (const name of files) {
    const sql = readFileSync(new URL(name, folder), 'utf8').replace(/\r\n/g, '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    if (done.has(name)) {
      if (done.get(name).checksum !== checksum)
        throw new Error(`${name} uygulandıktan sonra değiştirilmiş. Yeni bir migration ekleyin.`);
      continue;
    }
    // A failed file leaves nothing behind: the statements and the bookkeeping share one transaction.
    await db
      .exec(
        `begin; set local search_path = ${db.schema};\n${sql}\n
      insert into ${db.schema}.schema_migrations (name, checksum) values ('${name}', '${checksum}');
      commit;`,
      )
      .catch(async (error) => {
        await db.exec('rollback').catch(() => {});
        throw new Error(`${name}: ${error.message}`);
      });
  }
}
