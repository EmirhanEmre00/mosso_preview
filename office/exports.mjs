import { check, oneOf, today } from './kit.mjs';
import { allowed } from './security.mjs';
import { makeFile } from './sheets.mjs';
import { orderFilters, statuses } from './orders.mjs';
import { returnStatuses } from './returns.mjs';
import { shipmentStatuses } from './shipping.mjs';
import { stockRows, moveKinds } from './inventory.mjs';
import { catalogRows } from './catalog.mjs';
import { customerFilters, segments } from './customers.mjs';
import { invoiceKinds, period, productProfit } from './finance.mjs';

const lira = (cents) => (cents === null || cents === undefined ? '' : Number(cents) / 100);
const stamp = (value) =>
  value
    ? new Date(value).toLocaleString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 16)
    : '';
const table = (columns, rows) => [
  columns.map(([label]) => label),
  ...rows.map((row) =>
    columns.map(([, pick]) => (typeof pick === 'function' ? pick(row) : (row[pick] ?? ''))),
  ),
];
const local = (column) =>
  `(${column} at time zone 'Europe/Istanbul')::date between $1::date and $2::date`;

/* Each list needs the export right of its own area. */
export const lists = {
  orders: {
    area: 'orders',
    name: 'siparisler',
    async rows(q, body) {
      const f = orderFilters(body);
      const rows = await q(
        `select o.*, o.delivery ->> 'name' as customer, o.delivery ->> 'phone' as phone, o.delivery ->> 'district' as district, o.delivery ->> 'address' as address,
           (select string_agg(concat_ws(' ', l.qty - l.cancelled || 'x', l.name, l.color, l.size), '; ') from order_lines l where l.order_id = o.id) as lines,
           (select string_agg(concat_ws(' ', k.name, s.tracking), '; ') from shipments s join carriers k on k.id = s.carrier_id where s.order_id = o.id) as cargo
         from orders o ${f.sql} order by o.placed_at desc limit 20000`,
        f.params,
      );
      return table(
        [
          ['Sipariş no', 'id'],
          ['Tarih', (r) => stamp(r.placed_at)],
          ['Durum', (r) => statuses[r.status]],
          ['Müşteri', 'customer'],
          ['Telefon', 'phone'],
          ['E-posta', 'email'],
          ['İl', 'city'],
          ['İlçe', 'district'],
          ['Adres', 'address'],
          ['Ürünler', 'lines'],
          ['Ara toplam', (r) => lira(r.subtotal)],
          ['İndirim', (r) => lira(r.discount)],
          ['Kargo', (r) => lira(r.shipping_fee)],
          ['Toplam', (r) => lira(r.total)],
          ['İptal', (r) => lira(r.cancelled_total)],
          ['İade', (r) => lira(r.refunded_total)],
          ['Kupon', 'coupon'],
          ['Ödeme', 'payment_method'],
          ['Kargo takip', 'cargo'],
          ['Not', 'delivery_note'],
        ],
        rows,
      );
    },
  },
  stock: {
    area: 'stock',
    name: 'stok',
    rows: async (q, body) =>
      table(
        [
          ['Ürün', 'name'],
          ['Kategori', 'category'],
          ['Renk', 'color'],
          ['Beden', 'size'],
          ['SKU', 'sku'],
          ['Barkod', 'barcode'],
          ['Raf', 'bin'],
          ['Elde', 'on_hand'],
          ['Ayrılan', 'reserved'],
          ['Satılabilir', 'available'],
          ['Yolda', 'incoming'],
          ['Hasarlı', 'damaged'],
          ['Alt sınır', 'min_stock'],
          ['Son 30 gün satış', 'sold30'],
          ['Günlük hız', 'rate'],
          ['Kalan gün', 'days_left'],
          ['Tahmini bitiş', 'runs_out'],
          ['Sipariş önerisi', 'suggest'],
          ['Tedarikçi', 'supplier'],
          ['Birim maliyet', (r) => lira(r.cost)],
          ['Stok değeri', (r) => lira(r.value)],
        ],
        await stockRows(q, body.warehouse || ''),
      ),
  },
  moves: {
    area: 'stock',
    name: 'stok-hareketleri',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Tarih', (r) => stamp(r.at)],
          ['İşlem', (r) => moveKinds[r.kind]],
          ['Ürün', 'name'],
          ['Renk', 'color'],
          ['Beden', 'size'],
          ['SKU', 'sku'],
          ['Depo', 'warehouse'],
          ['Elde değişim', 'on_hand_delta'],
          ['Ayrılan değişim', 'reserved_delta'],
          ['Kalan', 'on_hand_after'],
          ['Belge', 'ref'],
          ['Açıklama', 'note'],
          ['Kişi', 'staff'],
        ],
        await q(
          `select m.*, p.name, v.color, v.size, v.sku, w.name as warehouse, s.name as staff from stock_moves m join variants v on v.id = m.variant_id
          join products p on p.id = v.product_id join warehouses w on w.id = m.warehouse_id left join staff s on s.id = m.staff_id where ${local('m.at')} order by m.id limit 50000`,
          [range.from, range.to],
        ),
      );
    },
  },
  products: { area: 'products', name: 'urunler', rows: (q) => catalogRows(q) },
  customers: {
    area: 'customers',
    name: 'musteriler',
    async rows(q, body) {
      const f = customerFilters(body);
      return table(
        [
          ['Ad soyad', 'name'],
          ['E-posta', 'email'],
          ['Telefon', 'phone'],
          ['İl', 'city'],
          ['Kayıt', (r) => stamp(r.created_at)],
          ['Sipariş', 'orders'],
          ['Harcama', (r) => lira(r.spent)],
          ['Ortalama sepet', (r) => lira(r.basket)],
          ['Son sipariş', (r) => stamp(r.last_order_at)],
          ['Gruplar', (r) => r.segments.map((s) => segments[s][0]).join(', ')],
          ['E-posta izni', (r) => (r.email_ok ? 'Var' : 'Yok')],
          ['SMS izni', (r) => (r.sms_ok ? 'Var' : 'Yok')],
        ],
        await q(
          `select c.*, s.orders, s.spent, s.basket, s.last_order_at, s.segments from customers c join customer_segments s on s.id = c.id ${f.sql} order by s.spent desc limit 20000`,
          f.params,
        ),
      );
    },
  },
  returns: {
    area: 'returns',
    name: 'iadeler',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['İade no', 'id'],
          ['Sipariş', 'order_id'],
          ['Tür', (r) => (r.kind === 'exchange' ? 'Değişim' : 'İade')],
          ['Durum', (r) => returnStatuses[r.status]],
          ['Neden', 'reason'],
          ['Ürünler', 'lines'],
          ['Tarih', (r) => stamp(r.requested_at)],
          ['İade tutarı', (r) => lira(r.refund)],
          ['Kargo maliyeti', (r) => lira(r.shipping_cost)],
          ['Karar', 'decision'],
        ],
        await q(
          `select r.*, (select string_agg(concat_ws(' ', x.qty || 'x', l.name, l.color, l.size), '; ') from return_lines x join order_lines l on l.id = x.order_line_id where x.return_id = r.id) as lines
          from returns r where ${local('r.requested_at')} order by r.requested_at`,
          [range.from, range.to],
        ),
      );
    },
  },
  shipments: {
    area: 'shipping',
    name: 'kargolar',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Sipariş', 'order_id'],
          ['Firma', 'carrier'],
          ['Takip', 'tracking'],
          ['Durum', (r) => shipmentStatuses[r.status]],
          ['Desi', 'desi'],
          ['Maliyet', (r) => lira(r.cost)],
          ['Çıkış', (r) => stamp(r.shipped_at)],
          ['Söz verilen', 'promised_on'],
          ['Teslim', (r) => stamp(r.delivered_at)],
        ],
        await q(
          `select s.*, k.name as carrier from shipments s join carriers k on k.id = s.carrier_id where ${local('s.shipped_at')} order by s.id`,
          [range.from, range.to],
        ),
      );
    },
  },
  /* One row per sold product line, which is what an accountant needs to check sales and VAT. */
  sales: {
    area: 'finance',
    name: 'satis-dokumu',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Tarih', 'day'],
          ['Sipariş', 'order_id'],
          ['Fatura no', 'invoice'],
          ['Ürün', 'name'],
          ['Renk', 'color'],
          ['Beden', 'size'],
          ['Satılan', 'sold'],
          ['İade', 'returned'],
          ['KDV oranı', 'vat_rate'],
          ['Satış (KDV dahil)', (r) => lira(r.gross)],
          ['Net satış (KDV dahil)', (r) => lira(r.net)],
          ['KDV', (r) => lira(r.vat)],
          ['Matrah', (r) => lira(r.net - r.vat)],
          ['Maliyet', (r) => lira(r.cost)],
        ],
        await q(
          `select l.*, (select string_agg(i.number, ', ') from invoices i where i.order_id = l.order_id) as invoice from sales_lines l where l.day between $1::date and $2::date order by l.placed_at, l.id limit 50000`,
          [range.from, range.to],
        ),
      );
    },
  },
  payments: {
    area: 'finance',
    name: 'odemeler',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Tarih', (r) => stamp(r.at)],
          ['Sipariş', 'order_id'],
          ['Tür', (r) => (r.kind === 'refund' ? 'İade' : 'Tahsilat')],
          ['Sağlayıcı', 'provider'],
          [
            'Durum',
            (r) => ({ pending: 'Bekliyor', succeeded: 'Tamam', failed: 'Başarısız' })[r.status],
          ],
          ['Tutar', (r) => lira(r.amount)],
          ['Komisyon', (r) => lira(r.fee)],
          ['Referans', 'reference'],
          ['Hesaba geçiş', 'settled_on'],
          ['Test kaydı', (r) => (r.test ? 'Evet' : 'Hayır')],
        ],
        await q(`select * from payments p where ${local('p.at')} order by p.id`, [
          range.from,
          range.to,
        ]),
      );
    },
  },
  expenses: {
    area: 'finance',
    name: 'giderler',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Tarih', 'on_date'],
          ['Tür', 'category'],
          ['Firma', 'vendor'],
          ['Belge no', 'document_no'],
          ['Tutar (KDV dahil)', (r) => lira(r.amount)],
          ['KDV', (r) => lira(r.vat)],
          ['Açıklama', 'note'],
        ],
        await q(
          'select * from expenses where on_date between $1::date and $2::date order by on_date, id',
          [range.from, range.to],
        ),
      );
    },
  },
  invoices: {
    area: 'finance',
    name: 'faturalar',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Tarih', 'issued_on'],
          ['Numara', 'number'],
          ['Tür', (r) => invoiceKinds[r.kind]],
          ['Sipariş', 'order_id'],
          ['Tutar', (r) => lira(r.amount)],
          ['KDV', (r) => lira(r.vat)],
          ['Kaynak', (r) => (r.source === 'manual' ? 'Elle girildi' : 'Entegratör')],
        ],
        await q(
          'select * from invoices where issued_on between $1::date and $2::date order by issued_on, id',
          [range.from, range.to],
        ),
      );
    },
  },
  suppliers: {
    area: 'finance',
    name: 'tedarikci-hesaplari',
    rows: async (q) =>
      table(
        [
          ['Tarih', (r) => stamp(r.at)],
          ['Tedarikçi', 'name'],
          ['Tür', (r) => ({ bill: 'Borç', payment: 'Ödeme', credit: 'Alacak' })[r.kind]],
          ['Tutar', (r) => lira(r.amount)],
          ['Vade', 'due_on'],
          ['Satın alma', 'purchase_id'],
          ['Belge', 'reference'],
          ['Açıklama', 'note'],
        ],
        await q(
          'select l.*, s.name from supplier_ledger l join suppliers s on s.id = l.supplier_id order by s.name, l.at, l.id',
        ),
      ),
  },
  profit: {
    area: 'finance',
    name: 'urun-karliligi',
    async rows(q, body) {
      const range = period(body);
      return table(
        [
          ['Ürün', 'name'],
          ['Kategori', 'category'],
          ['Satılan', 'sold'],
          ['İade', 'returned'],
          ['Net satış (KDV dahil)', (r) => lira(r.net)],
          ['KDV', (r) => lira(r.vat)],
          ['Ürün maliyeti', (r) => lira(r.cost)],
          ['Kargo ve komisyon payı', (r) => lira(r.shared)],
          ['Kâr', (r) => lira(r.profit)],
          ['Kâr oranı %', 'margin'],
        ],
        await productProfit(q, range.from, range.to),
      );
    },
  },
};

export const actions = {
  'export.make': {
    need: '',
    writes: true,
    replay: false,
    async run({ q, body, staff, audit }) {
      const list = lists[oneOf(body.list, Object.keys(lists), 'Liste')];
      check(
        allowed(staff.permissions, `${list.area}.export`),
        'Bu listeyi dışa aktarma yetkin yok.',
        403,
      );
      const format = oneOf(body.format, ['csv', 'xlsx'], 'Dosya türü');
      const rows = await list.rows(q, body);
      await audit('Liste dışa aktarıldı', 'export', body.list, { rows: rows.length - 1, format });
      return makeFile(format, `mosso-${list.name}-${today()}`, rows);
    },
  },
};
