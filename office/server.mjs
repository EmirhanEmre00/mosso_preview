import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createOffice, explain } from './core.mjs';
import { connect } from './integrations.mjs';
import { startJobs } from './jobs.mjs';
import { check } from './kit.mjs';
import { seedDemo } from './seed.mjs';
import { demoAccounts, firstManager, openStore, readOptions, setupKey } from './setup.mjs';

const options = readOptions();
const { mode, temporary } = options;
const port = Number(process.env.OFFICE_PORT || process.env.PORT || 3210);
const host = process.env.OFFICE_HOST || '127.0.0.1';
const origins = process.env.MOSSO_ORIGIN
  ? process.env.MOSSO_ORIGIN.split(',').map((value) => new URL(value.trim()).origin)
  : [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
const secure = origins.every((origin) => origin.startsWith('https:'));
const log = (name, error) => console.error(`[${name}] ${error.code || ''} ${error.message}`);

const db = await openStore(options);
let note = '';
if (mode === 'demo') {
  await seedDemo(db, process.env.OFFICE_TEST ? { days: 120, scale: 0.4 } : {});
  note = 'Hesaplar: ' + (await demoAccounts(db, temporary ? process.env.OFFICE_TEST : ''));
} else if (!(await db.query('select 1 from staff limit 1')).length) {
  setupKey();
  note = 'İlk kurulum anahtarı: .mosso-local/setup-key.txt';
}
const services = connect();
const office = createOffice(db, { ...options, services, secure, log });

/* Requests per address and minute. Slow password checks get a much lower limit. */
const counters = new Map();
function limit(address, kind, most) {
  const key = kind + address,
    now = Date.now();
  if (counters.size > 20000) for (const [k, v] of counters) if (v.until < now) counters.delete(k);
  const row = counters.get(key);
  if (!row || row.until < now) return void counters.set(key, { n: 1, until: now + 60_000 });
  check(++row.n <= most, 'Çok fazla deneme yapıldı. Bir dakika bekle.', 429);
}

const cookie = (request, name) =>
  request.headers.cookie?.match(new RegExp(`(?:^|; )${name}=([a-f0-9]{64})(?:;|$)`))?.[1] || '';
const setCookie = (name, value, age, site) =>
  `${name}=${value}; HttpOnly; SameSite=${site}; Path=/office-api${secure ? '; Secure' : ''}${age === null ? '' : `; Max-Age=${age}`}`;

async function readBody(request, signed) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    check(size <= (signed ? 8_000_000 : 64_000), 'Gönderilen veri çok büyük.', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    check(false, 'Geçersiz istek.');
  }
}

async function api(request, response) {
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (temporary && process.env.OFFICE_TEST) response.setHeader('X-Mosso-Test', '1');
  const reply = (value, status = 200) => {
    response.statusCode = status;
    const text = JSON.stringify(value ?? {});
    /* The catalogue and the stock table are large; the rest is sent as it is. */
    if (text.length < 20_000 || !/\bgzip\b/.test(request.headers['accept-encoding'] || ''))
      return response.end(text);
    response.setHeader('Content-Encoding', 'gzip');
    response.setHeader('Vary', 'Accept-Encoding');
    response.end(gzipSync(text));
  };
  let name = '';
  try {
    check(
      request.method === 'POST' &&
        origins.includes(request.headers.origin) &&
        request.headers['content-type'] === 'application/json',
      'Geçersiz istek.',
      403,
    );
    const forwarded = process.env.MOSSO_PROXY === '1' && request.headers['x-forwarded-for'];
    const ip = forwarded ? forwarded.split(',').at(-1).trim() : request.socket.remoteAddress || '';
    const agent = String(request.headers['user-agent'] || '');
    const client = {
      ip,
      agent,
      device: /iPad|Tablet/i.test(agent)
        ? 'tablet'
        : /Mobi|Android|iPhone/i.test(agent)
          ? 'mobile'
          : 'desktop',
    };
    const staff = cookie(request, 'mosso_staff'),
      customer = cookie(request, 'mosso_customer');
    limit(ip, 'all', 900);
    const body = await readBody(request, !!staff);
    check(body && typeof body === 'object' && !Array.isArray(body), 'Geçersiz istek.');
    name = String(body.action || '');

    if (body.shop) {
      if (['login', 'register'].includes(name)) limit(ip, 'password', temporary ? 500 : 15);
      const { session, remember, closed, ...out } =
        (await office.shopCall(body, client, customer)) || {};
      if (session)
        response.setHeader(
          'Set-Cookie',
          setCookie('mosso_customer', session, remember ? 2_592_000 : null, 'Lax'),
        );
      if (closed) response.setHeader('Set-Cookie', setCookie('mosso_customer', '', 0, 'Lax'));
      return reply(out);
    }
    if (name === 'state')
      return reply({ mode, setup: !(await db.query('select 1 from staff limit 1')).length });
    if (name === 'setup') {
      limit(ip, 'password', 15);
      await firstManager(db, body);
      return reply({});
    }
    if (name === 'login') {
      limit(ip, 'password', temporary ? 500 : 15);
      const { session, totp } = await office.login(body, client);
      if (session)
        response.setHeader('Set-Cookie', setCookie('mosso_staff', session, 43_200, 'Strict'));
      return reply({ totp: !!totp });
    }
    if (name === 'logout') {
      await office.logout(staff);
      response.setHeader('Set-Cookie', setCookie('mosso_staff', '', 0, 'Strict'));
      return reply({});
    }
    reply(await office.staffCall(body, client, staff));
  } catch (error) {
    const { message, status, unexpected } = explain(error);
    if (unexpected) log(name.slice(0, 40), error);
    if (!response.headersSent) reply({ error: message }, status);
  }
}

const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
function media(request, response) {
  const name = request.url.match(/^\/media\/([a-f0-9]{24}\.(png|jpg|webp))(?:\?|$)/);
  const path = name && join(options.mediaFolder, name[1]);
  if (!path || !existsSync(path)) {
    response.statusCode = 404;
    return response.end();
  }
  response.setHeader('Content-Type', types[name[2]]);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  createReadStream(path).pipe(response);
}

process.env.NEXT_PUBLIC_OFFICE = '1';
const dev = process.argv.includes('--dev');
const { default: next } = await import('next');
const app = next({ dev, hostname: host, port });
const handler = app.getRequestHandler();
await app.prepare();
const server = createServer((request, response) => {
  if (request.url === '/office-api') return api(request, response);
  if (request.url.startsWith('/media/')) return media(request, response);
  return handler(request, response);
});
const stopJobs = process.env.OFFICE_TEST ? () => {} : startJobs(db, { ...options, services, log });
server.listen(port, host, () => {
  console.log(
    `Mosso ${mode === 'live' ? 'GERÇEK VERİ' : 'örnek veri'} · ${db.kind === 'server' ? 'PostgreSQL sunucusu' : 'yerel veritabanı'}`,
  );
  console.log(`${origins[0]}/admin · ${note}`);
});
async function stop() {
  stopJobs();
  server.close();
  server.closeAllConnections();
  await db.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
