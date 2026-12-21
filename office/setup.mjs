import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from './db.mjs';
import { ensureBase } from './base.mjs';
import { builtInRoles, sealer } from './security.mjs';
import { createStaff, randomPassword } from './staff.mjs';
import { check, one } from './kit.mjs';

export const folder = '.mosso-local';
const keep = (name, make) => {
  const path = join(folder, name);
  mkdirSync(folder, { recursive: true });
  if (!existsSync(path)) writeFileSync(path, make(), { mode: 0o600, flag: 'wx' });
  return readFileSync(path, 'utf8').trim();
};

/* Reads .env.local and decides which store this process works on. Real data needs an explicit choice. */
export function readOptions(args = process.argv.slice(2)) {
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');
  const temporary = args.includes('--temporary');
  const mode = args.includes('--live') ? 'live' : process.env.MOSSO_DATA || 'demo';
  check(['demo', 'live'].includes(mode), 'MOSSO_DATA demo veya live olmalı.');
  const local = temporary || args.includes('--local');
  return {
    mode,
    temporary,
    url: local ? '' : process.env.DATABASE_URL || '',
    seal: sealer(
      process.env.MOSSO_SECRET || keep('secret.txt', () => randomBytes(32).toString('hex')),
    ),
    mediaFolder: process.env.MOSSO_MEDIA || join(folder, 'media'),
    backupFolder: temporary ? '' : process.env.MOSSO_BACKUPS || join(folder, 'backups'),
  };
}

export async function openStore(options) {
  const db = await openDatabase({
    mode: options.mode,
    url: options.url,
    folder: options.temporary ? '' : join(folder, 'pg-' + options.mode),
  });
  await ensureBase(db);
  return db;
}

/* One sample account for each role. The passwords are random and stay on this computer. */
export async function demoAccounts(db, fixed = '') {
  const path = join(folder, 'demo-accounts.txt');
  if ((await db.query('select 1 from staff limit 1')).length) return path;
  const lines = ['Örnek veri hesapları. Yalnızca bu bilgisayardaki deneme mağazası içindir.', ''];
  for (const [role, { name }] of Object.entries(builtInRoles)) {
    const password = fixed || randomPassword();
    const email = `${role === 'owner' ? 'yonetici' : role}@example.com`;
    await createStaff(db.query, { name: `Örnek ${name}`, email, role, password });
    lines.push(`${name}: ${email} / ${password}`);
  }
  mkdirSync(folder, { recursive: true });
  if (!fixed) writeFileSync(path, lines.join('\n') + '\n', { mode: 0o600 });
  return path;
}

export const setupKey = () => keep('setup-key.txt', () => randomBytes(18).toString('base64url'));

/* Creates the first manager of a real store. It works once, and only with the key on the server. */
export async function firstManager(db, body) {
  const given = Buffer.from(String(body.setup_key || '')),
    key = Buffer.from(setupKey());
  check(
    given.length === key.length && timingSafeEqual(given, key),
    'Kurulum anahtarı hatalı.',
    401,
  );
  return db.tx(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('mosso-setup'))");
    check(!(await one(q, 'select 1 from staff limit 1')), 'Kurulum zaten tamamlanmış.', 409);
    return createStaff(q, { ...body, role: 'owner' });
  });
}
