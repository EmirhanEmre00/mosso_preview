import { randomUUID } from 'node:crypto';
import { ensureBase } from './base.mjs';
import { allocate, check, json } from './kit.mjs';
import { regions } from './analytics.mjs';
import { rollup } from './jobs.mjs';
import { returnReasons } from '../lib/order-lifecycle.mjs';

/* Invented records for trying the panel. They are refused on the live schema, every customer carries
   the tag "Örnek", every payment is marked as a test and every address ends with example.com. */
const DAY = 86_400_000,
  HOUR = 3_600_000;
const women =
  'Elif,Zeynep,Ayşe,Merve,Selin,Derya,Esra,Büşra,Gizem,Ece,Naz,Defne,Melis,İrem,Tuğçe,Sude,Yağmur,Ceren,Hande,Pınar,Sevgi,Nur,Aslı,Burcu,Dilara,Ebru,Fatma,Gül,Hatice,Kübra'.split(
    ',',
  );
const men = 'Ahmet,Mert,Can,Burak,Emre,Kaan,Onur,Serkan'.split(',');
const surnames =
  'Yılmaz,Kaya,Demir,Çelik,Şahin,Yıldız,Aydın,Özdemir,Arslan,Doğan,Kılıç,Aslan,Çetin,Kara,Koç,Kurt,Özkan,Şimşek,Polat,Korkmaz,Aksoy,Güneş,Acar,Tekin,Bulut'.split(
    ',',
  );
const cityWeight = {
  İstanbul: 60,
  Ankara: 22,
  İzmir: 20,
  Bursa: 12,
  Antalya: 11,
  Kocaeli: 8,
  Sakarya: 8,
  Konya: 7,
  Adana: 7,
  Gaziantep: 6,
  Mersin: 5,
  Kayseri: 5,
  Eskişehir: 5,
  Samsun: 4,
  Trabzon: 4,
  Diyarbakır: 4,
  Muğla: 4,
};
const season = {
  'Deri Ceket': [1.2, 1.2, 1.5, 1.1, 0.5, 0.2, 0.1, 0.3, 1.3, 1.9, 1.8, 1.4],
  Kaban: [2.2, 1.7, 0.9, 0.4, 0.1, 0.05, 0.05, 0.1, 0.5, 1.5, 2.4, 2.6],
  'Triko & Hırka': [1.8, 1.5, 1.1, 0.7, 0.4, 0.2, 0.2, 0.3, 0.9, 1.6, 2, 2],
  Sweatshirt: [1.5, 1.3, 1.1, 0.9, 0.6, 0.3, 0.3, 0.4, 1, 1.5, 1.7, 1.6],
  Şort: [0.1, 0.1, 0.3, 0.8, 1.6, 2.4, 2.6, 2.1, 0.9, 0.3, 0.1, 0.1],
  'Askılı Üst': [0.3, 0.3, 0.5, 1, 1.6, 2.1, 2.2, 1.8, 1, 0.5, 0.3, 0.3],
  Crop: [0.5, 0.5, 0.8, 1.2, 1.6, 1.9, 1.9, 1.6, 1, 0.6, 0.5, 0.5],
  'Kot Ceket': [0.5, 0.7, 1.4, 1.9, 1.4, 0.6, 0.4, 0.6, 1.5, 1.7, 1, 0.6],
};
const sizeWeight = { XS: 0.6, S: 1.2, M: 1.7, L: 1.4, XL: 0.8 };
const sources = [
  ['Instagram', 38],
  ['Google', 22],
  ['Doğrudan', 20],
  ['TikTok', 9],
  ['E-posta', 5],
  ['Facebook', 4],
  ['Öneri', 2],
];
const carriers = [
  [
    'yurtici',
    'Yurtiçi Kargo',
    'https://www.yurticikargo.com/tr/online-servisler/gonderi-sorgula?code={takip}',
    7400,
    1,
    950,
    7900,
    3,
    42,
  ],
  [
    'aras',
    'Aras Kargo',
    'https://www.araskargo.com.tr/kargo-takip/{takip}',
    6900,
    1,
    900,
    7500,
    3,
    30,
  ],
  [
    'mng',
    'DHL eCommerce',
    'https://www.dhlecommerce.com.tr/gonderitakip?code={takip}',
    6500,
    1,
    880,
    7200,
    4,
    18,
  ],
  [
    'ptt',
    'PTT Kargo',
    'https://gonderitakip.ptt.gov.tr/Track/Verify?q={takip}',
    5600,
    1,
    700,
    6100,
    5,
    10,
  ],
];

function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (min, max) => min + next() * (max - min);
  const int = (min, max) => Math.floor(between(min, max + 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const weighted = (pairs) => {
    let left = next() * pairs.reduce((sum, [, w]) => sum + w, 0);
    for (const [value, weight] of pairs) if ((left -= weight) <= 0) return value;
    return pairs[0][0];
  };
  return { next, between, int, pick, weighted, chance: (p) => next() < p };
}

async function insert(q, table, rows) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]).join(', ');
  for (let i = 0; i < rows.length; i += 1500)
    await q(
      `insert into ${table} (${columns}) overriding system value select ${columns} from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
      [json(rows.slice(i, i + 1500))],
    );
}

export async function seedDemo(db, { days = 420, scale = 1, seed = 2026 } = {}) {
  check(db.mode !== 'live', 'Örnek veri canlı mağazaya yazılamaz.');
  await ensureBase(db);
  if ((await db.query('select 1 from orders limit 1')).length) return false;
  const r = random(seed);
  const now = Date.now(),
    start = now - days * DAY;
  const iso = (time) => new Date(time).toISOString();
  const date = (time) =>
    new Date(time).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  const dayStart = (time) => Math.floor((time + 3 * HOUR) / DAY) * DAY - 3 * HOUR;
  const at = (time, from, to) => dayStart(time) + r.between(from, to) * HOUR;

  const products = await db.query('select * from products order by sort');
  const variants = await db.query('select * from variants order by id');
  const rows = Object.fromEntries(
    'suppliers,supplier_prices,purchase_orders,purchase_lines,goods_receipts,goods_receipt_lines,supplier_ledger,customers,visitors,consents,campaigns,campaign_members,orders,order_lines,order_history,payments,shipments,shipment_events,returns,return_lines,expenses,invoices,messages,stock_moves,events,daily_product_stats,carts,privacy_requests,customer_notes'
      .split(',')
      .map((name) => [name, []]),
  );
  const ids = {};
  const id = (name) => (ids[name] = (ids[name] || 0) + 1);

  /* Products get a popularity, and a few get the problems the insight page should find. */
  products.forEach((p, i) => {
    p.weight = [2.6, 2.2, 1.9, 1.6, 1.4, 1.2, 1, 0.9, 0.7, 0.5][(i * 7) % 10];
    p.returns = 0.1 + r.next() * 0.08;
    p.views = 1;
    p.likes = 1;
    p.cost = Math.round((p.price * r.between(0.32, 0.44)) / 100) * 100;
    p.parts = variants.filter((v) => v.product_id === p.id);
  });
  Object.assign(products[2], { views: 2.8, weight: 0.5 });
  Object.assign(products[7], { likes: 4.5, weight: 0.4 });
  Object.assign(products[10], { returns: 0.42, weight: 1.8 });
  Object.assign(products[4], { weight: 2.4, starved: true });
  const product = new Map(products.map((p) => [p.id, p]));
  const pickProduct = (month, view = false) =>
    product.get(
      r.weighted(
        products.map((p) => [
          p.id,
          p.weight * (view ? p.views : 1) * (season[p.category]?.[month] ?? 1),
        ]),
      ),
    );
  const pickVariant = (p, free) => {
    const open = p.parts.filter((v) => !free || free(v) > 0);
    return open.length
      ? r.weighted(open.map((v, i) => [v, (sizeWeight[v.size] || 1) * (i < 10 ? 1.4 : 0.8)]))
      : null;
  };

  const supplierNames = [
    ['Örnek Tekstil A', 'Merter, İstanbul', 12, 30, 5],
    ['Örnek Triko B', 'Güngören, İstanbul', 18, 45, 4],
    ['Örnek Konfeksiyon C', 'Osmangazi, Bursa', 15, 30, 4],
    ['Örnek Denim D', 'Çorlu, Tekirdağ', 21, 60, 3],
    ['Örnek Aksesuar E', 'Buldan, Denizli', 10, 15, 5],
  ];
  supplierNames.forEach(([name, address, lead, pay, score], i) =>
    rows.suppliers.push({
      id: id('suppliers'),
      name,
      contact: 'Örnek yetkili',
      phone: `0212000000${i}`,
      email: `tedarik${i + 1}@example.com`,
      address,
      lead_days: lead,
      payment_days: pay,
      quality_score: score,
      note: 'Örnek kayıt',
      created_at: iso(start),
    }),
  );
  const supplierOf = (p) =>
    /Triko|Sweat/.test(p.category)
      ? 2
      : /Pantolon|Kot|Şort|Etek/.test(p.category)
        ? 4
        : /Şal/.test(p.category)
          ? 5
          : /Elbise|Takım|Blazer|Kaban|Ceket/.test(p.category)
            ? 3
            : 1;
  for (const p of products)
    for (const [when, factor] of [
      [start, 0.9],
      [start + days * DAY * 0.5, 0.96],
      [now - 60 * DAY, 1],
    ])
      rows.supplier_prices.push({
        id: id('supplier_prices'),
        supplier_id: supplierOf(p),
        product_id: p.id,
        unit_cost: Math.round((p.cost * factor) / 100) * 100,
        at: iso(when),
      });

  /* Customers */
  const cities = Object.values(regions)
    .flat()
    .map((city) => [city, cityWeight[city] || 1]);
  const people = [];
  const total = Math.round(950 * scale);
  for (let i = 0; i < total; i++) {
    const man = r.chance(0.07);
    const first = r.pick(man ? men : women),
      last = r.pick(surnames),
      city = r.weighted(cities);
    const created = start + Math.pow(r.next(), 0.85) * (days - 1) * DAY;
    const analysis = r.chance(0.72),
      email = r.chance(0.55),
      sms = r.chance(0.38);
    const person = {
      id: randomUUID(),
      name: `${first} ${last}`,
      email: `ornek${i + 1}@example.com`,
      phone: `0500${String(i + 1).padStart(7, '0')}`,
      city,
      district: 'Merkez',
      birth_year: r.chance(0.8)
        ? new Date().getFullYear() - Math.round(18 + Math.pow(r.next(), 1.5) * 42)
        : null,
      gender: r.chance(0.85) ? (man ? 'Erkek' : 'Kadın') : '',
      analysis_ok: analysis,
      email_ok: email,
      sms_ok: sms,
      favorites: [],
      addresses: [
        {
          id: 1,
          title: 'Ev',
          name: `${first} ${last}`,
          phone: `0500${String(i + 1).padStart(7, '0')}`,
          city,
          district: 'Merkez',
          address: `Örnek Mahallesi Örnek Sokak No: ${r.int(1, 90)}`,
        },
      ],
      profile: { name: first, surname: last },
      tags: ['Örnek'],
      source: r.weighted(sources),
      created_at: iso(created),
      seen_at: iso(created),
    };
    people.push(Object.assign(person, {}));
    person.meta = {
      created,
      loyalty: Math.pow(r.next(), 2.6) * 4 + 0.5,
      device: r.chance(0.78) ? 'mobile' : r.chance(0.8) ? 'desktop' : 'tablet',
      quiet: r.chance(0.22) ? created + r.between(30, 200) * DAY : Infinity,
    };
    if (analysis)
      rows.visitors.push({
        id: `ornek-${i + 1}`,
        customer_id: person.id,
        analysis_ok: true,
        first_at: iso(created),
        seen_at: iso(created),
      });
    person.visitor = analysis ? `ornek-${i + 1}` : null;
    for (const [purpose, granted] of [
      ['analysis', analysis],
      ['email', email],
      ['sms', sms],
    ])
      rows.consents.push({
        id: id('consents'),
        customer_id: person.id,
        purpose,
        granted,
        text_version: 'taslak-1',
        source: 'Mağaza',
        at: iso(created),
        iys_status: purpose === 'analysis' ? 'not_required' : 'not_connected',
      });
  }

  /* Campaigns */
  const campaign = (code, name, kind, value, from, to, extra = {}) => {
    const row = {
      id: id('campaigns'),
      code,
      name,
      kind,
      value,
      rules: {},
      audience: {},
      trigger: 'manual',
      channel: 'none',
      message: '',
      status: to > now ? 'active' : 'ended',
      starts_at: iso(from),
      ends_at: iso(to),
      usage_limit: null,
      per_customer: 1,
      budget: null,
      spend: 0,
      created_at: iso(from - DAY),
      ...extra,
    };
    rows.campaigns.push(row);
    return { ...row, from, to };
  };
  const coupons = [
    campaign('MOSSO10', 'Hoş geldin indirimi', 'percent', 10, start, now + 365 * DAY, {
      per_customer: 50,
      spend: 1850000,
    }),
    campaign('YAZ15', 'Yaz sezonu', 'percent', 15, now - 190 * DAY, now - 150 * DAY, {
      rules: { categories: ['Elbise', 'Üst Giyim'] },
      per_customer: 3,
      spend: 1200000,
    }),
    campaign('SEPET150', '1.500 TL üzeri 150 TL', 'amount', 15000, now - 75 * DAY, now + 20 * DAY, {
      rules: { min_total: 150000 },
      per_customer: 2,
      usage_limit: 400,
      spend: 640000,
    }),
  ];
  campaign('KIS2AL', 'Trikoda 3 al 2 öde', 'buy_x_pay_y', 0, now + 5 * DAY, now + 25 * DAY, {
    status: 'scheduled',
    rules: { buy: 3, pay: 2, categories: ['Triko & Hırka'] },
  });
  campaign('SEPETIN', 'Sepetini unutma', 'percent', 10, now - 20 * DAY, now + 40 * DAY, {
    trigger: 'cart',
    channel: 'email',
    message:
      'Merhaba {ad}, sepetindeki parçalar seni bekliyor. {kod} koduyla yüzde 10 indirim kullanabilirsin.',
  });
  campaign('OZLEDIK', 'Seni özledik', 'amount', 20000, now - 10 * DAY, now + 50 * DAY, {
    trigger: 'inactive',
    channel: 'email',
    status: 'paused',
    rules: { min_total: 120000 },
    message: 'Merhaba {ad}, yeni sezon geldi. {kod} koduyla 200 TL indirim seni bekliyor.',
  });

  /* Stock is simulated in time order so that every ledger row carries the right balance. */
  const stock = new Map(variants.map((v) => [v.id, { on: 0, res: 0, dmg: 0, ordered: 0 }]));
  const move = (time, variant, kind, on, res = 0, dmg = 0, ref = null, note = null) => {
    const s = stock.get(variant.id);
    s.on += on;
    s.res += res;
    s.dmg += dmg;
    rows.stock_moves.push({
      id: id('stock_moves'),
      at: iso(time),
      variant_id: variant.id,
      warehouse_id: 'merkez',
      kind,
      on_hand_delta: on,
      reserved_delta: res,
      damaged_delta: dmg,
      on_hand_after: s.on,
      reserved_after: s.res,
      unit_cost: product.get(variant.product_id).cost,
      ref,
      note,
    });
  };
  const free = (v) => stock.get(v.id).on - stock.get(v.id).res;

  const queue = [];
  const plan = (time, work) => time <= now && queue.push({ time, work, n: id('queue') });
  const history = (order, time, status, body, kind = 'status') =>
    rows.order_history.push({
      id: id('order_history'),
      order_id: order.id,
      at: iso(time),
      kind,
      status,
      body,
      staff_name:
        kind === 'status' && status !== 'pending_payment' && status !== 'paid'
          ? 'Örnek personel'
          : null,
    });
  const set = (order, time, status, body) => {
    order.status = status;
    order.updated_at = iso(time);
    history(order, time, status, body);
  };
  const message = (order, time, event, template, subject, body) => {
    if (time < now - 30 * DAY || !order.email) return;
    const old = time < now - DAY;
    const bad = old && r.chance(0.02);
    rows.messages.push({
      id: randomUUID(),
      customer_id: order.customer_id,
      order_id: order.id,
      template_id: template,
      channel: 'email',
      kind: 'transactional',
      target: order.email,
      subject: `${subject} · ${order.id}`,
      body,
      status: !old ? 'queued' : bad ? 'failed' : 'delivered',
      scheduled_at: iso(time),
      attempts: old ? (bad ? 3 : 1) : 0,
      provider_ref: old && !bad ? 'ornek-kayit' : '',
      last_error: bad ? 'Örnek kayıt: adres bulunamadı' : '',
      created_at: iso(time),
      sent_at: old && !bad ? iso(time + 60_000) : null,
    });
  };

  for (const v of variants) {
    const p = product.get(v.product_id);
    move(
      start - DAY,
      v,
      'opening',
      Math.round(r.between(3, 7) * (sizeWeight[v.size] || 1) * Math.min(1.5, p.weight)) + 2,
      0,
      0,
      null,
      'Açılış stoğu',
    );
  }

  let purchases = 0;
  function reorder(time) {
    const groups = new Map();
    for (const v of variants) {
      const p = product.get(v.product_id),
        s = stock.get(v.id);
      if (p.starved && time > now - 80 * DAY) continue;
      if (s.on - s.res + s.ordered > 3 || r.chance(0.12)) continue;
      const list = groups.get(supplierOf(p)) || [];
      list.push([
        v,
        Math.max(
          3,
          Math.round(r.between(4, 9) * Math.min(1.6, p.weight) * (sizeWeight[v.size] || 1)),
        ),
      ]);
      groups.set(supplierOf(p), list);
    }
    for (const [supplier, items] of groups) {
      if (items.length < 5) continue;
      const info = rows.suppliers[supplier - 1];
      const order = {
        id: `SA-${date(time).slice(2, 4)}-${String(++purchases).padStart(4, '0')}`,
        supplier_id: supplier,
        warehouse_id: 'merkez',
        status: 'sent',
        created_at: iso(time),
        sent_at: iso(time + HOUR),
        due_on: date(time + info.lead_days * DAY),
        finished_at: null,
        note: '',
      };
      rows.purchase_orders.push(order);
      const lines = items.map(([v, qty]) => {
        stock.get(v.id).ordered += qty;
        const line = {
          id: id('purchase_lines'),
          purchase_id: order.id,
          variant_id: v.id,
          qty,
          received: 0,
          rejected: 0,
          unit_cost: product.get(v.product_id).cost,
        };
        rows.purchase_lines.push(line);
        return [v, line];
      });
      const receive = (when, share) => {
        const receipt = {
          id: id('goods_receipts'),
          purchase_id: order.id,
          at: iso(when),
          document_no: `ORNEK-${order.id}-${share < 1 ? 1 : 2}`,
          note: '',
        };
        rows.goods_receipts.push(receipt);
        let bill = 0;
        for (const [v, line] of lines) {
          const left = line.qty - line.received - line.rejected;
          const count = share < 1 ? Math.floor(left * share) : left;
          if (!count) continue;
          const bad = r.chance(0.05 * (6 - info.quality_score)) ? 1 : 0;
          line.received += count - bad;
          line.rejected += bad;
          stock.get(v.id).ordered -= count;
          rows.goods_receipt_lines.push({
            receipt_id: receipt.id,
            purchase_line_id: line.id,
            accepted: count - bad,
            rejected: bad,
            reason: bad ? 'Dikiş hatası' : '',
          });
          if (count > bad) move(when, v, 'purchase', count - bad, 0, 0, order.id);
          bill += (count - bad) * line.unit_cost;
        }
        order.status = lines.every(([, l]) => l.received + l.rejected === l.qty)
          ? 'received'
          : 'partial';
        if (order.status === 'received') order.finished_at = iso(when);
        if (!bill) return;
        const due = when + info.payment_days * DAY;
        rows.supplier_ledger.push({
          id: id('supplier_ledger'),
          supplier_id: supplier,
          purchase_id: order.id,
          kind: 'bill',
          amount: bill,
          at: iso(when),
          due_on: date(due),
          reference: receipt.document_no,
          note: '',
        });
        const paid = due + r.between(-5, 6) * DAY;
        if (paid < now)
          rows.supplier_ledger.push({
            id: id('supplier_ledger'),
            supplier_id: supplier,
            purchase_id: order.id,
            kind: 'payment',
            amount: bill,
            at: iso(paid),
            due_on: null,
            reference: `ORNEK-ODEME-${ids.supplier_ledger}`,
            note: '',
          });
      };
      const arrive = time + (info.lead_days + r.between(-2, info.quality_score > 3 ? 3 : 9)) * DAY;
      if (r.chance(0.2)) {
        plan(at(arrive, 10, 15), (t) => receive(t, 0.6));
        plan(at(arrive + r.between(4, 10) * DAY, 10, 15), (t) => receive(t, 1));
      } else plan(at(arrive, 10, 15), (t) => receive(t, 1));
    }
  }

  let number = 10000,
    invoice = 0;
  function placeOrder(time) {
    const month = new Date(time).getMonth();
    const pool = people.filter((c) => c.meta.created <= time && c.meta.quiet > time);
    if (!pool.length) return;
    const customer = r.weighted(
      pool.map((c) => [c, c.meta.loyalty * (time - c.meta.created < 20 * DAY ? 3 : 1)]),
    );
    const basket = [];
    for (
      let i = r.weighted([
        [1, 52],
        [2, 31],
        [3, 13],
        [4, 4],
      ]);
      i > 0;
      i--
    ) {
      const p = pickProduct(month);
      const v = pickVariant(p, free);
      if (!v || basket.some((l) => l.v === v)) continue;
      const qty = r.chance(0.06) && free(v) > 1 ? 2 : 1;
      basket.push({ p, v, qty, discount: 0 });
    }
    if (!basket.length) return;
    const subtotal = basket.reduce((n, l) => n + l.p.price * l.qty, 0);
    let coupon = null;
    for (const c of r.chance(0.24) ? coupons : []) {
      if (
        time < c.from ||
        time > c.to ||
        (c.rules.min_total || 0) > subtotal ||
        (c.id === 1 && r.chance(0.4))
      )
        continue;
      const chosen = basket.filter(
        (l) =>
          !c.rules.categories ||
          (c.rules.categories.includes('Elbise') &&
            /Elbise|Tişört|Crop|Üst|Bluz|Gömlek|Triko|Sweat/.test(l.p.category)),
      );
      if (!chosen.length) continue;
      const sums = chosen.map((l) => l.p.price * l.qty);
      const parts = allocate(
        c.kind === 'percent'
          ? Math.round((sums.reduce((a, b) => a + b, 0) * c.value) / 100)
          : c.value,
        sums,
      );
      chosen.forEach((l, i) => (l.discount = parts[i]));
      coupon = c;
    }
    const discount = basket.reduce((n, l) => n + l.discount, 0);
    const source = r.chance(0.6) ? customer.source : r.weighted(sources);
    const order = {
      id: `MS-${++number}`,
      customer_id: customer.id,
      visitor_id: customer.visitor,
      status: 'pending_payment',
      placed_at: iso(time),
      updated_at: iso(time),
      warehouse_id: 'merkez',
      subtotal,
      discount,
      total: subtotal - discount,
      cancelled_total: 0,
      refunded_total: 0,
      coupon: coupon?.code || '',
      campaign_id: coupon?.id || null,
      payment_method: r.weighted([
        ['Kredi Kartı', 66],
        ['iyzico', 16],
        ['PayTR', 11],
        ['GarantiPay', 7],
      ]),
      delivery: {
        name: customer.name,
        phone: customer.phone,
        city: customer.city,
        district: 'Merkez',
        neighborhood: 'Örnek Mahallesi',
        address: customer.addresses[0].address,
      },
      billing: 'Teslimat adresiyle aynı',
      delivery_note: r.chance(0.08) ? 'Lütfen gelmeden önce arayın.' : '',
      email: customer.email,
      city: customer.city,
      source,
      device: customer.meta.device,
      contract_version: '',
      client_key: `ornek-${number}`,
      printed_at: null,
      label_printed_at: null,
    };
    rows.orders.push(order);
    customer.seen_at = iso(time);
    const lines = basket.map((l) => {
      const line = {
        id: id('order_lines'),
        order_id: order.id,
        variant_id: l.v.id,
        product_id: l.p.id,
        name: l.p.name,
        color: l.v.color,
        size: l.v.size,
        sku: l.v.sku,
        qty: l.qty,
        cancelled: 0,
        returned: 0,
        unit_price: l.p.price,
        list_price: Math.max(l.p.price, l.p.compare_price || 0),
        discount: l.discount,
        vat_rate: 10,
        unit_cost: l.p.cost,
      };
      rows.order_lines.push(line);
      move(time, l.v, 'reserve', 0, l.qty, 0, order.id);
      return { line, v: l.v, p: l.p };
    });
    history(order, time, 'pending_payment', 'Sipariş mağazadan geldi');
    if (customer.visitor && time > now - 60 * DAY)
      visit(time - r.between(4, 25) * 60_000, customer, { order, lines, source });

    const release = (t, reason) => {
      for (const { line, v } of lines) {
        line.cancelled = line.qty;
        move(t, v, 'release', 0, -line.qty, 0, order.id, reason);
      }
      order.cancelled_total = order.total;
      set(order, t, 'cancelled', `İptal: ${reason}`);
    };
    if (r.chance(0.025))
      return plan(time + 72 * HOUR, (t) => release(t, '72 saat içinde ödeme gelmedi'));
    const pay = time + r.between(1, 6) * 60_000;
    plan(pay, (t) => {
      rows.payments.push({
        id: id('payments'),
        order_id: order.id,
        kind: 'charge',
        provider: 'test',
        status: 'succeeded',
        amount: order.total,
        fee: Math.round(order.total * 0.0279),
        reference: `ORNEK-${order.id}`,
        test: true,
        at: iso(t),
        settled_on: t + 8 * DAY < now ? date(t + 8 * DAY) : null,
        return_id: null,
      });
      set(order, t, 'paid', 'Ödeme alındı');
      message(
        order,
        t,
        'payment_received',
        'odeme-alindi',
        'Ödemen ulaştı',
        'Siparişinin ödemesi ulaştı.',
      );
    });
    if (r.chance(0.035))
      return plan(pay + r.between(1, 7) * HOUR, (t) => {
        release(t, r.pick(['Müşteri vazgeçti', 'Adres yanlış girilmiş', 'Yanlış beden seçilmiş']));
        rows.payments.push({
          id: id('payments'),
          order_id: order.id,
          kind: 'refund',
          provider: 'test',
          status: t < now - 2 * DAY ? 'succeeded' : 'pending',
          amount: order.total,
          fee: 0,
          reference: t < now - 2 * DAY ? `ORNEK-IADE-${order.id}` : '',
          test: true,
          at: iso(t),
          settled_on: null,
          return_id: null,
        });
      });
    plan(pay + r.between(0.5, 5) * HOUR, (t) => set(order, t, 'to_prepare', 'Hazırlanacak'));
    const work = at(time + (r.chance(0.75) ? 1 : 2) * DAY, 9, 12);
    plan(work, (t) => {
      set(order, t, 'preparing', 'Hazırlanıyor');
      order.printed_at = iso(t);
    });
    plan(work + r.between(1, 4) * HOUR, (t) => set(order, t, 'ready_to_ship', 'Kargoya verilecek'));
    plan(work + r.between(5, 8) * HOUR, (t) => ship(t, order, customer, lines));
  }

  function ship(t, order, customer, lines) {
    const [carrier, name, , base, included, perDesi, back, promised] = r.weighted(
      carriers.map((c) => [c, c[8]]),
    );
    for (const { line, v } of lines) move(t, v, 'ship', -line.qty, -line.qty, 0, order.id);
    const desi = lines.reduce((n, { line, v }) => n + v.desi * line.qty, 0);
    const shipment = {
      id: id('shipments'),
      order_id: order.id,
      carrier_id: carrier,
      direction: 'out',
      tracking: `ORNEK${String(700000 + ids.shipments)}`,
      status: 'handed_over',
      desi,
      cost: base + Math.round(Math.max(0, desi - included) * perDesi),
      packages: 1,
      shipped_at: iso(t),
      promised_on: date(t + promised * DAY),
      delivered_at: null,
    };
    rows.shipments.push(shipment);
    const step = (time, status, place) => {
      shipment.status = status;
      rows.shipment_events.push({
        id: id('shipment_events'),
        shipment_id: shipment.id,
        at: iso(time),
        status,
        place,
        note: 'Örnek kayıt',
        source: 'manual',
      });
    };
    step(t, 'handed_over', 'İstanbul');
    order.label_printed_at = iso(t);
    set(order, t, 'shipped', `${name} · ${shipment.tracking}`);
    message(
      order,
      t,
      'order_shipped',
      'kargoda',
      'Siparişin yolda',
      `Siparişin ${name} ile yola çıktı. Takip: ${shipment.tracking}`,
    );
    plan(t + r.between(8, 20) * HOUR, (x) => step(x, 'in_transit', 'Aktarma merkezi'));
    const arrive = at(
      t + (r.chance(0.1) ? promised + r.int(1, 4) : r.int(1, promised)) * DAY,
      11,
      19,
    );
    if (r.chance(0.02)) plan(arrive - 5 * HOUR, (x) => step(x, 'undelivered', customer.city));
    plan(arrive, (x) => {
      step(x, 'delivered', customer.city);
      shipment.delivered_at = iso(x);
      set(order, x, 'delivered', 'Teslim edildi');
      rows.invoices.push({
        id: id('invoices'),
        order_id: order.id,
        return_id: null,
        kind: 'e_archive',
        number: `ORNEK${date(x).slice(0, 4)}${String(++invoice).padStart(9, '0')}`,
        issued_on: date(x),
        amount: order.total,
        vat: Math.round((order.total * 10) / 110),
        source: 'manual',
      });
      const sent = lines.filter(({ p }) => r.chance(p.returns));
      if (sent.length)
        plan(x + r.between(1, 9) * DAY, (y) => openReturn(y, order, sent, carrier, back));
    });
  }

  function openReturn(t, order, sent, carrier, cost) {
    const exchange =
      sent.length === 1 && t > now - 6 * DAY && r.chance(0.5)
        ? sent[0].p.parts.find(
            (v) => v.color === sent[0].v.color && v.id !== sent[0].v.id && free(v) > 0,
          )
        : null;
    const key = r.weighted([
      ['size', sent[0].p.returns > 0.3 ? 60 : 34],
      ['fit', 22],
      ['expectation', 24],
      ['damaged', 8],
      ['wrong_product', 4],
      ['delivery', 4],
      ['other', 4],
    ]);
    const reason = returnReasons.find((x) => x.key === key);
    const row = {
      id: `${order.id}-${exchange ? 'D' : 'I'}1`,
      order_id: order.id,
      kind: exchange ? 'exchange' : 'return',
      status: 'requested',
      reason: reason.label,
      description: 'Örnek kayıt',
      requested_at: iso(t),
      decided_at: null,
      completed_at: null,
      decision: '',
      tracking: '',
      carrier_id: null,
      shipping_cost: 0,
      refund: 0,
      refund_reference: '',
      exchange_variant_id: exchange?.id || null,
    };
    rows.returns.push(row);
    history(
      order,
      t,
      null,
      `${exchange ? 'Değişim' : 'İade'} talebi açıldı · ${reason.label}`,
      'event',
    );
    for (const { line } of sent)
      rows.return_lines.push({
        id: id('return_lines'),
        return_id: row.id,
        order_line_id: line.id,
        qty: line.qty,
        restocked: 0,
        damaged: 0,
      });
    if (exchange) return;
    const picks = rows.return_lines.slice(-sent.length);
    plan(t + r.between(0.6, 2) * DAY, () =>
      Object.assign(row, {
        status: 'in_transit',
        tracking: `ORNEKI${order.id.slice(3)}`,
        carrier_id: carrier,
        shipping_cost: cost,
      }),
    );
    plan(t + r.between(3, 5) * DAY, () => (row.status = 'inspection'));
    plan(t + r.between(5.2, 7) * DAY, (x) => {
      if (r.chance(0.05))
        return Object.assign(row, {
          status: 'rejected',
          decision: 'Ürün kullanılmış',
          decided_at: iso(x),
        });
      let value = 0;
      sent.forEach(({ line, v }, i) => {
        line.returned = line.qty;
        value += line.unit_price * line.qty - line.discount;
        const bad = reason.key === 'damaged' || r.chance(0.07);
        picks[i][bad ? 'damaged' : 'restocked'] = line.qty;
        if (bad) move(x, v, 'return_damaged', 0, 0, line.qty, row.id);
        else move(x, v, 'return', line.qty, 0, 0, row.id);
      });
      order.refunded_total += value;
      Object.assign(row, { status: 'refund_pending', refund: value, decided_at: iso(x) });
      const payment = {
        id: id('payments'),
        order_id: order.id,
        kind: 'refund',
        provider: 'test',
        status: 'pending',
        amount: value,
        fee: 0,
        reference: '',
        test: true,
        at: iso(x),
        settled_on: null,
        return_id: row.id,
      };
      rows.payments.push(payment);
      plan(x + r.between(1, 3) * DAY, (y) => {
        Object.assign(payment, { status: 'succeeded', reference: `ORNEK-${row.id}`, at: iso(y) });
        Object.assign(row, { status: 'completed', completed_at: iso(y) });
      });
    });
  }

  /* Browsing. Only visitors who allowed analysis have events, as in the real store. */
  let sessions = 0;
  const terms = [
    ['siyah elbise', 1],
    ['keten pantolon', 0],
    ['tunik', 1],
    ['abiye', 0],
    ['triko', 1],
    ['mayo', 0],
    ['bordo', 1],
    ['kaban', 1],
    ['büyük beden', 0],
    ['tesettür', 1],
    ['bot', 0],
    ['gömlek', 1],
    ['deri ceket', 1],
  ];
  function visit(time, customer, bought = null) {
    const session = `s${++sessions}`;
    const visitor = customer?.visitor || `misafir-${r.int(1, Math.round(4200 * scale))}`;
    const device = customer?.meta.device || (r.chance(0.8) ? 'mobile' : 'desktop');
    const source =
      bought?.source || (customer && r.chance(0.5) ? customer.source : r.weighted(sources));
    const month = new Date(time).getMonth();
    let t = time,
      last = null;
    const add = (type, extra = {}) => {
      t += r.between(5, 45) * 1000;
      if (t > now) return;
      rows.events.push({
        id: id('events'),
        at: iso(t),
        visitor_id: visitor,
        customer_id: customer?.id || null,
        session_id: session,
        type,
        product_id: null,
        from_product_id: null,
        color: '',
        size: '',
        value: '',
        results: null,
        seconds: null,
        source,
        device,
        ...extra,
      });
    };
    add('visit');
    if (r.chance(0.16)) {
      const [value, hit] = r.pick(terms);
      add('search', { value, results: hit ? r.int(2, 9) : 0 });
    }
    if (r.chance(0.4)) add('category', { value: r.pick(products).category });
    if (r.chance(0.14))
      add('filter', {
        value: r.pick([
          'Beden: M',
          'Beden: L',
          'Renk: Siyah',
          'Renk: Ekru',
          'Fiyat: 0-1000',
          'İndirimde',
        ]),
      });
    const seen = [
      ...(bought ? bought.lines.map(({ p, v }) => [p, v, true]) : []),
      ...Array.from(
        {
          length: r.weighted([
            [0, 22],
            [1, 34],
            [2, 24],
            [3, 13],
            [5, 7],
          ]),
        },
        () => [pickProduct(month, true), null, false],
      ),
    ];
    for (const [p, chosen, buys] of seen) {
      add('view', { product_id: p.id, from_product_id: last });
      add('dwell', { product_id: p.id, seconds: Math.round(r.between(6, 120)) });
      last = p.id;
      const v = chosen || pickVariant(p);
      if (r.chance(0.09 * p.likes)) {
        add('favorite', { product_id: p.id });
        if (customer && !customer.favorites.includes(p.id)) customer.favorites.push(p.id);
      }
      if (buys || r.chance(0.11)) {
        add('cart', { product_id: p.id, color: v.color, size: v.size });
        if (!buys && r.chance(0.3))
          add('uncart', { product_id: p.id, color: v.color, size: v.size });
        else if (!buys && customer && time > now - 12 * DAY)
          customer.cart = {
            visitor_id: visitor,
            customer_id: customer.id,
            items: [{ id: p.id, variant: v.id, qty: 1 }],
            total: p.price,
            step: r.chance(0.35) ? 'checkout' : 'cart',
            updated_at: iso(t),
          };
      }
    }
    if (bought || r.chance(0.03)) add('checkout');
    if (bought) {
      add('order', { value: bought.order.id });
      customer.cart = null;
    }
  }

  for (let day = 0; day <= days; day++) {
    const time = start + day * DAY,
      weekday = new Date(time).getDay(),
      month = new Date(time).getMonth();
    const growth = 0.45 + (day / days) * 0.9;
    const pace =
      6.2 *
      scale *
      growth *
      [1.25, 0.95, 0.9, 0.95, 1, 1.05, 1.2][weekday] *
      [0.9, 0.85, 1, 1.05, 1.1, 1, 1.05, 0.9, 1.05, 1.1, 1.45, 1.2][month];
    for (let n = Math.floor(pace + r.next()); n > 0; n--)
      plan(dayStart(time) + (8 + 15 * Math.sqrt(r.next())) * HOUR, placeOrder);
    if (weekday === 1) plan(at(time, 9, 10), reorder);
    if (day > days - 60)
      for (let n = Math.round(150 * scale * r.between(0.8, 1.2)); n > 0; n--)
        plan(dayStart(time) + r.between(7, 24) * HOUR, (t) =>
          visit(
            t,
            r.chance(0.3) ? r.pick(people.filter((c) => c.visitor && c.meta.created <= t)) : null,
          ),
        );
  }
  for (let i = 0; i < queue.length;) {
    // New work is always later than the current moment, so sorting the open part is enough.
    const rest = queue.splice(i).sort((a, b) => a.time - b.time || a.n - b.n);
    const until = rest[0].time + 2 * HOUR;
    const batch = rest.filter((item) => item.time < until);
    queue.push(...rest.slice(batch.length));
    const inner = batch;
    while (inner.length) {
      const next = inner.shift();
      const size = queue.length;
      next.work(next.time);
      const added = queue.splice(size);
      for (const item of added) item.time < until ? inner.push(item) : queue.push(item);
      if (added.length) inner.sort((a, b) => a.time - b.time || a.n - b.n);
    }
  }

  /* Costs of running the shop */
  for (let time = start; time < now; time += DAY) {
    const d = date(time),
      dayNo = Number(d.slice(8));
    const spend = (category, vendor, amount, vatRate = 20) =>
      rows.expenses.push({
        id: id('expenses'),
        on_date: d,
        category,
        vendor,
        amount: amount * 100,
        vat: Math.round((amount * 100 * vatRate) / (100 + vatRate)),
        document_no: `ORNEK-${1000 + ids.expenses}`,
        note: 'Örnek kayıt',
      });
    if (dayNo === 1) spend('Kira', 'Örnek Gayrimenkul', 16000);
    if (dayNo === 5) spend('Personel', 'Maaş ve SGK', 38000, 0);
    if (dayNo === 10) spend('Muhasebe ve hukuk', 'Örnek Müşavirlik', 4500);
    if (dayNo === 12) spend('Yazılım', 'Barındırma ve araçlar', 2400);
    if (dayNo === 15) spend('Paketleme', 'Örnek Ambalaj', r.int(3500, 6500));
    if (dayNo === 20 && Number(d.slice(5, 7)) % 3 === 0)
      spend('Fotoğraf çekimi', 'Örnek Stüdyo', 9000);
    if (dayNo % 7 === 0)
      spend('Reklam', r.pick(['Instagram', 'Google Ads', 'TikTok']), r.int(4200, 7800));
  }

  for (const person of people) if (person.cart) rows.carts.push(person.cart);
  const active = rows.orders.at(-1);
  for (const [kind, ago, status] of [
    ['access', 12, 'open'],
    ['erase', 26, 'open'],
    ['rectify', 70, 'completed'],
  ]) {
    const person = people[ago];
    rows.privacy_requests.push({
      id: id('privacy_requests'),
      customer_id: person.id,
      kind,
      applicant: person.name,
      detail: 'Örnek başvuru',
      received_on: date(now - ago * DAY),
      due_on: date(now + (30 - ago) * DAY),
      status,
      result: status === 'completed' ? 'Telefon numarası düzeltildi.' : '',
      closed_at: status === 'completed' ? iso(now - 55 * DAY) : null,
    });
  }
  rows.customer_notes.push({
    id: id('customer_notes'),
    customer_id: active.customer_id,
    at: iso(now - DAY),
    body: 'Örnek not: beden konusunda destek istedi.',
  });

  /* Totals from before the raw events begin, so long comparisons have data. */
  // The same number of visits is spread over the catalogue, however large it is.
  const spread = Math.min(1, 40 / products.length);
  for (let day = 0; day < days - 60; day++) {
    const time = start + day * DAY,
      month = new Date(time).getMonth();
    for (const p of products) {
      const views = Math.floor(
        r.next() +
          r.between(2, 9) *
            spread *
            p.weight *
            p.views *
            (season[p.category]?.[month] ?? 1) *
            (0.5 + day / days) *
            scale,
      );
      if (views)
        rows.daily_product_stats.push({
          day: date(time),
          product_id: p.id,
          views,
          viewers: Math.ceil(views * 0.8),
          seconds: views * r.int(20, 60),
          favorites: Math.round(views * 0.09 * p.likes),
          unfavorites: Math.round(views * 0.01),
          carts: Math.round(views * 0.12),
          uncarts: Math.round(views * 0.03),
        });
    }
  }

  for (const person of people) for (const key of ['meta', 'visitor', 'cart']) delete person[key];
  rows.customers = people;
  for (const row of rows.campaigns) for (const key of ['from', 'to']) delete row[key];
  await db.tx(async (q) => {
    for (const [cid, name, url, base, included, per, back, promised] of carriers)
      await q(
        `insert into carriers (id, name, tracking_url, base_price, desi_included, price_per_desi, return_price, promised_days) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
        [cid, name, url, base, included, per, back, promised],
      );
    await q(
      `insert into warehouses (id, name, sellable) values ('yedek', 'Yedek depo', false) on conflict do nothing`,
    );
    await q(`update settings set value = value || '{"commission": 2.79}' where key = 'tax'`);
    await q(
      `update settings set value = '{"name": "MOSSO (örnek mağaza)", "address": "Örnek adres", "phone": "0500 000 00 00", "email": "magaza@example.com"}' where key = 'company'`,
    );
    await q(
      `update variants v set cost = x.cost from jsonb_to_recordset($1::jsonb) as x(id text, cost bigint) where v.product_id = x.id`,
      [json(products.map((p) => ({ id: p.id, cost: p.cost })))],
    );
    const order =
      'suppliers,supplier_prices,purchase_orders,purchase_lines,goods_receipts,goods_receipt_lines,supplier_ledger,customers,visitors,consents,campaigns,orders,order_lines,order_history,payments,shipments,shipment_events,returns,return_lines,expenses,invoices,messages,stock_moves,events,daily_product_stats,carts,privacy_requests,customer_notes'.split(
        ',',
      );
    for (const table of order) await insert(q, table, rows[table]);
    const bins = variants.map((v, i) => ({
      id: v.id,
      ...stock.get(v.id),
      bin: `${'ABCDEF'[i % 6]}-${String(Math.floor(i / 24) + 1).padStart(2, '0')}-${(Math.floor(i / 6) % 4) + 1}`,
    }));
    await q(
      `update stock s set on_hand = x."on", reserved = x.res, damaged = x.dmg, bin = x.bin from jsonb_to_recordset($1::jsonb) as x(id bigint, "on" int, res int, dmg int, bin text) where s.variant_id = x.id and s.warehouse_id = 'merkez'`,
      [json(bins)],
    );
    const identities = await q(
      `select table_name as t from information_schema.columns where table_schema = current_schema() and is_identity = 'YES' and column_name = 'id'`,
    );
    for (const { t } of identities)
      await q(
        `select setval(pg_get_serial_sequence($1, 'id'), greatest((select coalesce(max(id), 0) from ${t}), 1), (select count(*) > 0 from ${t}))`,
        [`${db.schema}.${t}`],
      );
    await q(`select setval('order_numbers', $1::bigint, true)`, [number]);
  });
  await rollup(db, 61);
  return Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, list.length]));
}
