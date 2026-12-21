import { check, json, list, need, one, oneOf, text } from './kit.mjs';
import { hash, hashPassword, token, verifyPassword } from './security.mjs';
import { quote } from './pricing.mjs';
import { cancelLines, lockOrder, placeOrder, recordPayment } from './orders.mjs';
import { openReturn } from './returns.mjs';
import { setConsent } from './customers.mjs';
import { checkPassword } from './staff.mjs';
import { returnReasons } from '../lib/order-lifecycle.mjs';
import { phoneInput, validPhone } from '../lib/contact-validation.mjs';

/* Everything the storefront can do. Customers are known only by their session cookie, and prices,
   discounts, stock and ownership are always decided here. */
const paymentMethods = ['Kredi Kartı', 'iyzico', 'PayTR', 'GarantiPay'];
const publicStatus = {
  pending_payment: 'pending',
  paid: 'received',
  to_prepare: 'received',
  preparing: 'preparing',
  ready_to_ship: 'preparing',
  shipped: 'shipped',
  delivered: 'delivered',
  cancelled: 'cancelled',
};

export async function findCustomer(db, key) {
  if (!key) return null;
  return (
    (await one(
      db.query,
      `select c.* from customer_sessions s join customers c on c.id = s.customer_id
       where s.token_hash = $1 and s.expires_at > now() and c.anonymized_at is null`,
      [hash(key)],
    )) || null
  );
}

async function catalogue(q) {
  const rows = await q(
    `select p.*, (select json_agg(json_build_object('color', v.color, 'hex', v.color_hex, 'size', v.size) order by v.id)
       from variants v where v.product_id = p.id and v.active) as variants,
       (select json_agg(json_build_object('color', i.color, 'url', i.url) order by i.position)
         from product_images i where i.product_id = p.id) as photos
     from products p where p.status = 'active' order by p.sort, p.id`,
  );
  return rows
    .filter((row) => row.variants?.length && row.image)
    .map((row) => ({ ...row, sizes: [...new Set(row.variants.map((v) => v.size))] }))
    .map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      price: row.price / 100,
      ...(row.compare_price > row.price ? { oldPrice: row.compare_price / 100 } : {}),
      image: row.image,
      colors: [
        ...new Map(row.variants.map((v) => [v.color, { name: v.color, hex: v.hex }])).values(),
      ].map((color) => {
        const sizes = row.variants.filter((v) => v.color === color.name).map((v) => v.size);
        const gallery = (row.photos || []).filter((x) => x.color === color.name).map((x) => x.url);
        return {
          ...color,
          ...(gallery.length ? { gallery } : {}),
          ...(sizes.length < row.sizes.length ? { sizes } : {}),
        };
      }),
      sizes: row.sizes,
      ...(row.tag ? { tag: row.tag } : {}),
      description: row.description,
      ...(row.groups.length ? { groups: row.groups } : {}),
    }));
}
const catalogueVersion = async (q) =>
  (
    await one(
      q,
      `select md5(concat(max(updated_at), count(*), (select concat(count(*) filter (where active), max(id)) from variants))) as v from products where status = 'active'`,
    )
  ).v;

/* Only the items that cannot be bought in the usual quantity. Open pages ask every few seconds, so the
   list is sent again only when it differs from the one the page already has. */
async function limits(q, known) {
  const row = await one(
    q,
    `with free as (
       select v.id as variant, v.product_id as id, v.size, v.color,
         coalesce(sum(s.on_hand - s.reserved) filter (where w.sellable and w.active), 0)::int as free
       from variants v join products p on p.id = v.product_id and p.status = 'active'
       left join stock s on s.variant_id = v.id left join warehouses w on w.id = s.warehouse_id
       where v.active group by v.id having coalesce(sum(s.on_hand - s.reserved) filter (where w.sellable and w.active), 0) < 10
     ), mark as (select md5(coalesce(string_agg(variant || ':' || free, ',' order by variant), '')) as stock from free)
     select stock, case when stock = $1 then null else
       (select coalesce(json_agg(json_build_object('id', id, 'size', size, 'color', color, 'free', free)), '[]') from free) end as limits
     from mark`,
    [text(known, 40)],
  );
  return row.limits ? row : { stock: row.stock };
}

export async function customerOrders(q, customer, id = null) {
  const orders = await q(
    `select o.* from orders o where o.customer_id = $1 and ($2::text is null or o.id = $2) order by o.placed_at desc limit 50`,
    [customer, id],
  );
  if (!orders.length) return [];
  const ids = orders.map((order) => order.id);
  const [lines, shipments, returns] = await Promise.all([
    q(
      `select l.*, p.image, p.category, p.description, v.color_hex as hex,
       (select json_agg(i.url order by i.position) from product_images i where i.product_id = l.product_id and i.color = l.color) as photos
     from order_lines l
     join products p on p.id = l.product_id join variants v on v.id = l.variant_id
     where l.order_id = any($1::text[]) order by l.id`,
      [ids],
    ),
    q(
      `select s.order_id, s.tracking, k.name from shipments s join carriers k on k.id = s.carrier_id
     where s.order_id = any($1::text[]) and s.direction = 'out' order by s.id`,
      [ids],
    ),
    q(
      `select r.*, (select json_agg(json_build_object('line', x.order_line_id, 'qty', x.qty)) from return_lines x where x.return_id = r.id) as items
     from returns r where r.order_id = any($1::text[]) order by r.requested_at`,
      [ids],
    ),
  ]);
  return orders.map((order) => {
    const own = lines.filter((line) => line.order_id === order.id);
    const row = (line, quantity) => ({
      id: line.product_id,
      size: line.size,
      color: line.color,
      quantity,
    });
    const cargo = shipments.filter((s) => s.order_id === order.id).at(-1);
    return {
      id: order.id,
      date: new Date(order.placed_at).toISOString(),
      status: publicStatus[order.status],
      rows: own.map((line) => row(line, line.qty)),
      cancelledRows: own.filter((line) => line.cancelled).map((line) => row(line, line.cancelled)),
      snapshot: [...new Set(own.map((line) => line.product_id))].map((id) => {
        const same = own.filter((line) => line.product_id === id);
        const { name, unit_price, list_price, image, category, description } = same[0];
        return {
          id,
          name,
          category,
          image: same[0].photos?.[0] || image,
          description,
          price: unit_price / 100,
          ...(list_price > unit_price ? { oldPrice: list_price / 100 } : {}),
          colors: [
            ...new Map(
              same.map((x) => [
                x.color,
                { name: x.color, hex: x.hex, ...(x.photos ? { gallery: x.photos } : {}) },
              ]),
            ).values(),
          ],
          sizes: [...new Set(same.map((line) => line.size))],
        };
      }),
      coupon: order.coupon,
      discount: order.discount / 100,
      fee: order.shipping_fee / 100,
      remaining: (order.total - order.cancelled_total - order.refunded_total) / 100,
      paymentMethod: order.payment_method,
      deliveryAddress: order.delivery,
      billingAddress: order.billing,
      ...(cargo ? { shipment: { carrier: cargo.name, trackingNumber: cargo.tracking } } : {}),
      returnRequests: returns
        .filter((r) => r.order_id === order.id)
        .map((r) => ({
          id: r.id,
          status: r.status,
          reason: r.reason,
          category: returnReasons.find((x) => x.label === r.reason)?.key,
          description: r.description,
          requestedAt: new Date(r.requested_at).toISOString(),
          items: (r.items || []).map((item) =>
            row(
              own.find((line) => line.id === item.line),
              item.qty,
            ),
          ),
        })),
    };
  });
}
async function pickLines(q, order, items) {
  const lines = await q('select id, product_id, size, color from order_lines where order_id = $1', [
    order.id,
  ]);
  return list(items, 50).map((item) => {
    const line = lines.find(
      (l) => l.product_id === item.id && l.size === item.size && l.color === item.color,
    );
    check(line, 'Ürün bu siparişte yok.');
    return { line: line.id, qty: item.quantity };
  });
}
async function ownOrder(q, customer, id) {
  check(customer, 'Önce giriş yap.', 401);
  const order = await lockOrder(q, id);
  check(order.customer_id === customer.id, 'Sipariş bulunamadı.', 404);
  return order;
}

const account = (customer) => ({
  profile: {
    ...customer.profile,
    name: customer.profile.name || customer.name.split(' ').slice(0, -1).join(' ') || customer.name,
    surname:
      customer.profile.surname ||
      (customer.name.includes(' ') ? customer.name.split(' ').at(-1) : ''),
    email: customer.email || '',
    phone: customer.phone || '',
  },
  addresses: customer.addresses,
  favorites: customer.favorites,
  favoriteColors: customer.favorite_colors || {},
});
async function openSession(q, customer, visitor, remember) {
  const key = token();
  await q(
    `insert into customer_sessions (token_hash, customer_id, expires_at) values ($1, $2, now() + $3 * interval '1 day')`,
    [hash(key), customer.id, remember ? 30 : 1],
  );
  await q(
    'update customers set failed_logins = 0, locked_until = null, seen_at = now() where id = $1',
    [customer.id],
  );
  if (customer.analysis_ok)
    await q(
      `insert into visitors (id, customer_id, analysis_ok) values ($1, $2, true) on conflict (id) do update set customer_id = $2, analysis_ok = true, seen_at = now()`,
      [visitor, customer.id],
    );
  return { session: key, remember: !!remember, ...account(customer) };
}

const eventTypes = [
  'visit',
  'view',
  'dwell',
  'favorite',
  'unfavorite',
  'cart',
  'uncart',
  'checkout',
  'search',
  'category',
  'filter',
];
async function saveEvents(q, { customer, visitor, device }, body, allowedNow) {
  if (!allowedNow) return {};
  const known = new Set((await q('select id from products')).map((row) => row.id));
  const events = list(body.events, 40).filter((event) => eventTypes.includes(event?.type));
  await q(
    `insert into visitors (id, customer_id, analysis_ok) values ($1, $2, true) on conflict (id) do update set seen_at = now(), customer_id = coalesce($2, visitors.customer_id)`,
    [visitor, customer?.id || null],
  );
  for (const event of events)
    await q(
      `insert into events (visitor_id, customer_id, session_id, type, product_id, from_product_id, color, size, value, results, seconds, source, device)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        visitor,
        customer?.id || null,
        text(body.session, 60),
        event.type,
        known.has(event.product) ? event.product : null,
        known.has(event.from) ? event.from : null,
        text(event.color, 60),
        text(event.size, 40),
        cleanTerm(event.value),
        Number.isInteger(event.results) && event.results >= 0
          ? Math.min(event.results, 10000)
          : null,
        Number.isFinite(event.seconds)
          ? Math.max(0, Math.min(3600, Math.round(event.seconds)))
          : null,
        text(body.source, 40),
        device,
      ],
    );
  return {};
}
/* People sometimes type an address or a phone number into search. Those never reach the records. */
export const cleanTerm = (value) => {
  const term = text(value, 80);
  return /\S+@\S+|\d{7,}/.test(term.replace(/[\s()-]/g, '')) ? '' : term;
};

export const shopActions = {
  mine: {
    async run({ q, body, customer, visitor, mode }) {
      const [version, guest, stock, orders, fresh] = await Promise.all([
        catalogueVersion(q),
        customer ? null : one(q, 'select analysis_ok from visitors where id = $1', [visitor]),
        limits(q, body.stock),
        customer ? customerOrders(q, customer.id) : [],
        /* A page that has no catalogue yet always needs it, so it is fetched alongside. */
        body.version ? null : catalogue(q),
      ]);
      return {
        signed: !!customer,
        sample: mode !== 'live',
        ...(customer ? account(customer) : {}),
        prefs: customer
          ? { analysis: customer.analysis_ok, emailOpt: customer.email_ok, smsOpt: customer.sms_ok }
          : { analysis: !!guest?.analysis_ok, emailOpt: false, smsOpt: false },
        ...stock,
        orders,
        version,
        ...(body.version === version ? {} : { products: fresh || (await catalogue(q)) }),
      };
    },
  },
  quote: {
    async run({ q, body, customer }) {
      const price = await quote(q, {
        rows: body.rows,
        coupon: body.coupon,
        customer: customer?.id || null,
      });
      return {
        coupon: price.coupon,
        subtotal: price.subtotal / 100,
        discount: price.discount / 100,
        fee: price.fee / 100,
        total: price.total / 100,
      };
    },
  },
  events: {
    writes: true,
    async run(context) {
      const { q, customer, visitor, body } = context;
      const guest = customer
        ? null
        : await one(q, 'select analysis_ok from visitors where id = $1', [visitor]);
      return saveEvents(q, context, body, customer ? customer.analysis_ok : guest?.analysis_ok);
    },
  },
  cart: {
    writes: true,
    async run({ q, body, customer, visitor }) {
      const guest = customer
        ? null
        : await one(q, 'select analysis_ok from visitors where id = $1', [visitor]);
      if (!(customer ? customer.analysis_ok : guest?.analysis_ok)) return {};
      const rows = list(body.rows, 50);
      if (!rows.length) return (await q('delete from carts where visitor_id = $1', [visitor]), {});
      const price = await quote(q, { rows });
      await q(
        `insert into carts (visitor_id, customer_id, items, total, step) values ($1, $2, $3::jsonb, $4, $5)
         on conflict (visitor_id) do update set customer_id = $2, items = $3::jsonb, total = $4, step = $5, updated_at = now()`,
        [
          visitor,
          customer?.id || null,
          json(price.lines.map((l) => ({ id: l.product_id, variant: l.variant_id, qty: l.qty }))),
          price.total,
          body.step === 'checkout' ? 'checkout' : 'cart',
        ],
      );
      return {};
    },
  },
  prefs: {
    writes: true,
    async run({ q, body, customer, visitor, texts }) {
      const version = texts.consent || '';
      if (!customer) {
        check(!body.emailOpt && !body.smsOpt, 'E-posta ve SMS izni vermek için önce giriş yap.');
        const before = await one(q, 'select analysis_ok from visitors where id = $1', [visitor]);
        if (!!before?.analysis_ok !== !!body.analysis) {
          await q(
            `insert into visitors (id, analysis_ok) values ($1, $2) on conflict (id) do update set analysis_ok = $2, seen_at = now()`,
            [visitor, !!body.analysis],
          );
          await q(
            `insert into consents (visitor_id, purpose, granted, text_version, source, iys_status) values ($1, 'analysis', $2, $3, 'Mağaza', 'not_required')`,
            [visitor, !!body.analysis, version],
          );
          if (!body.analysis) {
            await q('delete from events where visitor_id = $1', [visitor]);
            await q('delete from carts where visitor_id = $1', [visitor]);
          }
        }
        return {};
      }
      check(!body.smsOpt || customer.phone, 'SMS izni için önce telefon numaranı kaydet.');
      for (const [purpose, value] of [
        ['analysis', body.analysis],
        ['email', body.emailOpt],
        ['sms', body.smsOpt],
      ])
        if (typeof value === 'boolean')
          await setConsent(q, customer.id, purpose, value, {
            source: 'Mağaza',
            version: purpose === 'analysis' ? version : texts.marketing || '',
          });
      if (body.analysis)
        await q(
          `insert into visitors (id, customer_id, analysis_ok) values ($1, $2, true) on conflict (id) do update set customer_id = $2, analysis_ok = true`,
          [visitor, customer.id],
        );
      return {};
    },
  },
  profile: {
    writes: true,
    async run({ q, body, customer }) {
      check(customer, 'Önce giriş yap.', 401);
      const p = body.profile || {};
      const phone = phoneInput(p.phone) || null;
      check(!phone || validPhone(phone), 'Telefon numaranı ülke kodu olmadan 10 rakam olarak gir.');
      const birthday = /^\d{4}-\d{2}-\d{2}$/.test(p.birthday || '') ? p.birthday : '';
      const year = birthday ? Number(birthday.slice(0, 4)) : null;
      const name = `${text(p.name, 80)} ${text(p.surname, 80)}`.trim();
      await q(
        `update customers set name = coalesce(nullif($2, ''), name), phone = $3, gender = $4, birth_year = $5, profile = $6::jsonb where id = $1`,
        [
          customer.id,
          name,
          phone,
          ['Kadın', 'Erkek'].includes(p.gender) ? p.gender : '',
          year >= 1900 && year <= new Date().getFullYear() ? year : null,
          json({
            name: text(p.name, 80),
            surname: text(p.surname, 80),
            birthday,
            gender: text(p.gender, 30),
          }),
        ],
      );
      // A changed number has not been confirmed for marketing, so that consent ends with the old one.
      if (phone !== customer.phone && customer.sms_ok)
        await setConsent(q, customer.id, 'sms', false, { source: 'Telefon değişti' });
      return {};
    },
  },
  keep: {
    writes: true,
    async run({ q, body, customer }) {
      if (!customer) return {};
      if (Array.isArray(body.addresses)) {
        const value = json(body.addresses.slice(0, 20));
        check(value.length < 20000, 'Adres bilgisi çok uzun.');
        const first = body.addresses[0];
        await q(
          `update customers set addresses = $2::jsonb, city = coalesce(nullif($3, ''), city), district = coalesce(nullif($4, ''), district) where id = $1`,
          [customer.id, value, text(first?.city, 60), text(first?.district, 60)],
        );
      }
      if (Array.isArray(body.favorites))
        await q(
          `update customers set favorites = (select coalesce(array_agg(id), '{}') from products where id = any($2::text[])) where id = $1`,
          [customer.id, body.favorites.slice(0, 300).map(String)],
        );
      const colors = body.favoriteColors;
      if (colors && typeof colors === 'object' && !Array.isArray(colors))
        await q(
          `update customers c set favorite_colors = (select jsonb_object_agg(x.key, x.value) from jsonb_each_text($2::jsonb) x
             where x.key = any(c.favorites) and exists (select 1 from variants v where v.product_id = x.key and v.color = x.value)) where id = $1`,
          [customer.id, json(Object.fromEntries(Object.entries(colors).slice(0, 300)))],
        );
      return {};
    },
  },
  register: {
    writes: true,
    limited: true,
    async run({ q, body, visitor, texts }) {
      const email = need(body.email, 'E-posta', 254).toLowerCase();
      check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'E-posta geçerli değil.');
      const first = need(body.name, 'Ad', 80);
      const last = text(body.surname, 80);
      const password = await hashPassword(checkPassword(body.password));
      const phone = phoneInput(body.phone);
      check(validPhone(phone), 'Telefon numaranı ülke kodu olmadan 10 rakam olarak gir.');
      const created = await one(
        q,
        `insert into customers (name, email, phone, profile, password_hash, source) values ($1, $2, $3, $4::jsonb, $5, $6) on conflict do nothing returning *`,
        [
          `${first} ${last}`.trim(),
          email,
          phone,
          json({ name: first, surname: last, birthday: '', gender: '' }),
          password,
          text(body.source, 40),
        ],
      );
      check(created, 'Bu bilgilerle hesap açılamadı. Hesabın varsa giriş yapmayı dene.');
      /* Every permission ticked on the form is recorded like any later change, with its text version. */
      for (const [purpose, wanted] of [
        ['email', body.emailOpt],
        ['sms', body.smsOpt],
        ['analysis', body.analysis],
      ])
        if (wanted === true)
          await setConsent(q, created.id, purpose, true, {
            source: 'Kayıt',
            version: purpose === 'analysis' ? texts.consent || '' : texts.marketing || '',
          });
      const row = await one(q, 'select * from customers where id = $1', [created.id]);
      return openSession(q, row, visitor, body.remember);
    },
  },
  login: {
    limited: true,
    async run({ db, body, visitor }) {
      const email = text(body.email, 254).toLowerCase();
      const row = await one(
        db.query,
        `select *, locked_until > now() as locked from customers where lower(email) = $1 and anonymized_at is null`,
        [email],
      );
      const right = await verifyPassword(
        String(body.password || '').slice(0, 200),
        row?.password_hash,
      );
      if (!row || row.locked || !right) {
        if (row && !row.locked)
          await db.query(
            `update customers set failed_logins = failed_logins + 1, locked_until = case when failed_logins + 1 >= 10 then now() + interval '15 minutes' end where id = $1`,
            [row.id],
          );
        check(false, 'E-posta veya şifre hatalı.', 401);
      }
      return db.tx((q) => openSession(q, row, visitor, body.remember));
    },
  },
  logout: {
    writes: true,
    async run({ q, session }) {
      if (session) await q('delete from customer_sessions where token_hash = $1', [hash(session)]);
      return { closed: true };
    },
  },
  checkout: {
    writes: true,
    async run({ q, body, customer, visitor, device, mode, texts }) {
      check(customer, 'Siparişi tamamlamak için giriş yap.', 401);
      const to = body.delivery || {};
      const delivery = {
        name: need(to.name, 'Alıcı adı', 100),
        phone: need(to.phone, 'Telefon', 30),
        city: need(to.city, 'İl', 60),
        district: need(to.district, 'İlçe', 60),
        neighborhood: text(to.neighborhood, 150),
        addressType: to.addressType === 'corporate' ? 'corporate' : 'individual',
        address: need(to.address, 'Adres', 500),
      };
      const made = await placeOrder(q, {
        customer: customer.id,
        rows: body.rows,
        coupon: body.coupon,
        expectedTotal: Number.isFinite(body.total) ? Math.round(body.total * 100) : undefined,
        delivery,
        billing: text(body.billing, 800),
        note: body.note,
        email: customer.email || '',
        paymentMethod: oneOf(body.paymentMethod, paymentMethods, 'Ödeme yöntemi'),
        source: text(body.source, 40),
        device,
        visitor: customer.analysis_ok ? visitor : null,
        contractVersion: texts.contract || '',
        clientKey: need(body.key, 'Sipariş anahtarı', 80),
      });
      if (!made.repeated) {
        // Sample data is paid with a clearly marked test payment. Real orders wait for a real one.
        if (mode !== 'live') {
          const tax = (await one(q, `select value from settings where key = 'tax'`))?.value || {};
          const order = await lockOrder(q, made.id);
          await recordPayment(q, order, {
            provider: 'test',
            amount: order.total,
            fee: Math.round((order.total * (tax.commission || 0)) / 100),
            reference: made.id,
            test: true,
          });
        }
        if (customer.analysis_ok)
          await q(
            `insert into events (visitor_id, customer_id, session_id, type, value, source, device) values ($1, $2, $3, 'order', $4, $5, $6)`,
            [visitor, customer.id, text(body.session, 60), made.id, text(body.source, 40), device],
          );
        await q('delete from carts where visitor_id = $1 or customer_id = $2', [
          visitor,
          customer.id,
        ]);
      }
      return (await customerOrders(q, customer.id, made.id))[0];
    },
  },
  cancel: {
    writes: true,
    async run({ q, body, customer }) {
      const order = await ownOrder(q, customer, body.id);
      check(
        ['pending_payment', 'paid', 'to_prepare'].includes(order.status),
        'Hazırlanmaya başlanan sipariş buradan iptal edilemez.',
        409,
      );
      await cancelLines(q, order, await pickLines(q, order, body.items), {
        reason: 'Müşteri iptali',
      });
      return (await customerOrders(q, customer.id, order.id))[0];
    },
  },
  return: {
    writes: true,
    async run({ q, body, customer }) {
      const order = await ownOrder(q, customer, body.id);
      const reason = returnReasons.find((item) => item.key === body.selection?.category);
      check(reason, 'İade nedeni seç.');
      if (order.status === 'delivered') {
        const rules =
          (await one(q, `select value from settings where key = 'returns'`))?.value || {};
        const days = Math.max(14, rules.days || 14);
        const done = await one(
          q,
          `select max(at) < now() - $2::int * interval '1 day' as late from order_history where order_id = $1 and status = 'delivered'`,
          [order.id, days],
        );
        check(
          !done.late,
          `Teslimden sonraki ${days} günlük iade süresi doldu. Destek hattına yazabilirsin.`,
          409,
        );
      }
      await openReturn(q, order, {
        lines: await pickLines(q, order, body.selection.items),
        reason: reason.label,
        description: body.selection.description,
      });
      return (await customerOrders(q, customer.id, order.id))[0];
    },
  },
};
