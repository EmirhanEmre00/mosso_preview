import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);

export const hash = (value) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, {
    N: 32768,
    r: 8,
    maxmem: 2 ** 26,
  });
  return `s1$${salt.toString('base64')}$${key.toString('base64')}`;
}
const decoy = await hashPassword(randomBytes(12).toString('hex'));
/* An unknown account costs the same time as a wrong password. */
export async function verifyPassword(password, stored) {
  const [, salt, key] = (stored || decoy).split('$');
  const made = await scrypt(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), 32, {
    N: 32768,
    r: 8,
    maxmem: 2 ** 26,
  });
  return timingSafeEqual(made, Buffer.from(key, 'base64')) && !!stored;
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  return [...randomBytes(32)].map((byte) => alphabet[byte % 32]).join('');
}
export function totp(secret, step = Math.floor(Date.now() / 30_000)) {
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/* Returns the matched time step so the same code cannot be used twice. */
export function matchTotp(secret, code, lastStep = 0) {
  const now = Math.floor(Date.now() / 30_000);
  for (const step of [now, now - 1, now + 1])
    if (step > lastStep && /^\d{6}$/.test(code) && totp(secret, step) === code) return step;
  return 0;
}

export function sealer(secret) {
  const key = createHash('sha256').update(secret).digest();
  return {
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
    },
    open(sealed) {
      const raw = Buffer.from(sealed, 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

export const areas = {
  dashboard: 'Genel bakış',
  orders: 'Siparişler',
  stock: 'Stok ve depo',
  purchasing: 'Satın alma',
  products: 'Ürünler',
  customers: 'Müşteriler',
  analytics: 'Analiz',
  campaigns: 'Kampanyalar',
  shipping: 'Kargo',
  returns: 'İadeler',
  finance: 'Finans',
  compliance: 'KVKK ve şirket',
  messages: 'İletişim',
  staff: 'Ekip ve güvenlik',
};
export const rights = ['view', 'edit', 'delete', 'export'];
const all = (...names) => Object.fromEntries(names.map((name) => [name, [...rights]]));
const see = (...names) => Object.fromEntries(names.map((name) => [name, ['view']]));
const work = (...names) => Object.fromEntries(names.map((name) => [name, ['view', 'edit']]));
export const builtInRoles = {
  owner: { name: 'Yönetici', permissions: all(...Object.keys(areas)) },
  warehouse: {
    name: 'Depo',
    permissions: {
      ...work('orders', 'stock', 'shipping', 'returns', 'purchasing'),
      ...see('products'),
    },
  },
  support: {
    name: 'Müşteri hizmetleri',
    permissions: {
      ...work('orders', 'returns', 'customers', 'messages'),
      ...see('dashboard', 'stock', 'products', 'shipping', 'campaigns'),
    },
  },
  accounting: {
    name: 'Muhasebe',
    permissions: {
      ...all('finance'),
      ...see('dashboard', 'orders', 'purchasing', 'returns', 'shipping', 'products'),
    },
  },
  marketing: {
    name: 'Pazarlama',
    permissions: {
      ...work('campaigns', 'messages', 'products'),
      ...see('dashboard', 'analytics', 'customers', 'stock'),
    },
  },
};
export const allowed = (permissions, need) => {
  const [area, right] = need.split('.');
  return !!permissions?.[area]?.includes(right);
};
export function cleanPermissions(input) {
  const out = {};
  for (const area of Object.keys(areas)) {
    const chosen = rights.filter((right) => input?.[area]?.includes(right));
    if (chosen.length) out[area] = chosen.includes('view') ? chosen : ['view', ...chosen];
  }
  return out;
}
/* Roles without access to customer records see only what their work requires. */
export const maskName = (name) =>
  String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((part, i) => (i ? part[0] + '.' : part))
    .join(' ');
export const maskPhone = (phone) => (phone ? '••• ••• ' + String(phone).slice(-4) : '');
export const maskMail = (mail) => (mail ? mail[0] + '•••@' + mail.split('@')[1] : '');
