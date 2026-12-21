import { useEffect, useState } from 'react';
import { ArrowLeft, Printer, StickyNote, Truck } from 'lucide-react';
import {
  call,
  date,
  dateTime,
  go,
  href,
  names,
  num,
  tl,
  useAct,
  useApp,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Bulk,
  Button,
  Export,
  Facts,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Panel,
  Pick,
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';
import { returnReasons } from '../../../lib/order-lifecycle.mjs';

const flow = ['paid', 'to_prepare', 'preparing', 'ready_to_ship'];
const nextStep = {
  paid: ['to_prepare', 'Hazırlanacaklara al'],
  to_prepare: ['preparing', 'Hazırlamaya başla'],
  preparing: ['ready_to_ship', 'Kargoya hazır'],
};
const tabs = [
  '',
  'pending_payment',
  'paid',
  'to_prepare',
  'preparing',
  'ready_to_ship',
  'shipped',
  'delivered',
  'returning',
  'cancelled',
];

/* One row per order so every parcel gets its own tracking number. */
export function ShipDialog({ orders, onClose, onDone }) {
  const carriers = useLoad('shipping.carriers');
  const [rows, setRows] = useState(() =>
    Object.fromEntries(
      orders.map((order) => [order.id, { tracking: '', desi: '', packages: '1' }]),
    ),
  );
  const set = (id, patch) => setRows((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  const options = (carriers.data?.rows || []).filter((row) => row.active);
  return (
    <FormDialog
      wide={orders.length > 1}
      title={
        orders.length > 1 ? `${orders.length} siparişi kargoya ver` : `${orders[0].id} kargoya ver`
      }
      note="Stok bu adımda depodan düşer ve müşteriye takip bilgisi sıraya alınır."
      fields={[
        [
          'carrier',
          'Kargo firması',
          'select',
          { required: true, options: options.map((row) => [row.id, row.name]) },
        ],
      ]}
      action="orders.ship"
      data={({ carrier }) => ({
        carrier,
        items: orders.map((order) => ({
          id: order.id,
          tracking: rows[order.id].tracking,
          packages: rows[order.id].packages,
          ...(rows[order.id].desi ? { desi: rows[order.id].desi } : {}),
        })),
      })}
      submit="Kargoya ver"
      done={(out) =>
        out.failed.length
          ? `${out.done.length} sipariş kargoda, ${out.failed.length} yapılamadı: ${out.failed[0].id} (${out.failed[0].message})`
          : `${out.done.length} sipariş kargoya verildi`
      }
      onDone={onDone}
      onClose={onClose}
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Sipariş</th>
              <th>Takip numarası</th>
              <th>Desi</th>
              <th>Paket</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr key={order.id}>
                <td>
                  <Item title={order.id} note={order.customer || order.city} />
                </td>
                <td>
                  <input
                    required
                    aria-label={`${order.id} takip numarası`}
                    value={rows[order.id].tracking}
                    onChange={(event) => set(order.id, { tracking: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="tiny"
                    inputMode="decimal"
                    aria-label={`${order.id} desi`}
                    placeholder="oto"
                    value={rows[order.id].desi}
                    onChange={(event) => set(order.id, { desi: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="tiny"
                    inputMode="numeric"
                    aria-label={`${order.id} paket sayısı`}
                    value={rows[order.id].packages}
                    onChange={(event) => set(order.id, { packages: event.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FormDialog>
  );
}

/* Choose how many of each line. Used for cancelling and for returns. */
function LinePicker({ lines, left, picks, setPicks, verb }) {
  return (
    <div className="line-picker">
      {lines.map((line) => {
        const max = left(line);
        return (
          <div key={line.id}>
            <Item image={line.image} title={line.name} note={`${line.color}, ${line.size}`} />
            <label>
              {verb}
              <select
                value={picks[line.id] ?? 0}
                onChange={(event) => setPicks({ ...picks, [line.id]: Number(event.target.value) })}
              >
                {Array.from({ length: max + 1 }, (_, n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        );
      })}
    </div>
  );
}
const chosen = (picks) =>
  Object.entries(picks)
    .filter(([, qty]) => qty > 0)
    .map(([line, qty]) => ({ line: Number(line), qty }));

function CancelDialog({ order, lines, onClose, onDone }) {
  const open = lines.filter((line) => line.qty > line.cancelled);
  const [picks, setPicks] = useState(
    Object.fromEntries(open.map((line) => [line.id, line.qty - line.cancelled])),
  );
  return (
    <FormDialog
      title={`${order.id} iptal`}
      note="Ayrılan stok hemen satışa döner. Ödeme alındıysa iade edilecek tutar Finans ekranında bekler."
      tone="danger"
      submit="Seçilen ürünleri iptal et"
      action="orders.cancel"
      data={({ reason }) => ({ id: order.id, reason, lines: chosen(picks) })}
      fields={[['reason', 'İptal nedeni', 'text', { required: true }]]}
      done="İptal edildi"
      onClose={onClose}
      onDone={onDone}
    >
      <LinePicker
        lines={open}
        left={(line) => line.qty - line.cancelled}
        picks={picks}
        setPicks={setPicks}
        verb="İptal"
      />
    </FormDialog>
  );
}
function ReturnDialog({ order, lines, onClose, onDone }) {
  const options = useLoad('products.options', { products: lines.map((line) => line.product_id) });
  const open = lines.filter((line) => line.qty > line.cancelled + line.returned);
  const [picks, setPicks] = useState({});
  const products = new Set(chosen(picks).map((p) => open.find((l) => l.id === p.line).product_id));
  return (
    <FormDialog
      title={`${order.id} iade veya değişim`}
      action="returns.open"
      data={(values) => ({ ...values, order: order.id, lines: chosen(picks) })}
      initial={{ kind: 'return' }}
      fields={[
        [
          'kind',
          'Talep',
          'select',
          {
            empty: false,
            options: [
              ['return', 'İade'],
              ['exchange', 'Değişim'],
            ],
          },
        ],
        [
          'exchange',
          'Yerine gönderilecek ürün',
          'select',
          {
            required: true,
            show: (values) => values.kind === 'exchange',
            options: (options.data?.variants || [])
              .filter((v) => !products.size || products.has(v.product_id))
              .map((v) => [v.id, `${v.sku} (${v.color}, ${v.size})`]),
          },
        ],
        [
          'reason',
          'Neden',
          'select',
          { required: true, options: returnReasons.map((r) => [r.label, r.label]) },
        ],
        ['description', 'Açıklama', 'textarea', { rows: 2 }],
      ]}
      submit="Talep aç"
      done="Talep açıldı"
      onClose={onClose}
      onDone={onDone}
    >
      <LinePicker
        lines={open}
        left={(line) => line.qty - line.cancelled - line.returned}
        picks={picks}
        setPicks={setPicks}
        verb="Adet"
      />
    </FormDialog>
  );
}

function Steps({ status }) {
  const all = ['to_prepare', 'preparing', 'ready_to_ship', 'shipped', 'delivered'];
  if (['cancelled', 'pending_payment'].includes(status)) return null;
  const at = Math.max(0, all.indexOf(status));
  return (
    <ol className="steps" aria-label="Sipariş aşamaları">
      {all.map((key, i) => (
        <li
          key={key}
          className={i < at || status === 'delivered' ? 'past' : i === at ? 'now' : ''}
          aria-current={i === at ? 'step' : undefined}
        >
          {names.order[key]}
        </li>
      ))}
    </ol>
  );
}

function Detail({ id }) {
  const { can, print } = useApp();
  const state = useLoad('orders.get', { id }, { every: 20_000 });
  const [act, busy] = useAct();
  const [dialog, setDialog] = useState('');
  const [note, setNote] = useState('');
  const { reload } = state;
  const close = () => setDialog('');
  const run = async (action, data, done) => {
    const out = await act(action, data, done);
    if (out) reload();
    return out;
  };
  return (
    <Load state={state}>
      {({ order, lines, history, payments, shipments, returns, messages, invoices }) => {
        const edit = can('orders.edit');
        const open = [...flow, 'pending_payment'].includes(order.status);
        const step = nextStep[order.status];
        const left = order.total - order.cancelled_total - order.refunded_total;
        return (
          <>
            <a className="back" href={href('orders')}>
              <ArrowLeft size={15} aria-hidden="true" /> Siparişler
            </a>
            <Head
              title={
                <>
                  {order.id} <Status of="order" value={order.status} />
                </>
              }
              note={`${dateTime(order.placed_at)}, ${order.source || 'Doğrudan'}, ${names.device[order.device] || 'cihaz bilinmiyor'}`}
            >
              <Button icon={Printer} onClick={() => print({ kind: 'slips', ids: [order.id] })}>
                Yazdır
              </Button>
              {edit && open && <Button onClick={() => setDialog('cancel')}>İptal et</Button>}
              {can('returns.edit') && ['shipped', 'delivered'].includes(order.status) && (
                <Button onClick={() => setDialog('return')}>İade veya değişim</Button>
              )}
              {can('finance.edit') && order.status === 'pending_payment' && (
                <Button tone="primary" onClick={() => setDialog('payment')}>
                  Ödemeyi kaydet
                </Button>
              )}
              {edit && step && (
                <Button
                  tone="primary"
                  disabled={busy}
                  onClick={() =>
                    run(
                      'orders.move',
                      { ids: [order.id], to: step[0], expected: order.status },
                      names.order[step[0]],
                    )
                  }
                >
                  {step[1]}
                </Button>
              )}
              {edit && order.status === 'ready_to_ship' && (
                <Button tone="primary" icon={Truck} onClick={() => setDialog('ship')}>
                  Kargoya ver
                </Button>
              )}
              {edit && order.status === 'shipped' && (
                <Button
                  tone="primary"
                  disabled={busy}
                  onClick={() =>
                    run(
                      'orders.move',
                      { ids: [order.id], to: 'delivered', expected: order.status },
                      'Teslim edildi',
                    )
                  }
                >
                  Teslim edildi
                </Button>
              )}
            </Head>
            <Steps status={order.status} />
            <div className="split">
              <div>
                <Panel title="Ürünler">
                  <Table
                    rows={lines}
                    columns={[
                      {
                        key: 'name',
                        label: 'Ürün',
                        cell: (row) => (
                          <Item
                            image={row.image}
                            title={row.name}
                            note={`${row.color}, ${row.size}`}
                            to={
                              can('products.view') ? href(`products/${row.product_id}`) : undefined
                            }
                          />
                        ),
                      },
                      {
                        key: 'sku',
                        label: 'SKU ve raf',
                        cell: (row) => <Item title={row.sku} note={row.bin && `Raf ${row.bin}`} />,
                      },
                      {
                        key: 'qty',
                        label: 'Adet',
                        num: true,
                        cell: (row) => (
                          <>
                            {row.qty}
                            {row.cancelled > 0 && <small>{row.cancelled} iptal</small>}
                            {row.returned > 0 && <small>{row.returned} iade</small>}
                          </>
                        ),
                      },
                      {
                        key: 'unit_price',
                        label: 'Fiyat',
                        num: true,
                        cell: (r) => tl(r.unit_price),
                      },
                      {
                        key: 'sum',
                        label: 'Tutar',
                        num: true,
                        cell: (row) => tl(row.unit_price * row.qty - row.discount),
                      },
                    ]}
                  />
                  <Facts
                    rows={[
                      ['Ara toplam', tl(order.subtotal)],
                      order.discount > 0 && [
                        `İndirim${order.coupon ? ` (${order.coupon})` : ''}`,
                        `−${tl(order.discount)}`,
                      ],
                      ['Kargo', order.shipping_fee ? tl(order.shipping_fee) : 'Ücretsiz'],
                      order.cancelled_total > 0 && ['İptal', `−${tl(order.cancelled_total)}`],
                      order.refunded_total > 0 && ['İade', `−${tl(order.refunded_total)}`],
                      ['Toplam', <b key="t">{tl(left)}</b>],
                    ]}
                  />
                </Panel>
                {returns.length > 0 && (
                  <Panel title="İade ve değişim">
                    <Table
                      rows={returns}
                      onRow={() => go('returns', { search: order.id, status: 'all' })}
                      columns={[
                        { key: 'id', label: 'Talep' },
                        { key: 'reason', label: 'Neden' },
                        { key: 'refund', label: 'Tutar', num: true, cell: (r) => tl(r.refund) },
                        {
                          key: 'status',
                          label: 'Durum',
                          cell: (r) => <Status of="return" value={r.status} />,
                        },
                      ]}
                    />
                  </Panel>
                )}
                {shipments.map((shipment) => (
                  <Panel
                    key={shipment.id}
                    title={`${shipment.carrier} ${shipment.tracking}`}
                    note={`${shipment.direction === 'in' ? 'İade gönderisi' : 'Gönderi'}, söz verilen tarih ${date(shipment.promised_on)}`}
                    actions={
                      shipment.tracking_url && (
                        <a href={shipment.tracking_url} target="_blank" rel="noreferrer">
                          Firmanın takip sayfası
                        </a>
                      )
                    }
                  >
                    <ul className="timeline">
                      {shipment.events.map((event) => (
                        <li key={event.id}>
                          <b>{names.shipment[event.status]}</b>
                          <span>{[event.place, event.note].filter(Boolean).join(', ')}</span>
                          <time>{dateTime(event.at)}</time>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                ))}
                <Panel title="Geçmiş ve notlar">
                  {edit && (
                    <form
                      className="inline-form"
                      onSubmit={async (event) => {
                        event.preventDefault();
                        if (await run('orders.note', { id: order.id, body: note }, 'Not eklendi'))
                          setNote('');
                      }}
                    >
                      <input
                        aria-label="Yeni not"
                        placeholder="Ekip için not yaz, müşteri görmez"
                        required
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                      />
                      <button className="btn" disabled={busy}>
                        <StickyNote size={15} aria-hidden="true" /> Ekle
                      </button>
                    </form>
                  )}
                  <ul className="timeline">
                    {history.map((row) => (
                      <li key={row.id} className={row.kind}>
                        <b>{row.body || names.order[row.status]}</b>
                        <span>{row.staff_name}</span>
                        <time>{dateTime(row.at)}</time>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
              <div>
                <Panel title="Müşteri">
                  <Facts
                    rows={[
                      [
                        'Ad',
                        order.customer_id && can('customers.view') ? (
                          <a href={href(`customers/${order.customer_id}`)}>
                            {order.customer_name || order.delivery.name}
                          </a>
                        ) : (
                          order.customer_name || order.delivery.name
                        ),
                      ],
                      ['E-posta', order.email],
                      ['Telefon', order.delivery.phone],
                      [
                        'Teslimat',
                        [
                          order.delivery.name,
                          order.delivery.neighborhood,
                          order.delivery.address,
                          `${order.delivery.district || ''} ${order.delivery.city || ''}`,
                        ]
                          .filter(Boolean)
                          .join(', '),
                      ],
                      ['Fatura', order.billing],
                      ['Teslimat notu', order.delivery_note],
                    ]}
                  />
                </Panel>
                <Panel title="Ödeme">
                  <Facts rows={[['Yöntem', order.payment_method]]} />
                  {payments.map((row) => (
                    <div className="line" key={row.id}>
                      <span>
                        {row.kind === 'refund' ? 'İade' : 'Tahsilat'}
                        <small>
                          {row.test ? 'Deneme ödemesi, gerçek para değil' : row.provider},{' '}
                          {date(row.at)}
                        </small>
                      </span>
                      <b>{tl(row.amount)}</b>
                      {row.status === 'pending' ? (
                        can('finance.edit') && row.kind === 'refund' ? (
                          <Button small onClick={() => setDialog(row)}>
                            İade edildi
                          </Button>
                        ) : (
                          <Badge tone="warn">Bekliyor</Badge>
                        )
                      ) : (
                        <Badge tone={row.status === 'succeeded' ? 'good' : 'bad'}>
                          {row.status === 'succeeded' ? 'Tamam' : 'Başarısız'}
                        </Badge>
                      )}
                    </div>
                  ))}
                  {!payments.length && <p className="quiet">Ödeme kaydı yok.</p>}
                </Panel>
                {invoices.length > 0 && (
                  <Panel title="Faturalar">
                    {invoices.map((row) => (
                      <div className="line" key={row.id}>
                        <span>
                          {row.number}
                          <small>{date(row.issued_on)}</small>
                        </span>
                        <b>{tl(row.amount)}</b>
                      </div>
                    ))}
                  </Panel>
                )}
                {messages.length > 0 && (
                  <Panel title="Müşteriye giden mesajlar">
                    {messages.map((row) => (
                      <div className="line" key={row.id}>
                        <span>
                          {row.subject || row.body}
                          <small>
                            {names.channel[row.channel]}, {dateTime(row.created_at)}
                          </small>
                        </span>
                        <Status of="message" value={row.status} />
                      </div>
                    ))}
                  </Panel>
                )}
              </div>
            </div>
            {dialog === 'cancel' && (
              <CancelDialog order={order} lines={lines} onClose={close} onDone={reload} />
            )}
            {dialog === 'return' && (
              <ReturnDialog order={order} lines={lines} onClose={close} onDone={reload} />
            )}
            {dialog === 'ship' && (
              <ShipDialog
                orders={[{ id: order.id, customer: order.delivery.name }]}
                onClose={close}
                onDone={reload}
              />
            )}
            {dialog === 'payment' && (
              <FormDialog
                title="Ödemeyi kaydet"
                note="Yalnızca hesaba geçtiğini gördüğün ödemeyi kaydet."
                action="orders.payment"
                data={(values) => ({ ...values, id: order.id })}
                fields={[
                  [
                    'provider',
                    'Ödeme türü',
                    'select',
                    {
                      required: true,
                      options: [
                        ['havale', 'Havale veya EFT'],
                        ['kapida', 'Kapıda ödeme'],
                        ['diger', 'Diğer'],
                      ],
                    },
                  ],
                  ['reference', 'Dekont veya işlem numarası', 'text', { required: true }],
                ]}
                done="Ödeme kaydedildi"
                onClose={close}
                onDone={reload}
              />
            )}
            {dialog?.kind === 'refund' && (
              <FormDialog
                title={`${tl(dialog.amount)} iade edildi olarak işaretle`}
                note="Bu işlem bankadan para göndermez. İadeyi ödeme kuruluşunda yaptıktan sonra işlem numarasını yaz."
                action="orders.refundDone"
                data={(values) => ({ ...values, payment: dialog.id })}
                fields={[['reference', 'İade işlem numarası', 'text', { required: true }]]}
                submit="İade edildi"
                done="Ücret iadesi kaydedildi"
                onClose={close}
                onDone={reload}
              />
            )}
          </>
        );
      }}
    </Load>
  );
}

function List() {
  const { can, print } = useApp();
  const [query, set] = useQuery();
  const state = useLoad('orders.list', query, { every: 15_000 });
  const [picked, setPicked] = useState(new Set());
  const [shipping, setShipping] = useState(null);
  const [act, busy] = useAct();
  const { reload } = state;
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  useEffect(() => {
    window.addEventListener('mosso-printed', reload);
    return () => window.removeEventListener('mosso-printed', reload);
  }, [reload]);
  const ids = [...picked];
  const move = async (to) => {
    const out = await act(
      'orders.move',
      { ids, to },
      (o) => `${o.done.length} sipariş: ${names.order[to]}`,
    );
    if (out) {
      setPicked(new Set());
      reload();
    }
  };
  const printAll = async () => {
    const out = await call('orders.list', { ...query, page: 1, size: 500 });
    print({
      kind: 'list',
      ids: out.rows.map((row) => row.id),
      title: query.status ? `${names.order[query.status]} siparişler` : 'Sipariş listesi',
    });
  };
  const counts = state.data?.counts || {};
  const single = query.status && nextStep[query.status];
  const moves =
    { '': [...flow.slice(1), 'delivered'], shipped: ['delivered'] }[query.status || ''] || [];
  return (
    <>
      <Head title="Siparişler">
        {can('shipping.view') && (
          <Button icon={Printer} onClick={printAll} disabled={!state.data?.total}>
            Listeyi yazdır
          </Button>
        )}
        <Export list="orders" filters={query} />
      </Head>
      <Tabs
        label="Sipariş durumu"
        value={query.status || ''}
        onChange={(status) => set({ status })}
        options={tabs.map((key) => [
          key,
          names.order[key] || 'Tümü',
          key ? counts[key] || 0 : null,
        ])}
      />
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="Sipariş no, müşteri, telefon, ürün"
        />
        <label className="pick">
          <span>Tarih</span>
          <input
            type="date"
            aria-label="Başlangıç tarihi"
            value={query.from || ''}
            onChange={(event) => set({ from: event.target.value })}
          />
          <input
            type="date"
            aria-label="Bitiş tarihi"
            value={query.to || ''}
            onChange={(event) => set({ to: event.target.value })}
          />
        </label>
        <Pick
          label="Çıktı"
          value={query.printed}
          onChange={(printed) => set({ printed })}
          options={[
            ['no', 'Yazdırılmadı'],
            ['yes', 'Yazdırıldı'],
          ]}
        />
        <details className="menu">
          <summary className={`btn ${query.city || query.min || query.max ? 'on' : ''}`}>
            Diğer filtreler
          </summary>
          <div className="filter-box">
            {[
              ['city', 'Şehir', 'text'],
              ['min', 'En az tutar (TL)', 'decimal'],
              ['max', 'En çok tutar (TL)', 'decimal'],
            ].map(([key, label, mode]) => (
              <label key={key}>
                {label}
                <input
                  inputMode={mode}
                  defaultValue={query[key] || ''}
                  onBlur={(event) =>
                    event.target.value !== (query[key] || '') && set({ [key]: event.target.value })
                  }
                  onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                />
              </label>
            ))}
          </div>
        </details>
        {Object.keys(query).some(
          (key) => !['status', 'page', 'size', 'sort', 'dir'].includes(key),
        ) && (
          <Button
            small
            onClick={() =>
              set({
                search: '',
                from: '',
                to: '',
                printed: '',
                city: '',
                min: '',
                max: '',
                ids: '',
              })
            }
          >
            Filtreleri temizle
          </Button>
        )}
      </div>
      <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
        {can('orders.edit') && single && (
          <Button small tone="primary" disabled={busy} onClick={() => move(single[0])}>
            {single[1]}
          </Button>
        )}
        {can('orders.edit') && !single && moves.length > 0 && (
          <Pick
            label="Durum"
            value=""
            all="Değiştir"
            options={moves.map((key) => [key, names.order[key]])}
            onChange={(to) => to && move(to)}
          />
        )}
        {can('orders.edit') && query.status === 'ready_to_ship' && (
          <Button
            small
            tone="primary"
            icon={Truck}
            onClick={() => setShipping(state.data.rows.filter((row) => picked.has(row.id)))}
          >
            Kargoya ver
          </Button>
        )}
        {can('shipping.view') &&
          [
            ['picking', 'Toplama listesi'],
            ['slips', 'Sipariş fişi'],
            ['labels', 'Kargo etiketi'],
          ].map(([kind, label]) => (
            <Button key={kind} small icon={Printer} onClick={() => print({ kind, ids })}>
              {label}
            </Button>
          ))}
        <Export list="orders" filters={{ ids }} label="Seçilenleri aktar" />
      </Bulk>
      <Load state={state}>
        {(data) => (
          <>
            <Table
              name="orders"
              rows={data.rows}
              empty="Bu filtreye uyan sipariş yok"
              select={picked}
              onSelect={setPicked}
              onRow={(row) => go(`orders/${row.id}`)}
              sort={{ sort: query.sort || 'placed_at', dir: query.dir || 'desc' }}
              onSort={set}
              columns={[
                {
                  key: 'id',
                  label: 'Sipariş',
                  sort: true,
                  cell: (row) => (
                    <a href={href(`orders/${row.id}`)}>
                      <b>{row.id}</b>
                    </a>
                  ),
                },
                {
                  key: 'placed_at',
                  label: 'Tarih',
                  sort: true,
                  cell: (row) => dateTime(row.placed_at),
                },
                {
                  key: 'customer',
                  label: 'Müşteri',
                  sort: true,
                  cell: (row) => <Item title={row.customer} note={row.city} />,
                },
                {
                  key: 'lines',
                  label: 'Ürünler',
                  cell: (row) => (
                    <span className="goods">
                      {row.lines.slice(0, 2).map((line, i) => (
                        <span key={i}>
                          {line.qty} × {line.name}, {line.color}, {line.size}
                        </span>
                      ))}
                      {row.lines.length > 2 && <small>ve {row.lines.length - 2} ürün daha</small>}
                    </span>
                  ),
                },
                {
                  key: 'total',
                  label: 'Tutar',
                  num: true,
                  sort: true,
                  cell: (row) => tl(row.total - row.cancelled_total - row.refunded_total),
                },
                {
                  key: 'status',
                  label: 'Durum',
                  sort: true,
                  cell: (row) => (
                    <span className="badges">
                      <Status of="order" value={row.status} />
                      {row.returning && <Badge tone="warn">İade var</Badge>}
                      {row.has_note && <Badge>Not</Badge>}
                    </span>
                  ),
                },
                {
                  key: 'shipment',
                  label: 'Kargo',
                  cell: (row) =>
                    row.shipment ? (
                      <Item title={row.shipment.carrier} note={row.shipment.tracking} />
                    ) : (
                      '–'
                    ),
                },
                {
                  key: 'printed_at',
                  label: 'Çıktı',
                  cell: (row) =>
                    row.label_printed_at ? 'Etiket basıldı' : row.printed_at ? 'Fiş basıldı' : '–',
                },
                { key: 'payment_method', label: 'Ödeme', hide: true },
                { key: 'source', label: 'Kaynak', hide: true },
                { key: 'coupon', label: 'Kupon', hide: true },
              ]}
            />
            <div className="list-foot">
              {data.total > 0 && (
                <p>
                  {num(data.total)} sipariş, net {tl(data.net)}
                </p>
              )}
              <Pager total={data.total} query={query} set={set} />
            </div>
          </>
        )}
      </Load>
      {shipping && (
        <ShipDialog
          orders={shipping}
          onClose={() => setShipping(null)}
          onDone={() => {
            setPicked(new Set());
            reload();
          }}
        />
      )}
    </>
  );
}

export default function Orders() {
  const { route } = useApp();
  return route.path[1] ? <Detail key={route.path[1]} id={route.path[1]} /> : <List />;
}
