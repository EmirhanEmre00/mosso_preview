/* Small shared helpers: input checks, dates and money. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(ok, message = 'Geçersiz işlem.', status = 400) {
  if (!ok) throw new UserError(message, status);
}
export const text = (value, max = 200) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
export function need(value, label = 'Zorunlu alan', max = 200) {
  const clean = text(value, max);
  check(clean, `${label} boş bırakılamaz.`);
  return clean;
}
export function whole(value, label = 'Miktar', min = 0, max = 1_000_000) {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  check(
    Number.isSafeInteger(number) && number >= min && number <= max,
    `${label} ${min} ile ${max} arasında tam sayı olmalı.`,
  );
  return number;
}
/* Amounts arrive in lira, as a number or as Turkish text such as 1.249,90. */
export function kurus(value, label = 'Tutar', { min = 0, max = 10_000_000_00 } = {}) {
  let number = value;
  if (typeof value === 'string') {
    const clean = value.replace(/[₺\s]/g, '');
    number = clean.includes(',')
      ? Number(clean.replace(/\./g, '').replace(',', '.'))
      : /^\d{1,3}(\.\d{3})+$/.test(clean)
        ? Number(clean.replace(/\./g, ''))
        : clean === ''
          ? NaN
          : Number(clean);
  }
  const cents = Math.round(number * 100);
  check(Number.isSafeInteger(cents) && cents >= min && cents <= max, `${label} geçerli değil.`);
  return cents;
}
export function oneOf(value, list, label = 'Seçim') {
  check(list.includes(value), `${label} geçerli değil.`);
  return value;
}
export function day(value, label = 'Tarih', optional = false) {
  if (optional && !value) return null;
  check(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    `${label} geçerli değil.`,
  );
  return value;
}
export const list = (value, max = 500) => (Array.isArray(value) ? value.slice(0, max) : []);
export const json = (value) => JSON.stringify(value ?? null);
export const today = (shift = 0) =>
  new Date(Date.now() + 3 * 3600_000 + shift * 86_400_000).toISOString().slice(0, 10);
export const tl = (cents) =>
  new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(cents / 100);
export const one = async (q, sql, params) => (await q(sql, params))[0];

/* Splits a total over weights without losing a single kuruş. */
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  let used = 0,
    seen = 0;
  return weights.map((weight) => {
    seen += weight;
    const upto = Math.round((total * seen) / sum);
    const share = upto - used;
    used = upto;
    return share;
  });
}

/* Builds WHERE clauses with numbered parameters. */
export function filters() {
  const parts = [],
    params = [];
  return {
    params,
    param(value) {
      params.push(value);
      return `$${params.length}`;
    },
    add(sql, ...values) {
      parts.push(
        sql.replace(/\?/g, () => {
          params.push(values.shift());
          return `$${params.length}`;
        }),
      );
    },
    get sql() {
      return parts.length ? `where ${parts.join(' and ')}` : '';
    },
  };
}
export const like = (value) => `%${text(value, 80).replace(/[\\%_]/g, '\\$&')}%`;

export function paging(body, sorts, fallback) {
  const size = Math.min(Math.max(Number(body.size) || 25, 5), 5000);
  const page = Math.max(Number(body.page) || 1, 1);
  const column = sorts[body.sort] || sorts[fallback];
  const direction = body.dir === 'asc' ? 'asc' : 'desc';
  return {
    size,
    page,
    sql: `order by ${column} ${direction} nulls last limit ${size} offset ${(page - 1) * size}`,
  };
}
