import { check, filters, like, list, need, one, oneOf, paging, text, tl } from './kit.mjs';

export const orderEvents = {
  order_placed: 'Sipariş alındı',
  payment_received: 'Ödeme alındı',
  order_preparing: 'Hazırlanıyor',
  order_shipped: 'Kargoya verildi',
  order_delivered: 'Teslim edildi',
  order_cancelled: 'İptal edildi',
  return_requested: 'İade talebi alındı',
  return_updated: 'İade durumu değişti',
  refund_done: 'Ücret iadesi yapıldı',
};
export const fill = (body, values) =>
  body.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key] ?? '') : whole));

/* Order updates use the contact details on the order. They carry no offers, so marketing consent is
   not required for them. */
export async function notifyOrder(q, orderId, event, extra = {}) {
  const order = await one(
    q,
    `select o.id, o.customer_id, o.total, o.email, o.delivery, c.name from orders o
       left join customers c on c.id = o.customer_id where o.id = $1`,
    [orderId],
  );
  const templates = await q(
    `select * from message_templates where event = $1 and active and kind = 'transactional'`,
    [event],
  );
  for (const template of templates) {
    const target = template.channel === 'sms' ? order.delivery.phone : order.email;
    if (!target) continue;
    const values = {
      ad: (order.delivery.name || order.name || '').split(' ')[0],
      siparis: order.id,
      tutar: tl(order.total),
      ...extra,
    };
    await q(
      `insert into messages (customer_id, order_id, template_id, channel, kind, target, subject, body)
       values ($1, $2, $3, $4, 'transactional', $5, $6, $7)`,
      [
        order.customer_id,
        order.id,
        template.id,
        template.channel,
        target,
        fill(template.subject, values),
        fill(template.body, values),
      ],
    );
  }
}

/* Marketing is checked when it is queued and again right before it leaves. */
export const marketingAllowed = `(case when m.channel = 'sms' then c.sms_ok and c.phone = m.target
  else c.email_ok and lower(c.email) = lower(m.target) end) and c.anonymized_at is null`;

export async function stopMarketing(q, customerId, channel = null) {
  await q(
    `update messages set status = 'stopped', last_error = 'İzin geri çekildi'
      where customer_id = $1 and kind = 'marketing' and status = 'queued'
        and ($2::text is null or channel = $2)`,
    [customerId, channel],
  );
}

const sorts = { created_at: 'm.created_at', scheduled_at: 'm.scheduled_at', status: 'm.status' };
export const actions = {
  'messages.list': {
    need: 'messages.view',
    async run({ q, body }) {
      const f = filters();
      if (body.kind) f.add('m.kind = ?', body.kind);
      if (body.status) f.add('m.status = ?', body.status);
      if (body.channel) f.add('m.channel = ?', body.channel);
      if (body.search)
        f.add(
          `(m.body ilike ? or c.name ilike ? or m.order_id ilike ?)`,
          ...Array(3).fill(like(body.search)),
        );
      const page = paging(body, sorts, 'created_at');
      const [rows, counts] = await Promise.all([
        q(
          `select m.*, c.name as customer, t.name as template, count(*) over ()::int as full_count
             from messages m left join customers c on c.id = m.customer_id
             left join message_templates t on t.id = m.template_id ${f.sql} ${page.sql}`,
          f.params,
        ),
        q(`select kind, status, count(*)::int as n from messages group by 1, 2`),
      ]);
      return { rows, total: rows[0]?.full_count || 0, counts };
    },
  },
  'messages.templates': {
    need: 'messages.view',
    run: async ({ q }) => ({
      rows: await q(`select * from message_templates order by kind, event, channel, name`),
      events: orderEvents,
    }),
  },
  'messages.saveTemplate': {
    need: 'messages.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = text(body.id, 60) || 'sablon-' + Date.now().toString(36);
      const values = [
        id,
        need(body.name, 'Şablon adı', 120),
        oneOf(body.channel, ['email', 'sms'], 'Kanal'),
        oneOf(body.kind, ['transactional', 'marketing', 'support'], 'Tür'),
        text(body.subject, 160),
        need(body.body, 'Mesaj', 2000),
        body.kind === 'transactional' ? oneOf(body.event, Object.keys(orderEvents), 'Olay') : '',
        body.active !== false,
      ];
      await q(
        `insert into message_templates (id, name, channel, kind, subject, body, event, active)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (id) do update set name = $2, channel = $3, kind = $4, subject = $5, body = $6,
           event = $7, active = $8, updated_at = now()`,
        values,
      );
      await audit('Şablon kaydedildi', 'template', id);
      return { id };
    },
  },
  'messages.send': {
    need: 'messages.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const kind = oneOf(body.kind, ['marketing', 'support'], 'Tür');
      const channel = oneOf(body.channel, ['email', 'sms'], 'Kanal');
      const message = need(body.body, 'Mesaj', 2000);
      const when = body.at ? new Date(body.at) : new Date();
      check(!Number.isNaN(when.getTime()), 'Gönderim zamanı geçerli değil.');
      const ids = list(body.customers, 5000);
      const segment = text(body.segment, 40);
      check(ids.length || (segment && kind === 'marketing'), 'En az bir alıcı seçin.');
      const contact = channel === 'sms' ? 'c.phone' : 'c.email';
      const consent = kind === 'marketing' ? `and c.${channel}_ok` : '';
      const rows = await q(
        `insert into messages (customer_id, order_id, channel, kind, target, subject, body, scheduled_at, staff_id)
         select c.id, $6, $1, $2, ${contact}, $3, replace($4, '{ad}', split_part(c.name, ' ', 1)), $5, $7
           from customers c left join customer_segments s on s.id = c.id
          where c.anonymized_at is null and coalesce(${contact}, '') <> '' ${consent}
            and (c.id = any($8::uuid[]) or ($9 <> '' and $9 = any(s.segments)))
         returning id`,
        [
          channel,
          kind,
          text(body.subject, 160),
          message,
          when.toISOString(),
          text(body.order, 40) || null,
          staff.id,
          ids,
          ids.length ? '' : segment,
        ],
      );
      check(rows.length, 'Bu kanalda izni ve iletişim bilgisi olan alıcı bulunamadı.');
      await audit('Mesaj kuyruğa alındı', 'message', rows[0].id, {
        kind,
        channel,
        count: rows.length,
      });
      return { queued: rows.length, skipped: Math.max(0, ids.length - rows.length) };
    },
  },
  'messages.stop': {
    need: 'messages.edit',
    writes: true,
    async run({ q, body, audit }) {
      const rows = await q(
        `update messages set status = 'stopped' where id = any($1::uuid[]) and status = 'queued' returning id`,
        [list(body.ids, 1000)],
      );
      check(rows.length, 'Bekleyen mesaj kalmadı.', 409);
      await audit('Mesaj durduruldu', 'message', rows[0].id, { count: rows.length });
      return { stopped: rows.length };
    },
  },
  'messages.retry': {
    need: 'messages.edit',
    writes: true,
    async run({ q, body, audit }) {
      const rows = await q(
        `update messages set status = 'queued', attempts = 0, last_error = '', scheduled_at = now()
          where id = any($1::uuid[]) and status = 'failed' returning id`,
        [list(body.ids, 1000)],
      );
      check(rows.length, 'Yeniden denenecek mesaj yok.', 409);
      await audit('Mesaj yeniden kuyruğa alındı', 'message', rows[0].id, { count: rows.length });
      return { queued: rows.length };
    },
  },
};

/* Sends what is due. Without a connected provider the queue is left exactly as it is, and marketing
   also waits until the İYS permission check is connected. */
export async function deliverDue(db, { send, iys } = {}, limit = 50) {
  if (!send) return { sent: 0, note: 'Gönderim sağlayıcısı bağlı değil, mesajlar bekliyor' };
  let sent = 0,
    failed = 0;
  await db.query(
    `update messages m set status = 'stopped', last_error = 'İzin yok' from customers c
      where c.id = m.customer_id and m.status = 'queued' and m.kind = 'marketing'
        and not (${marketingAllowed})`,
  );
  const due = await db.tx((q) =>
    q(
      `update messages set status = 'sending', attempts = attempts + 1
        where id in (select id from messages where status = 'queued' and scheduled_at <= now()
            and ($2 or kind <> 'marketing')
          order by kind = 'marketing', scheduled_at limit $1 for update skip locked)
       returning *`,
      [limit, !!iys],
    ),
  );
  for (const message of due) {
    try {
      if (message.kind === 'marketing' && !(await iys(message))) {
        await db.query(
          `update messages set status = 'stopped', last_error = 'İYS izni yok' where id = $1`,
          [message.id],
        );
        continue;
      }
      const result = await send(message);
      check(result?.reference, 'Sağlayıcı referans döndürmedi.');
      await db.query(
        `update messages set status = 'sent', sent_at = now(), provider_ref = $2, last_error = '' where id = $1`,
        [message.id, String(result.reference)],
      );
      sent++;
    } catch (error) {
      failed++;
      // 5, 20 and 80 minutes between attempts, then it waits for a person.
      await db.query(
        `update messages set status = case when attempts >= 4 then 'failed' else 'queued' end,
           scheduled_at = now() + (5 * power(4, attempts - 1)) * interval '1 minute', last_error = $2
          where id = $1`,
        [message.id, String(error.message).slice(0, 300)],
      );
    }
  }
  return { sent, failed, note: `${sent} gönderildi, ${failed} denenecek` };
}
