import { randomBytes } from 'node:crypto';
import {
  check,
  filters,
  json,
  kurus,
  like,
  list,
  need,
  one,
  oneOf,
  text,
  tl,
  whole,
} from './kit.mjs';
import { audience, behaviourMatches, personalTriggers } from './pricing.mjs';
import { fill } from './messages.mjs';

export const campaignKinds = {
  percent: 'Yüzde indirim',
  amount: 'Tutar indirimi',
  free_shipping: 'Ücretsiz kargo',
  bundle: 'Birlikte al',
  buy_x_pay_y: 'X al Y öde',
};
export const campaignTriggers = {
  manual: 'Herkese veya seçtiğin gruba',
  first_order: 'İlk sipariş',
  favorite: 'Favoriye ekledi, almadı',
  cart: 'Sepeti yarım bıraktı',
  inactive: '60 gündür alışveriş yok',
  views: 'Ürüne 3 kez baktı, almadı',
  loyalty: 'Sadakat',
};
export const campaignStatuses = {
  draft: 'Taslak',
  scheduled: 'Planlandı',
  active: 'Yayında',
  paused: 'Durduruldu',
  ended: 'Bitti',
};
const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const personalCode = (code) =>
  `${code}-${[...randomBytes(6)].map((byte) => letters[byte % letters.length]).join('')}`;

function read(body) {
  const kind = oneOf(body.kind, Object.keys(campaignKinds), 'Kampanya türü');
  const trigger = oneOf(body.trigger || 'manual', Object.keys(campaignTriggers), 'Koşul');
  const given = body.rules || {},
    who = body.audience || {};
  const rules = {
    products: list(given.products, 200).map((id) => text(id, 80)),
    categories: list(given.categories, 50).map((name) => text(name, 80)),
    min_total: given.min_total ? kurus(given.min_total, 'En düşük sepet') : 0,
  };
  let value = 0;
  if (kind === 'percent') value = whole(body.value, 'Yüzde', 1, 90);
  if (kind === 'amount' || kind === 'bundle') value = kurus(body.value, 'İndirim', { min: 100 });
  if (kind === 'bundle') check(rules.products.length >= 2, 'Birlikte alınacak en az 2 ürün seç.');
  if (kind === 'buy_x_pay_y') {
    rules.buy = whole(given.buy, 'Alınan adet', 2, 20);
    rules.pay = whole(given.pay, 'Ödenen adet', 1, rules.buy - 1);
  }
  const start = new Date(body.starts_at || Date.now()),
    end = new Date(body.ends_at);
  check(!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()), 'Tarihler geçerli değil.');
  check(end > start, 'Bitiş, başlangıçtan sonra olmalı.');
  const channel = oneOf(body.channel || 'none', ['none', 'email', 'sms'], 'Kanal');
  const code = need(body.code, 'Kod', 24).toLocaleUpperCase('en-US');
  check(/^[A-Z0-9_-]{3,24}$/.test(code), 'Kod 3-24 karakter; harf, rakam, - ve _ içerebilir.');
  return {
    code,
    name: need(body.name, 'Kampanya adı', 120),
    kind,
    value,
    rules: json(rules),
    audience: json({
      customer: text(who.customer, 40),
      segment: text(who.segment, 40),
      city: text(who.city, 60),
      gender: text(who.gender, 20),
      age: text(who.age, 10),
      min_orders: who.min_orders ? whole(who.min_orders, 'Sipariş sayısı') : 0,
      min_spent: who.min_spent ? kurus(who.min_spent, 'Harcama') : 0,
    }),
    trigger,
    channel,
    message: channel === 'none' ? '' : need(body.message, 'Mesaj', 1000),
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    usage_limit: body.usage_limit ? whole(body.usage_limit, 'Toplam kullanım', 1) : null,
    per_customer: whole(body.per_customer || 1, 'Kişi başı kullanım', 1, 100000),
    budget: body.budget ? kurus(body.budget, 'Bütçe', { min: 100 }) : null,
    spend: body.spend ? kurus(body.spend, 'Harcama') : 0,
  };
}

const performance = `
  select c.*, coalesce(o.orders, 0)::int as orders, coalesce(o.buyers, 0)::int as buyers,
    coalesce(o.discount, 0)::bigint as discount, coalesce(l.net, 0)::bigint as revenue,
    (coalesce(l.profit, 0) - c.spend)::bigint as profit,
    coalesce(m.members, 0)::int as members, coalesce(x.sent, 0)::int as sent, coalesce(x.waiting, 0)::int as waiting
  from campaigns c
  left join (select campaign_id, count(*) as orders, count(distinct customer_id) as buyers, sum(discount) as discount
    from orders where status not in ('cancelled', 'pending_payment') group by 1) o on o.campaign_id = c.id
  left join (select campaign_id, sum(net) as net, sum(net - vat - cost) as profit from sales_lines group by 1) l on l.campaign_id = c.id
  left join (select campaign_id, count(*) as members from campaign_members group by 1) m on m.campaign_id = c.id
  left join (select campaign_id, count(*) filter (where status in ('sent', 'delivered')) as sent,
    count(*) filter (where status = 'queued') as waiting from messages group by 1) x on x.campaign_id = c.id`;

/* Finds the people a campaign is for, gives each a personal code and queues the message for those
   who allow marketing on that channel. Running it twice adds nobody twice. */
export async function assignCampaign(q, campaign, limit = 2000) {
  const ids = await behaviourMatches(q, campaign, await audience(q, campaign.audience));
  const known = new Set(
    (await q('select customer_id from campaign_members where campaign_id = $1', [campaign.id])).map(
      (row) => row.customer_id,
    ),
  );
  let added = 0,
    queued = 0;
  for (const id of ids.filter((x) => !known.has(x)).slice(0, limit)) {
    const code = personalCode(campaign.code);
    const row = await one(
      q,
      `insert into campaign_members (campaign_id, customer_id, code) values ($1, $2, $3)
       on conflict do nothing returning code`,
      [campaign.id, id, code],
    );
    if (!row) continue;
    added++;
    if (campaign.channel === 'none') continue;
    const target = campaign.channel === 'sms' ? 'phone' : 'email';
    const person = await one(
      q,
      `select split_part(name, ' ', 1) as name, ${target} as target from customers
       where id = $1 and ${campaign.channel}_ok and coalesce(${target}, '') <> ''`,
      [id],
    );
    if (!person) continue;
    await q(
      `insert into messages (customer_id, campaign_id, channel, kind, target, subject, body)
       values ($1, $2, $3, 'marketing', $4, $5, $6)`,
      [
        id,
        campaign.id,
        campaign.channel,
        person.target,
        campaign.name,
        fill(campaign.message, { ad: person.name, kod: code }),
      ],
    );
    queued++;
  }
  return { added, queued };
}

/* Starts and ends campaigns on time, stops the ones out of budget and refreshes behaviour lists. */
export async function runCampaigns(db) {
  const started = await db.query(
    `update campaigns set status = 'active' where status = 'scheduled' and starts_at <= now() returning id`,
  );
  const ended = await db.query(
    `update campaigns set status = 'ended' where status in ('active', 'paused', 'scheduled') and ends_at < now() returning id`,
  );
  const spent = await db.query(
    `update campaigns c set status = 'paused' where status = 'active' and budget is not null
       and spend + (select coalesce(sum(discount), 0) from orders where campaign_id = c.id and status <> 'cancelled') >= budget returning id`,
  );
  let added = 0;
  const active = await db.query(
    `select * from campaigns where status = 'active' and trigger <> 'manual' and trigger <> 'first_order'`,
  );
  for (const campaign of active) added += (await db.tx((q) => assignCampaign(q, campaign))).added;
  return {
    note: `${started.length} başladı, ${ended.length} bitti, ${spent.length} bütçe doldu, ${added} kişi eklendi`,
  };
}

export const actions = {
  'campaigns.list': {
    need: 'campaigns.view',
    async run({ q, body }) {
      const f = filters();
      if (body.status) f.add('c.status = ?', body.status);
      if (text(body.search))
        f.add('(c.name ilike ? or c.code ilike ?)', ...Array(2).fill(like(body.search)));
      return {
        rows: await q(
          `${performance} ${f.sql} order by c.status = 'active' desc, c.starts_at desc`,
          f.params,
        ),
        kinds: campaignKinds,
        triggers: campaignTriggers,
        statuses: campaignStatuses,
      };
    },
  },
  'campaigns.get': {
    need: 'campaigns.view',
    async run({ q, body }) {
      const id = whole(body.id, 'Kampanya', 1);
      const campaign = await one(q, `${performance} where c.id = $1`, [id]);
      check(campaign, 'Kampanya bulunamadı.', 404);
      const days = await q(
        `select day, count(distinct order_id)::int as orders, sum(net)::bigint as net from sales_lines
         where campaign_id = $1 group by 1 order by 1`,
        [id],
      );
      const products = await q(
        `select product_id as id, name, sum(kept)::int as sold, sum(net)::bigint as net, sum(net - vat - cost)::bigint as profit
         from sales_lines where campaign_id = $1 group by 1, 2 order by 4 desc limit 10`,
        [id],
      );
      return { campaign, days, products };
    },
  },
  'campaigns.preview': {
    need: 'campaigns.view',
    async run({ q, body }) {
      const data = read({
        code: 'ONIZLEME',
        name: 'Önizleme',
        ends_at: '2099-01-01',
        message: '-',
        value: 1,
        ...body,
      });
      const campaign = {
        ...data,
        rules: JSON.parse(data.rules),
        audience: JSON.parse(data.audience),
      };
      const ids = await behaviourMatches(q, campaign, await audience(q, campaign.audience));
      const reach = await one(
        q,
        `select count(*) filter (where email_ok and email is not null)::int as email, count(*) filter (where sms_ok and phone is not null)::int as sms
         from customers where id = any($1::uuid[])`,
        [ids],
      );
      return { people: ids.length, ...reach };
    },
  },
  'campaigns.save': {
    need: 'campaigns.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const data = read(body);
      const id = body.id ? whole(body.id, 'Kampanya', 1) : null;
      const before = id && (await one(q, 'select * from campaigns where id = $1 for update', [id]));
      if (id) {
        check(before, 'Kampanya bulunamadı.', 404);
        check(before.status !== 'ended', 'Biten kampanya değiştirilemez, kopyasını oluştur.', 409);
        const used = await one(q, 'select count(*)::int as n from orders where campaign_id = $1', [
          id,
        ]);
        check(
          !used.n ||
            (data.code === before.code && data.kind === before.kind && data.value === before.value),
          'Kullanılmış kampanyanın kodu, türü ve indirimi değişmez. Kopyasını oluştur.',
          409,
        );
      }
      check(
        !(await one(
          q,
          'select 1 from campaigns where code = $1 and id is distinct from $2::bigint',
          [data.code, id],
        )),
        'Bu kod başka bir kampanyada.',
      );
      const products = JSON.parse(data.rules).products;
      const found = await one(
        q,
        'select count(*)::int as n from products where id = any($1::text[])',
        [products],
      );
      check(found.n === new Set(products).size, 'Seçilen ürünlerden biri bulunamadı.');
      const keys = Object.keys(data),
        values = Object.values(data);
      const row = id
        ? await one(
            q,
            `update campaigns set ${keys.map((key, i) => `${key} = $${i + 2}`).join(', ')} where id = $1 returning id`,
            [id, ...values],
          )
        : await one(
            q,
            `insert into campaigns (${keys.join(', ')}, staff_id) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) returning id`,
            [...values, staff.id],
          );
      await audit(
        id ? 'Kampanya güncellendi' : 'Kampanya oluşturuldu',
        'campaign',
        String(row.id),
        { code: data.code, value: data.kind === 'percent' ? `%${data.value}` : tl(data.value) },
      );
      return row;
    },
  },
  'campaigns.status': {
    need: 'campaigns.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = whole(body.id, 'Kampanya', 1);
      const row = await one(q, 'select * from campaigns where id = $1 for update', [id]);
      check(row, 'Kampanya bulunamadı.', 404);
      const from = {
        active: ['draft', 'paused', 'scheduled'],
        paused: ['active', 'scheduled'],
        ended: ['draft', 'active', 'paused', 'scheduled'],
      };
      const to = oneOf(body.to, Object.keys(from), 'Durum');
      check(from[to].includes(row.status), `Kampanya şu an: ${campaignStatuses[row.status]}.`, 409);
      let status = to;
      let result = {};
      if (to === 'active') {
        check(new Date(row.ends_at) > new Date(), 'Bitiş tarihi geçmiş.');
        if (new Date(row.starts_at) > new Date()) status = 'scheduled';
        const personal =
          personalTriggers.includes(row.trigger) ||
          (row.trigger === 'manual' &&
            Object.values(row.audience).some(Boolean) &&
            row.channel !== 'none');
        if (status === 'active' && personal) result = await assignCampaign(q, row);
      }
      await q('update campaigns set status = $2 where id = $1', [id, status]);
      if (to !== 'active')
        await q(
          `update messages set status = 'stopped', last_error = 'Kampanya durduruldu' where campaign_id = $1 and status = 'queued'`,
          [id],
        );
      await audit('Kampanya durumu', 'campaign', String(id), { status, ...result });
      return { status, ...result };
    },
  },
};
