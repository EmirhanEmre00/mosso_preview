import { randomBytes } from 'node:crypto';
import { check, filters, json, like, need, one, paging, text } from './kit.mjs';
import {
  allowed,
  areas,
  builtInRoles,
  cleanPermissions,
  hash,
  hashPassword,
  matchTotp,
  newTotpSecret,
  rights,
  token,
  verifyPassword,
} from './security.mjs';

const IDLE = "interval '2 hours'",
  LIFETIME = "interval '12 hours'";
const mail = (value) => {
  const clean = need(value, 'E-posta', 160).toLowerCase();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean), 'E-posta geçerli değil.');
  return clean;
};
export function checkPassword(value) {
  check(typeof value === 'string' && value.length >= 12, 'Şifre en az 12 karakter olmalı.');
  check(value.length <= 200 && new Set(value).size >= 5, 'Daha güçlü bir şifre seç.');
  return value;
}
export const randomPassword = () => randomBytes(15).toString('base64url');

export async function ensureRoles(db) {
  for (const [id, role] of Object.entries(builtInRoles))
    await db.query(
      `insert into roles (id, name, permissions, built_in) values ($1, $2, $3::jsonb, true) on conflict (id) do nothing`,
      [id, role.name, json(role.permissions)],
    );
}
export async function createStaff(q, { name, email, role, password }) {
  return one(
    q,
    `insert into staff (name, email, role_id, password_hash) values ($1, $2, $3, $4) returning id`,
    [need(name, 'Ad soyad', 120), mail(email), role, await hashPassword(checkPassword(password))],
  );
}

/* Login, logout and the session lookup run before any permission check. */
export async function login(db, body, client, seal) {
  const email = text(body.email, 160).toLowerCase();
  const row = await one(
    db.query,
    `select s.*, locked_until > now() as locked from staff s where lower(email) = $1`,
    [email],
  );
  const right = await verifyPassword(String(body.password || '').slice(0, 200), row?.password_hash);
  if (!row || !row.active || row.locked || !right) {
    if (row && !row.locked)
      await db.query(
        `update staff set failed_logins = failed_logins + 1,
           locked_until = case when failed_logins + 1 >= 8 then now() + interval '15 minutes' end where id = $1`,
        [row.id],
      );
    if (row)
      await db.query(
        `insert into audit_log (staff_id, staff_name, action, entity, entity_id, ip) values ($1::uuid, $2, 'Başarısız giriş', 'staff', $1::uuid::text, $3)`,
        [row.id, row.name, client.ip],
      );
    check(
      false,
      'E-posta veya şifre hatalı. Art arda 8 hatadan sonra hesap 15 dakika kilitlenir.',
      401,
    );
  }
  if (row.totp_enabled) {
    if (!body.code) return { totp: true };
    const step = matchTotp(
      seal.open(row.totp_secret),
      String(body.code).trim(),
      row.totp_last_step,
    );
    // The step is stored with a condition, so one code opens one session even in a race.
    const used =
      step &&
      (await one(
        db.query,
        'update staff set totp_last_step = $2 where id = $1 and totp_last_step < $2 returning id',
        [row.id, step],
      ));
    if (!used) {
      await db.query(
        `update staff set failed_logins = failed_logins + 1,
           locked_until = case when failed_logins + 1 >= 8 then now() + interval '15 minutes' end where id = $1`,
        [row.id],
      );
      check(false, 'Doğrulama kodu hatalı.', 401);
    }
  }
  const key = token();
  await db.tx(async (q) => {
    await q(
      'update staff set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1',
      [row.id],
    );
    await q(
      `insert into staff_sessions (token_hash, staff_id, expires_at, ip, agent) values ($1, $2, now() + ${LIFETIME}, $3, $4)`,
      [hash(key), row.id, client.ip, text(client.agent, 200)],
    );
    await q(
      `insert into audit_log (staff_id, staff_name, action, entity, entity_id, ip) values ($1::uuid, $2, 'Giriş yapıldı', 'staff', $1::uuid::text, $3)`,
      [row.id, row.name, client.ip],
    );
  });
  return { session: key };
}
export async function findSession(db, key) {
  if (!key) return null;
  const row = await one(
    db.query,
    `select s.id, s.name, s.email, s.role_id, r.name as role, r.permissions, s.totp_enabled, s.preferences, x.seen_at < now() - interval '1 minute' as stale
     from staff_sessions x join staff s on s.id = x.staff_id join roles r on r.id = s.role_id
     where x.token_hash = $1 and s.active and x.expires_at > now() and x.seen_at > now() - ${IDLE}`,
    [hash(key)],
  );
  if (row?.stale)
    await db.query('update staff_sessions set seen_at = now() where token_hash = $1', [hash(key)]);
  return row || null;
}
export const logout = (db, key) =>
  key && db.query('delete from staff_sessions where token_hash = $1', [hash(key)]);

/* Nobody can hand out a right they do not have. */
const covers = (mine, wanted) =>
  Object.entries(wanted).every(([area, list]) =>
    list.every((right) => allowed(mine, `${area}.${right}`)),
  );
async function keepOneOwner(q) {
  const left = await one(
    q,
    `select count(*)::int as n from staff where role_id = 'owner' and active and password_hash is not null`,
  );
  check(left.n > 0, 'En az bir aktif yönetici kalmalı.');
}

export const actions = {
  'me.get': {
    need: '',
    run: async ({ staff, mode }) => ({
      staff: {
        id: staff.id,
        name: staff.name,
        email: staff.email,
        role: staff.role,
        role_id: staff.role_id,
        permissions: staff.permissions,
        totp_enabled: staff.totp_enabled,
        preferences: staff.preferences,
      },
      mode,
      areas,
      rights,
    }),
  },
  'me.preferences': {
    need: '',
    writes: true,
    async run({ q, body, staff }) {
      const value = json(body.preferences || {});
      check(value.length < 20000, 'Tercihler çok büyük.');
      await q('update staff set preferences = $2::jsonb where id = $1', [staff.id, value]);
      return {};
    },
  },
  'me.password': {
    need: '',
    writes: true,
    async run({ q, body, staff, audit, session }) {
      const row = await one(q, 'select password_hash from staff where id = $1 for update', [
        staff.id,
      ]);
      check(
        await verifyPassword(String(body.current || ''), row.password_hash),
        'Şimdiki şifre hatalı.',
      );
      await q('update staff set password_hash = $2 where id = $1', [
        staff.id,
        await hashPassword(checkPassword(body.password)),
      ]);
      await q('delete from staff_sessions where staff_id = $1 and token_hash <> $2', [
        staff.id,
        hash(session),
      ]);
      await audit('Şifre değiştirildi', 'staff', staff.id);
      return {};
    },
  },
  'me.totpStart': {
    need: '',
    writes: true,
    replay: false,
    async run({ q, staff, seal, body }) {
      const row = await one(q, 'select password_hash, totp_enabled from staff where id = $1', [
        staff.id,
      ]);
      check(!row.totp_enabled, 'İki adımlı doğrulama zaten açık.', 409);
      check(await verifyPassword(String(body.password || ''), row.password_hash), 'Şifre hatalı.');
      const secret = newTotpSecret();
      await q('update staff set totp_secret = $2 where id = $1', [staff.id, seal.seal(secret)]);
      return {
        secret,
        link: `otpauth://totp/MOSSO:${encodeURIComponent(staff.email)}?secret=${secret}&issuer=MOSSO`,
      };
    },
  },
  'me.totpEnable': {
    need: '',
    writes: true,
    async run({ q, staff, seal, body, audit }) {
      const row = await one(
        q,
        'select totp_secret, totp_enabled from staff where id = $1 for update',
        [staff.id],
      );
      check(row.totp_secret && !row.totp_enabled, 'Önce kurulumu başlat.', 409);
      const step = matchTotp(seal.open(row.totp_secret), String(body.code || '').trim());
      check(step, 'Kod hatalı. Telefonunun saatini kontrol et.');
      await q('update staff set totp_enabled = true, totp_last_step = $2 where id = $1', [
        staff.id,
        step,
      ]);
      await audit('İki adımlı doğrulama açıldı', 'staff', staff.id);
      return {};
    },
  },
  'me.totpDisable': {
    need: '',
    writes: true,
    async run({ q, staff, body, audit }) {
      const row = await one(q, 'select password_hash from staff where id = $1', [staff.id]);
      check(await verifyPassword(String(body.password || ''), row.password_hash), 'Şifre hatalı.');
      await q('update staff set totp_enabled = false, totp_secret = null where id = $1', [
        staff.id,
      ]);
      await audit('İki adımlı doğrulama kapatıldı', 'staff', staff.id);
      return {};
    },
  },
  'me.sessions': {
    need: '',
    run: async ({ q, staff, session }) => ({
      rows: await q(
        `select left(token_hash, 12) as id, created_at, seen_at, ip, agent, token_hash = $2 as current from staff_sessions
         where staff_id = $1 and expires_at > now() order by seen_at desc`,
        [staff.id, hash(session)],
      ),
    }),
  },
  'me.endSessions': {
    need: '',
    writes: true,
    async run({ q, staff, session, audit }) {
      await q('delete from staff_sessions where staff_id = $1 and token_hash <> $2', [
        staff.id,
        hash(session),
      ]);
      await audit('Diğer oturumlar kapatıldı', 'staff', staff.id);
      return {};
    },
  },
  'staff.list': {
    need: 'staff.view',
    run: async ({ q }) => ({
      rows: await q(
        `select s.id, s.name, s.email, s.role_id, r.name as role, s.active, s.totp_enabled, s.last_login_at, s.locked_until > now() as locked,
           (select count(*)::int from staff_sessions x where x.staff_id = s.id and x.expires_at > now() and x.seen_at > now() - ${IDLE}) as sessions
         from staff s join roles r on r.id = s.role_id order by s.active desc, s.name`,
      ),
      roles: await q(
        `select r.*, (select count(*)::int from staff where role_id = r.id and active) as people from roles r order by built_in desc, name`,
      ),
      areas,
      rights,
    }),
  },
  'staff.save': {
    need: 'staff.edit',
    writes: true,
    replay: false,
    async run({ q, body, staff, audit }) {
      const role = await one(q, 'select * from roles where id = $1', [text(body.role, 40)]);
      check(role, 'Rol seç.');
      check(
        covers(staff.permissions, role.permissions),
        'Kendinde olmayan bir yetkiyi veremezsin.',
        403,
      );
      const email = mail(body.email);
      const id = text(body.id, 40) || null;
      check(
        !(await one(
          q,
          'select 1 from staff where lower(email) = $1 and id is distinct from $2::uuid',
          [email, id],
        )),
        'Bu e-posta kayıtlı.',
      );
      if (!id) {
        const password = randomPassword();
        const row = await createStaff(q, { name: body.name, email, role: role.id, password });
        await audit('Ekip üyesi eklendi', 'staff', row.id, { role: role.id });
        return { id: row.id, password };
      }
      const before = await one(
        q,
        'select s.*, r.permissions from staff s join roles r on r.id = s.role_id where s.id = $1 for update of s',
        [id],
      );
      check(before, 'Ekip üyesi bulunamadı.', 404);
      check(
        covers(staff.permissions, before.permissions),
        'Bu kişinin yetkisi seninkinden geniş.',
        403,
      );
      check(id !== staff.id || body.active !== false, 'Kendi hesabını kapatamazsın.');
      await q('update staff set name = $2, email = $3, role_id = $4, active = $5 where id = $1', [
        id,
        need(body.name, 'Ad soyad', 120),
        email,
        role.id,
        body.active !== false,
      ]);
      if (body.active === false || before.role_id !== role.id)
        await q('delete from staff_sessions where staff_id = $1 and $2', [id, id !== staff.id]);
      await keepOneOwner(q);
      await audit('Ekip üyesi güncellendi', 'staff', id, {
        role: role.id,
        active: body.active !== false,
      });
      return { id };
    },
  },
  'staff.reset': {
    need: 'staff.edit',
    writes: true,
    replay: false,
    async run({ q, body, staff, audit }) {
      const row = await one(
        q,
        'select s.id, r.permissions from staff s join roles r on r.id = s.role_id where s.id = $1 for update of s',
        [need(body.id, 'Kişi', 40)],
      );
      check(row, 'Ekip üyesi bulunamadı.', 404);
      check(
        covers(staff.permissions, row.permissions),
        'Bu kişinin yetkisi seninkinden geniş.',
        403,
      );
      const password = randomPassword();
      await q(
        `update staff set password_hash = $2, failed_logins = 0, locked_until = null, totp_enabled = case when $3 then false else totp_enabled end,
           totp_secret = case when $3 then null else totp_secret end where id = $1`,
        [row.id, await hashPassword(password), body.totp === true],
      );
      await q('delete from staff_sessions where staff_id = $1', [row.id]);
      await audit('Şifre sıfırlandı', 'staff', row.id, { totp: body.totp === true });
      return { password };
    },
  },
  'staff.saveRole': {
    need: 'staff.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const id = text(body.id, 40) || 'rol-' + Date.now().toString(36);
      check(id !== 'owner', 'Yönetici rolü değiştirilemez.');
      const permissions = cleanPermissions(body.permissions);
      const before = await one(q, 'select permissions from roles where id = $1 for update', [id]);
      check(
        covers(staff.permissions, permissions) &&
          (!before || covers(staff.permissions, before.permissions)),
        'Kendinde olmayan bir yetkiyi veremezsin.',
        403,
      );
      await q(
        `insert into roles (id, name, permissions) values ($1, $2, $3::jsonb) on conflict (id) do update set name = $2, permissions = $3::jsonb`,
        [id, need(body.name, 'Rol adı', 80), json(permissions)],
      );
      await audit('Rol kaydedildi', 'role', id, {
        before: before?.permissions,
        after: permissions,
      });
      return { id };
    },
  },
  'staff.audit': {
    need: 'staff.view',
    async run({ q, body }) {
      const f = filters();
      if (body.staff) f.add('a.staff_id = ?::uuid', body.staff);
      if (body.entity) f.add('a.entity = ?', body.entity);
      if (body.from) f.add('a.at >= ?::date', body.from);
      if (body.to) f.add('a.at < ?::date + 1', body.to);
      if (text(body.search))
        f.add(
          '(a.action ilike ? or a.entity_id ilike ? or a.staff_name ilike ?)',
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(body, { at: 'a.id' }, 'at');
      const rows = await q(
        `select a.*, count(*) over ()::int as full_count from audit_log a ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0 };
    },
  },
};
