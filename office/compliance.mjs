import { check, day, filters, json, need, one, oneOf, paging, text, whole } from './kit.mjs';
import { forgetBehaviour } from './customers.mjs';

export const requestKinds = {
  access: 'Verime erişim',
  rectify: 'Düzeltme',
  erase: 'Silme',
  anonymize: 'Anonimleştirme',
  object: 'İtiraz',
};
export const textKinds = {
  notice: 'KVKK aydınlatma metni',
  consent: 'Açık rıza metni',
  marketing: 'Ticari ileti izni',
  preinfo: 'Ön bilgilendirme formu',
  contract: 'Mesafeli satış sözleşmesi',
  cookies: 'Çerez politikası',
  returns: 'İade ve cayma koşulları',
};

/* Removes everything that identifies the person except order records, which have their own legal
   retention period. Those are cleaned by the retention job once that period ends. */
export async function anonymizeCustomer(q, id) {
  const person = await one(q, 'select id, anonymized_at from customers where id = $1 for update', [
    id,
  ]);
  check(person, 'Müşteri bulunamadı.', 404);
  check(!person.anonymized_at, 'Bu müşteri zaten anonim.', 409);
  const open = await one(
    q,
    `select (select count(*) from orders where customer_id = $1 and status not in ('delivered', 'cancelled'))
       + (select count(*) from returns r join orders o on o.id = r.order_id
          where o.customer_id = $1 and r.status not in ('completed', 'rejected')) as n`,
    [id],
  );
  check(!Number(open.n), 'Önce açık sipariş ve iadeleri tamamla.', 409);
  await forgetBehaviour(q, id);
  await q('delete from customer_sessions where customer_id = $1', [id]);
  await q('delete from customer_notes where customer_id = $1', [id]);
  await q('delete from campaign_members where customer_id = $1', [id]);
  await q(
    `update messages set target = '', subject = '', body = '[silindi]',
       status = case when status = 'queued' then 'stopped' else status end where customer_id = $1`,
    [id],
  );
  await q(
    `update customers set name = 'Anonim müşteri', email = null, phone = null, password_hash = null,
       district = '', birth_year = null, gender = '', analysis_ok = false, email_ok = false, sms_ok = false,
       favorites = '{}', favorite_colors = null, addresses = '[]', profile = '{}', tags = '{}', anonymized_at = now() where id = $1`,
    [id],
  );
}

/* Retention periods come from the settings page. Nothing here runs unless a period is given. */
export async function runRetention(db) {
  const rules =
    (await one(db.query, `select value from settings where key = 'retention'`))?.value || {};
  const out = [];
  const step = async (label, value, sql) => {
    if (!(value > 0)) return;
    const rows = await db.query(sql, [value]);
    if (rows.length) out.push(`${rows.length} ${label}`);
  };
  await step(
    'ham davranış kaydı',
    rules.events_days,
    `delete from events where at < now() - $1::int * interval '1 day' returning 1`,
  );
  await step(
    'mesaj içeriği',
    rules.messages_days,
    `update messages set target = '', subject = '', body = '[süresi doldu]'
     where created_at < now() - $1::int * interval '1 day' and body <> '[süresi doldu]' and status <> 'queued' returning 1`,
  );
  await step(
    'eski ziyaretçi',
    rules.events_days,
    `delete from visitors where seen_at < now() - $1::int * interval '1 day' returning 1`,
  );
  await step(
    'eski siparişin kişisel bilgisi',
    rules.orders_years,
    `update orders set delivery = jsonb_build_object('city', city), email = '', billing = '', delivery_note = ''
     where placed_at < now() - $1::int * interval '1 year' and delivery ? 'name' returning 1`,
  );
  await db.query(`delete from staff_sessions where expires_at < now()`);
  await db.query(`delete from customer_sessions where expires_at < now()`);
  await db.query(`delete from idempotency where at < now() - interval '3 days'`);
  return { note: out.join(', ') || 'Süresi dolan kayıt yok' };
}

export const actions = {
  'compliance.overview': {
    need: 'compliance.view',
    async run({ q }) {
      const requests = await q(
        `select r.*, c.name as customer, s.name as staff, r.due_on - current_date as days_left
         from privacy_requests r left join customers c on c.id = r.customer_id
         left join staff s on s.id = r.staff_id order by r.status = 'open' desc, r.due_on limit 200`,
      );
      const obligations = await q(
        `select *, due_on - current_date as days_left from obligations
         order by status = 'open' desc, due_on nulls last, id`,
      );
      const texts = await q('select * from legal_texts order by kind, id desc');
      const consent = await one(
        q,
        `select count(*)::int as people, count(*) filter (where analysis_ok)::int as analysis,
           count(*) filter (where email_ok)::int as email, count(*) filter (where sms_ok)::int as sms
         from customers where anonymized_at is null`,
      );
      const waiting = await one(
        q,
        `select count(*)::int as n from consents where iys_status = 'not_connected' and purpose in ('email', 'sms')`,
      );
      const settings = Object.fromEntries(
        (await q(`select key, value from settings where key in ('company', 'retention')`)).map(
          (row) => [row.key, row.value],
        ),
      );
      return {
        requests,
        obligations,
        texts,
        consent,
        iys_waiting: waiting.n,
        company: settings.company || {},
        retention: settings.retention || {},
        names: { requests: requestKinds, texts: textKinds },
      };
    },
  },
  'compliance.consents': {
    need: 'compliance.view',
    async run({ q, body }) {
      const f = filters();
      if (body.purpose) f.add('x.purpose = ?', body.purpose);
      if (body.granted === 'yes') f.add('x.granted');
      if (body.granted === 'no') f.add('not x.granted');
      const page = paging(body, { at: 'x.id' }, 'at');
      const rows = await q(
        `select x.*, c.name as customer, count(*) over ()::int as full_count from consents x
         left join customers c on c.id = x.customer_id ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0 };
    },
  },
  'compliance.openRequest': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const received = day(body.received_on, 'Başvuru tarihi');
      const row = await one(
        q,
        `insert into privacy_requests (customer_id, kind, applicant, detail, received_on, due_on, staff_id)
         values ($1, $2, $3, $4, $5::date, $5::date + 30, $6) returning id`,
        [
          text(body.customer, 40) || null,
          oneOf(body.kind, Object.keys(requestKinds), 'Başvuru türü'),
          need(body.applicant, 'Başvuran', 160),
          text(body.detail, 2000),
          received,
          staff.id,
        ],
      );
      await audit('KVKK başvurusu kaydedildi', 'privacy', String(row.id), { kind: body.kind });
      return row;
    },
  },
  'compliance.closeRequest': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = whole(body.id, 'Başvuru', 1);
      const row = await one(q, 'select * from privacy_requests where id = $1 for update', [id]);
      check(row?.status === 'open', 'Bu başvuru kapanmış.', 409);
      const status = oneOf(body.status, ['completed', 'rejected'], 'Sonuç');
      const result = need(body.result, 'Verilen cevap', 2000);
      if (status === 'completed' && ['erase', 'anonymize'].includes(row.kind)) {
        check(row.customer_id, 'Silme için başvuruyu bir müşteriye bağla.');
        await anonymizeCustomer(q, row.customer_id);
      }
      await q(
        'update privacy_requests set status = $2, result = $3, closed_at = now() where id = $1',
        [id, status, result],
      );
      await audit('KVKK başvurusu kapatıldı', 'privacy', String(id), { status, kind: row.kind });
      return {};
    },
  },
  'compliance.personFile': {
    need: 'compliance.export',
    writes: true,
    replay: false,
    /* Everything held about one person, for an access request. */
    async run({ q, body, audit }) {
      const id = need(body.customer, 'Müşteri', 40);
      const person = await one(
        q,
        `select id, name, email, phone, city, district, birth_year, gender, analysis_ok, email_ok, sms_ok,
           favorites, favorite_colors, addresses, profile, created_at from customers where id = $1`,
        [id],
      );
      check(person, 'Müşteri bulunamadı.', 404);
      const data = {
        person,
        consents: await q(
          'select purpose, granted, text_version, source, at from consents where customer_id = $1 order by at',
          [id],
        ),
        orders: await q(
          `select o.id, o.placed_at, o.status, o.total, o.delivery, o.billing,
             (select json_agg(json_build_object('name', l.name, 'color', l.color, 'size', l.size, 'qty', l.qty)) from order_lines l where l.order_id = o.id) as lines
           from orders o where o.customer_id = $1 order by o.placed_at`,
          [id],
        ),
        messages: await q(
          'select channel, kind, subject, body, created_at, status from messages where customer_id = $1 order by created_at',
          [id],
        ),
        browsing: await q(
          'select at, type, product_id, value from events where customer_id = $1 order by at',
          [id],
        ),
      };
      await audit('Kişi dosyası hazırlandı', 'customer', id);
      return {
        file: `kisi-dosyasi-${id.slice(0, 8)}.json`,
        type: 'application/json',
        data: Buffer.from(JSON.stringify(data, null, 2)).toString('base64'),
      };
    },
  },
  'compliance.saveText': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const kind = oneOf(body.kind, Object.keys(textKinds), 'Metin türü');
      const id = body.id ? whole(body.id, 'Metin', 1) : null;
      if (body.publish) {
        const row = await one(q, 'select * from legal_texts where id = $1 for update', [id]);
        check(row?.status === 'draft', 'Yalnızca taslak yayınlanabilir.', 409);
        check(
          body.expert_checked === true,
          'Yayınlamadan önce metnin uzman kontrolünden geçtiğini onayla.',
        );
        await q(
          `update legal_texts set status = 'retired' where kind = $1 and status = 'published'`,
          [row.kind],
        );
        await q(
          `update legal_texts set status = 'published', expert_checked = true, published_at = now() where id = $1`,
          [id],
        );
        await audit('Hukuki metin yayınlandı', 'legal', String(id), {
          kind: row.kind,
          version: row.version,
        });
        return { id };
      }
      const values = [
        kind,
        need(body.version, 'Sürüm', 20),
        need(body.title, 'Başlık', 200),
        need(body.body, 'Metin', 60000),
      ];
      check(
        !(await one(
          q,
          'select 1 from legal_texts where kind = $1 and version = $2 and id is distinct from $3::bigint',
          [kind, values[1], id],
        )),
        'Bu sürüm numarası kullanılmış.',
      );
      // A text somebody agreed to never changes. Editing is only open while it is a draft.
      const row = id
        ? await one(
            q,
            `update legal_texts set kind = $1, version = $2, title = $3, body = $4 where id = $5 and status = 'draft' returning id`,
            [...values, id],
          )
        : await one(
            q,
            'insert into legal_texts (kind, version, title, body) values ($1, $2, $3, $4) returning id',
            values,
          );
      check(row, 'Yayınlanan metin değiştirilemez, yeni sürüm ekle.', 409);
      await audit('Hukuki metin kaydedildi', 'legal', String(row.id), { kind });
      return row;
    },
  },
  'compliance.saveObligation': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = body.id ? whole(body.id, 'Kayıt', 1) : null;
      const url = text(body.source_url, 500);
      check(!url || /^https:\/\//.test(url), 'Kaynak adresi https ile başlamalı.');
      const values = [
        need(body.area, 'Alan', 80),
        need(body.title, 'Başlık', 200),
        text(body.detail, 2000),
        url,
        text(body.owner, 120),
        day(body.due_on, 'Son tarih', true),
        oneOf(body.repeats || '', ['', 'monthly', 'yearly'], 'Tekrar'),
        oneOf(body.needs || '', ['', 'expert', 'integration'], 'Gereken'),
        text(body.document_ref, 300),
      ];
      const row = id
        ? await one(
            q,
            'update obligations set area = $1, title = $2, detail = $3, source_url = $4, owner = $5, due_on = $6, repeats = $7, needs = $8, document_ref = $9 where id = $10 returning id',
            [...values, id],
          )
        : await one(
            q,
            'insert into obligations (area, title, detail, source_url, owner, due_on, repeats, needs, document_ref) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id',
            values,
          );
      check(row, 'Kayıt bulunamadı.', 404);
      await audit('Yükümlülük kaydedildi', 'obligation', String(row.id));
      return row;
    },
  },
  'compliance.doneObligation': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = whole(body.id, 'Kayıt', 1);
      const row = await one(q, 'select * from obligations where id = $1 for update', [id]);
      check(row?.status === 'open', 'Bu kayıt zaten tamamlanmış.', 409);
      const proof = need(body.document_ref, 'Belge veya işlem numarası', 300);
      await q(
        `update obligations set status = 'done', done_at = now(), document_ref = $2 where id = $1`,
        [id, proof],
      );
      if (row.repeats && row.due_on)
        await q(
          `insert into obligations (area, title, detail, source_url, owner, due_on, repeats, needs)
           select area, title, detail, source_url, owner, (due_on + case repeats when 'monthly' then interval '1 month' else interval '1 year' end)::date, repeats, needs
           from obligations where id = $1`,
          [id],
        );
      await audit('Yükümlülük tamamlandı', 'obligation', String(id), { proof });
      return {};
    },
  },
  'compliance.saveCompany': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const fields = [
        'name',
        'tax_office',
        'tax_no',
        'mersis',
        'trade_registry',
        'address',
        'phone',
        'email',
        'kep',
        'etbis',
        'iys_brand',
        'verbis',
        'return_address',
        'website',
      ];
      const company = Object.fromEntries(
        fields.map((key) => [key, text(body.company?.[key], 400)]),
      );
      await save(q, 'company', company);
      await audit('Şirket bilgileri güncellendi', 'settings', 'company');
      return {};
    },
  },
  'compliance.saveRetention': {
    need: 'compliance.edit',
    writes: true,
    async run({ q, body, audit }) {
      const value = {
        events_days: whole(body.events_days, 'Davranış kaydı süresi (gün)', 30, 3650),
        messages_days: whole(body.messages_days, 'Mesaj süresi (gün)', 30, 3650),
        orders_years: whole(body.orders_years, 'Sipariş süresi (yıl)', 10, 30),
      };
      await save(q, 'retention', value);
      await audit('Saklama süreleri güncellendi', 'settings', 'retention', value);
      return {};
    },
  },
};
export const save = (q, key, value) =>
  q(
    `insert into settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, json(value)],
  );
