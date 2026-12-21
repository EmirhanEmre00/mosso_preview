import { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import {
  date,
  dateTime,
  go,
  href,
  num,
  pct,
  tl,
  tl0,
  toInput,
  today,
  useAct,
  useApp,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Button,
  Empty,
  Export,
  Facts,
  Fields,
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
import { VariantPicker } from './stock';

const supplierFields = [
  ['name', 'Firma adı', 'text', { required: true }],
  ['contact', 'Yetkili', 'text', { half: true }],
  ['phone', 'Telefon', 'tel', { half: true }],
  ['email', 'E-posta', 'email', { half: true }],
  ['tax_no', 'Vergi no', 'text', { half: true }],
  ['address', 'Adres', 'textarea', { rows: 2 }],
  ['lead_days', 'Tedarik süresi (gün)', 'number', { half: true, required: true }],
  ['payment_days', 'Ödeme vadesi (gün)', 'number', { half: true, required: true }],
  [
    'quality_score',
    'Kalite puanı',
    'select',
    { empty: 'Puan yok', options: [5, 4, 3, 2, 1].map((n) => [n, `${n} / 5`]) },
  ],
  ['note', 'Not', 'textarea', { rows: 2 }],
  ['active', 'Çalışmaya devam ediyoruz', 'check'],
];
function SupplierDialog({ supplier, onClose, onDone }) {
  return (
    <FormDialog
      title={supplier?.id ? supplier.name : 'Yeni tedarikçi'}
      action="purchasing.saveSupplier"
      initial={supplier || { lead_days: '14', payment_days: '30', active: true }}
      data={(v) =>
        Object.fromEntries([['id', supplier?.id], ...supplierFields.map(([key]) => [key, v[key]])])
      }
      fields={supplierFields}
      done="Tedarikçi kaydedildi"
      onClose={onClose}
      onDone={onDone}
    />
  );
}

/* A draft can be changed until it is sent to the supplier. */
function Editor({ draft, onSaved }) {
  const [query] = useQuery();
  const stock = useLoad('stock.table');
  const suppliers = useLoad('purchasing.suppliers');
  const [values, setValues] = useState(
    draft
      ? {
          supplier: String(draft.head.supplier_id),
          warehouse: draft.head.warehouse_id,
          due_on: draft.head.due_on || '',
          note: draft.head.note,
        }
      : { supplier: query.supplier || '', due_on: today(14), note: '' },
  );
  const [lines, setLines] = useState(null);
  const [act, busy] = useAct();
  const rows = stock.data?.rows;
  useEffect(() => {
    if (!rows || lines) return;
    const wanted = new Set((query.variants || '').split(',').map(Number));
    const picked = rows.filter((row) => wanted.has(row.id));
    setLines(
      draft
        ? draft.lines.map((line) => ({
            row: rows.find((r) => r.id === line.variant_id),
            qty: String(line.qty),
            cost: toInput(line.unit_cost),
          }))
        : picked.map((row) => ({
            row,
            qty: String(row.suggest || row.min_stock || 1),
            cost: toInput(row.cost),
          })),
    );
    if (!draft && picked[0]?.supplier_id)
      setValues((old) => ({ ...old, supplier: String(picked[0].supplier_id) }));
  }, [rows, lines, draft, query.variants]);
  if (!lines || !suppliers.data)
    return <Load state={stock.data ? suppliers : stock}>{() => null}</Load>;
  const shops = stock.data.warehouses.filter((w) => w.active);
  const set = (name, value) => setValues((old) => ({ ...old, [name]: value }));
  const change = (line, patch) => setLines(lines.map((x) => (x === line ? { ...x, ...patch } : x)));
  const number = (text) => Number(String(text).replace(/\./g, '').replace(',', '.')) || 0;
  const total = lines.reduce((n, line) => n + number(line.cost) * (Number(line.qty) || 0), 0);
  const supplier = suppliers.data.rows.find((row) => String(row.id) === values.supplier);
  const add = (list) =>
    setLines([
      ...lines,
      ...list.map((row) => ({
        row,
        qty: String(row.suggest || 1),
        cost: toInput(row.cost),
      })),
    ]);
  const taken = new Set(lines.map((line) => line.row.id));
  const suggested = rows.filter(
    (row) => row.suggest > 0 && !taken.has(row.id) && String(row.supplier_id) === values.supplier,
  );
  const save = async (send) => {
    const out = await act(
      'purchasing.save',
      {
        ...values,
        warehouse: values.warehouse || shops[0]?.id,
        id: draft?.head.id,
        send,
        lines: lines.map((line) => ({
          variant: line.row.id,
          qty: line.qty,
          unit_cost: line.cost,
        })),
      },
      send ? 'Sipariş verildi olarak kaydedildi' : 'Taslak kaydedildi',
    );
    if (out) onSaved(out.id || draft.head.id);
  };
  return (
    <>
      <a className="back" href={href('purchasing')}>
        <ArrowLeft size={15} aria-hidden="true" /> Satın alma
      </a>
      <Head title={draft ? `${draft.head.id} düzenle` : 'Satın alma siparişi'}>
        <Button disabled={busy} onClick={() => save(false)}>
          Taslak kaydet
        </Button>
        <Button tone="primary" disabled={busy} onClick={() => save(true)}>
          Sipariş verildi
        </Button>
      </Head>
      <div className="split">
        <Panel
          title="Ürünler"
          actions={
            suggested.length > 0 && (
              <Button small onClick={() => add(suggested)}>
                Bu tedarikçinin {num(suggested.length)} önerisini ekle
              </Button>
            )
          }
        >
          <VariantPicker rows={rows} taken={taken} onAdd={(row) => add([row])} />
          <Table
            empty="Ürün eklenmedi"
            hint="Yukarıdan ara veya stok tablosunda satır seçip buraya gönder."
            rows={lines}
            rowKey={(line) => line.row.id}
            columns={[
              {
                key: 'name',
                label: 'Ürün',
                cell: ({ row }) => (
                  <Item image={row.image} title={row.name} note={`${row.color}, ${row.size}`} />
                ),
              },
              {
                key: 'now',
                label: 'Satılabilir',
                num: true,
                cell: ({ row }) => num(row.available),
              },
              { key: 'sold', label: '30 gün satış', num: true, cell: ({ row }) => num(row.sold30) },
              {
                key: 'qty',
                label: 'Adet',
                num: true,
                cell: (line) => (
                  <input
                    className="tiny"
                    inputMode="numeric"
                    aria-label={`${line.row.sku} adet`}
                    value={line.qty}
                    onChange={(event) => change(line, { qty: event.target.value })}
                  />
                ),
              },
              {
                key: 'cost',
                label: 'Alış (TL)',
                num: true,
                cell: (line) => (
                  <input
                    className="tiny wide"
                    inputMode="decimal"
                    aria-label={`${line.row.sku} alış fiyatı`}
                    value={line.cost}
                    onChange={(event) => change(line, { cost: event.target.value })}
                  />
                ),
              },
              {
                key: 'sum',
                label: 'Tutar',
                num: true,
                cell: (line) => tl(number(line.cost) * (Number(line.qty) || 0) * 100),
              },
              {
                key: 'x',
                label: '',
                cell: (line) => (
                  <Button small onClick={() => setLines(lines.filter((x) => x !== line))}>
                    Çıkar
                  </Button>
                ),
              },
            ]}
          />
        </Panel>
        <Panel title="Sipariş bilgisi">
          <Fields
            values={values}
            set={set}
            fields={[
              [
                'supplier',
                'Tedarikçi',
                'select',
                {
                  options: suppliers.data.rows
                    .filter((row) => row.active)
                    .map((row) => [String(row.id), row.name]),
                },
              ],
              [
                'warehouse',
                'Geleceği depo',
                'select',
                { empty: false, options: shops.map((w) => [w.id, w.name]) },
              ],
              ['due_on', 'Beklenen tarih', 'date'],
              ['note', 'Not', 'textarea', { rows: 3 }],
            ]}
          />
          <Facts
            rows={[
              supplier && ['Tedarik süresi', `${num(supplier.lead_days)} gün`],
              supplier && ['Ödeme vadesi', `${num(supplier.payment_days)} gün`],
              ['Toplam (KDV hariç)', <b key="t">{tl(total * 100)}</b>],
            ]}
          />
        </Panel>
      </div>
    </>
  );
}

function ReceiveDialog({ head, lines, onClose, onDone }) {
  const open = lines.filter((line) => line.qty > line.received);
  const [rows, setRows] = useState(() =>
    Object.fromEntries(
      open.map((line) => [line.id, { accepted: String(line.qty - line.received), rejected: '0' }]),
    ),
  );
  const set = (id, patch) => setRows((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  return (
    <FormDialog
      wide
      title={`${head.id} mal kabul`}
      note="Kabul edilen adet stoğa girer. Gelmeyenler siparişte açık kalır."
      action="purchasing.receive"
      data={(values) => ({
        ...values,
        id: head.id,
        lines: open.map((line) => ({ id: line.id, ...rows[line.id] })),
      })}
      fields={[
        ['document_no', 'İrsaliye veya fatura no', 'text', { half: true }],
        ['note', 'Not', 'text', { half: true }],
      ]}
      submit="Teslim al"
      done="Mal kabul kaydedildi, stok güncellendi"
      onClose={onClose}
      onDone={onDone}
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ürün</th>
              <th className="num">Beklenen</th>
              <th className="num">Kabul</th>
              <th className="num">Ret</th>
              <th>Ret nedeni</th>
            </tr>
          </thead>
          <tbody>
            {open.map((line) => (
              <tr key={line.id}>
                <td>
                  <Item title={line.name} note={`${line.color}, ${line.size}, ${line.sku}`} />
                </td>
                <td className="num">{line.qty - line.received}</td>
                {['accepted', 'rejected'].map((key) => (
                  <td className="num" key={key}>
                    <input
                      className="tiny"
                      inputMode="numeric"
                      required
                      aria-label={`${line.sku} ${key === 'accepted' ? 'kabul' : 'ret'}`}
                      value={rows[line.id][key]}
                      onChange={(event) => set(line.id, { [key]: event.target.value })}
                    />
                  </td>
                ))}
                <td>
                  <input
                    aria-label={`${line.sku} ret nedeni`}
                    disabled={!Number(rows[line.id].rejected)}
                    value={rows[line.id].reason || ''}
                    onChange={(event) => set(line.id, { reason: event.target.value })}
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

const ledgerKinds = { bill: 'Alış borcu', payment: 'Ödeme', credit: 'Alacak veya iade' };
function Order({ id }) {
  const { can } = useApp();
  const state = useLoad('purchasing.get', { id });
  const [act, busy] = useAct();
  const [receiving, setReceiving] = useState(false);
  const [editing, setEditing] = useState(false);
  const edit = can('purchasing.edit');
  return (
    <Load state={state}>
      {(data) => {
        const { head, lines, receipts, ledger } = data;
        if (editing)
          return (
            <Editor
              draft={data}
              onSaved={() => {
                setEditing(false);
                state.reload();
              }}
            />
          );
        const move = async (to, text) =>
          (await act('purchasing.status', { id, to }, text)) && state.reload();
        return (
          <>
            <a className="back" href={href('purchasing')}>
              <ArrowLeft size={15} aria-hidden="true" /> Satın alma
            </a>
            <Head
              title={
                <>
                  {head.id} <Status of="purchase" value={head.status} />
                </>
              }
              note={`${head.supplier}, beklenen tarih ${date(head.due_on)}`}
            >
              {edit && head.status === 'draft' && (
                <>
                  <Button disabled={busy} onClick={() => move('cancelled', 'İptal edildi')}>
                    İptal et
                  </Button>
                  <Button onClick={() => setEditing(true)}>Düzenle</Button>
                  <Button
                    tone="primary"
                    disabled={busy}
                    onClick={() => move('sent', 'Sipariş verildi')}
                  >
                    Sipariş verildi
                  </Button>
                </>
              )}
              {edit && head.status === 'sent' && (
                <Button disabled={busy} onClick={() => move('cancelled', 'İptal edildi')}>
                  İptal et
                </Button>
              )}
              {edit && head.status === 'partial' && (
                <Button disabled={busy} onClick={() => move('closed', 'Eksikle kapatıldı')}>
                  Eksik kalanı kapat
                </Button>
              )}
              {edit && ['sent', 'partial'].includes(head.status) && (
                <Button tone="primary" onClick={() => setReceiving(true)}>
                  Mal kabul
                </Button>
              )}
            </Head>
            <Panel title="Ürünler">
              <Table
                rows={lines}
                foot={{
                  name: 'Toplam',
                  qty: num(lines.reduce((n, l) => n + l.qty, 0)),
                  received: num(lines.reduce((n, l) => n + l.received, 0)),
                  sum: tl(lines.reduce((n, l) => n + l.qty * l.unit_cost, 0)),
                }}
                columns={[
                  {
                    key: 'name',
                    label: 'Ürün',
                    cell: (row) => (
                      <Item
                        image={row.image}
                        title={row.name}
                        note={`${row.color}, ${row.size}, ${row.sku}`}
                      />
                    ),
                  },
                  { key: 'qty', label: 'Sipariş', num: true },
                  { key: 'received', label: 'Gelen', num: true },
                  {
                    key: 'missing',
                    label: 'Eksik',
                    num: true,
                    cell: (row) =>
                      row.qty > row.received ? (
                        <Badge tone="warn">{row.qty - row.received}</Badge>
                      ) : (
                        '0'
                      ),
                  },
                  { key: 'rejected', label: 'Reddedilen', num: true },
                  { key: 'unit_cost', label: 'Alış', num: true, cell: (r) => tl(r.unit_cost) },
                  { key: 'sum', label: 'Tutar', num: true, cell: (r) => tl(r.qty * r.unit_cost) },
                ]}
              />
            </Panel>
            <div className="grid-2">
              <Panel title="Mal kabuller">
                {receipts.length ? (
                  <ul className="timeline">
                    {receipts.map((row) => (
                      <li key={row.id}>
                        <b>{row.document_no || 'Belgesiz teslim'}</b>
                        <span>{[row.staff, row.note].filter(Boolean).join(', ')}</span>
                        <time>{dateTime(row.received_at || row.at || row.created_at)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="Henüz teslim yok" />
                )}
              </Panel>
              <Panel title="Hesap hareketleri">
                {ledger.length ? (
                  ledger.map((row) => (
                    <div className="line" key={row.id}>
                      <span>
                        {ledgerKinds[row.kind]}
                        <small>
                          {date(row.at)}
                          {row.due_on ? `, vade ${date(row.due_on)}` : ''}
                        </small>
                      </span>
                      <b>{tl(row.amount)}</b>
                    </div>
                  ))
                ) : (
                  <Empty title="Kayıt yok" />
                )}
              </Panel>
            </div>
            {receiving && (
              <ReceiveDialog
                head={head}
                lines={lines}
                onClose={() => setReceiving(false)}
                onDone={state.reload}
              />
            )}
          </>
        );
      }}
    </Load>
  );
}

function Supplier({ id }) {
  const { can } = useApp();
  const state = useLoad('purchasing.supplier', { id });
  const [dialog, setDialog] = useState('');
  return (
    <Load state={state}>
      {({ head, ledger, prices, orders }) => (
        <>
          <a className="back" href={href('purchasing?tab=suppliers')}>
            <ArrowLeft size={15} aria-hidden="true" /> Tedarikçiler
          </a>
          <Head
            title={head.name}
            note={[head.contact, head.phone, head.email].filter(Boolean).join(', ')}
          >
            {can('finance.edit') && (
              <Button onClick={() => setDialog('ledger')}>Ödeme veya borç ekle</Button>
            )}
            {can('purchasing.edit') && (
              <>
                <Button onClick={() => setDialog('edit')}>Düzenle</Button>
                <Button
                  tone="primary"
                  onClick={() => go('purchasing/yeni', { supplier: String(head.id) })}
                >
                  Sipariş ver
                </Button>
              </>
            )}
          </Head>
          <div className="grid-2">
            <Panel title="Performans">
              <Facts
                rows={[
                  ['Sipariş / gelen parça', `${num(head.orders)} / ${num(head.received)}`],
                  ['Zamanında teslim', pct(head.on_time)],
                  [
                    'Gerçek teslim süresi',
                    head.actual_lead == null
                      ? '–'
                      : `${num(head.actual_lead)} gün (söz verilen ${num(head.lead_days)})`,
                  ],
                  ['Eksiksiz teslim', pct(head.fill_rate)],
                  ['Kabul etmediğimiz', pct(head.reject_rate)],
                  ['Müşteriden dönen', pct(head.return_rate)],
                  ['Kalite puanı', head.quality_score ? `${head.quality_score} / 5` : '–'],
                  ['Fiyat endeksi', `${num(head.cost_index)} (100 ortalama)`],
                ]}
              />
            </Panel>
            <Panel title="Hesap">
              <Facts
                rows={[
                  ['Toplam alış', tl(head.billed)],
                  ['Ödenen', tl(head.paid)],
                  ['Kalan borç', <b key="b">{tl(head.balance)}</b>],
                  [
                    'Vadesi geçen',
                    head.overdue ? <Badge tone="bad">{tl(head.overdue)}</Badge> : 'Yok',
                  ],
                  ['Ödeme vadesi', `${num(head.payment_days)} gün`],
                ]}
              />
            </Panel>
          </div>
          <Panel title="Siparişler">
            <Table
              rows={orders}
              empty="Sipariş yok"
              limit={10}
              onRow={(row) => go(`purchasing/${row.id}`)}
              columns={[
                {
                  key: 'id',
                  label: 'Sipariş',
                  cell: (r) => <a href={href(`purchasing/${r.id}`)}>{r.id}</a>,
                },
                { key: 'created_at', label: 'Tarih', sort: true, cell: (r) => date(r.created_at) },
                { key: 'due_on', label: 'Beklenen', cell: (r) => date(r.due_on) },
                { key: 'total', label: 'Tutar', num: true, sort: true, cell: (r) => tl(r.total) },
                {
                  key: 'status',
                  label: 'Durum',
                  cell: (r) => <Status of="purchase" value={r.status} />,
                },
              ]}
            />
          </Panel>
          <div className="grid-2">
            <Panel title="Fiyat geçmişi">
              <Table
                rows={prices}
                empty="Fiyat kaydı yok"
                limit={12}
                columns={[
                  { key: 'name', label: 'Ürün', sort: true },
                  { key: 'at', label: 'Tarih', sort: true, cell: (r) => date(r.at) },
                  {
                    key: 'unit_cost',
                    label: 'Alış',
                    num: true,
                    sort: true,
                    cell: (r) => tl(r.unit_cost),
                  },
                  {
                    key: 'before',
                    label: 'Değişim',
                    num: true,
                    cell: (r) =>
                      r.before
                        ? pct(Math.round(((r.unit_cost - r.before) / r.before) * 1000) / 10)
                        : '–',
                  },
                ]}
              />
            </Panel>
            <Panel title="Hesap hareketleri">
              <Table
                rows={ledger}
                empty="Hareket yok"
                limit={12}
                columns={[
                  { key: 'at', label: 'Tarih', cell: (r) => date(r.at) },
                  {
                    key: 'kind',
                    label: 'Kayıt',
                    cell: (r) => (
                      <Item title={ledgerKinds[r.kind]} note={r.reference || r.purchase_id} />
                    ),
                  },
                  { key: 'due_on', label: 'Vade', cell: (r) => date(r.due_on) },
                  {
                    key: 'amount',
                    label: 'Tutar',
                    num: true,
                    cell: (r) => `${r.kind === 'bill' ? '' : '−'}${tl(r.amount)}`,
                  },
                ]}
              />
            </Panel>
          </div>
          {dialog === 'edit' && (
            <SupplierDialog supplier={head} onClose={() => setDialog('')} onDone={state.reload} />
          )}
          {dialog === 'ledger' && (
            <FormDialog
              title={`${head.name} hesabı`}
              note="Bu kayıt banka işlemi yapmaz, yalnızca hesabı günceller."
              action="purchasing.ledger"
              initial={{ kind: 'payment', at: today(), due_on: today(head.payment_days) }}
              data={(values) => ({ ...values, supplier: head.id })}
              fields={[
                ['kind', 'Kayıt', 'select', { empty: false, options: Object.entries(ledgerKinds) }],
                ['amount', 'Tutar (TL)', 'money', { required: true, half: true }],
                ['at', 'Tarih', 'date', { required: true, half: true }],
                ['due_on', 'Vade', 'date', { show: (v) => v.kind === 'bill' }],
                ['reference', 'Belge veya dekont no', 'text'],
                ['note', 'Not', 'text'],
              ]}
              done="Kayıt eklendi"
              onClose={() => setDialog('')}
              onDone={state.reload}
            />
          )}
        </>
      )}
    </Load>
  );
}

function Suppliers() {
  const { can } = useApp();
  const state = useLoad('purchasing.suppliers');
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Load state={state}>
        {(data) => (
          <Table
            name="suppliers"
            rows={data.rows}
            empty="Tedarikçi yok"
            onRow={(row) => go(`purchasing/tedarikci/${row.id}`)}
            columns={[
              {
                key: 'name',
                label: 'Tedarikçi',
                sort: true,
                cell: (row) => (
                  <Item
                    title={row.name}
                    to={href(`purchasing/tedarikci/${row.id}`)}
                    note={row.address}
                  />
                ),
              },
              {
                key: 'cost_index',
                label: 'Fiyat endeksi',
                num: true,
                sort: true,
                cell: (r) => num(r.cost_index),
              },
              {
                key: 'on_time',
                label: 'Zamanında',
                num: true,
                sort: true,
                cell: (r) => pct(r.on_time),
              },
              {
                key: 'actual_lead',
                label: 'Teslim süresi',
                num: true,
                sort: true,
                cell: (r) => (r.actual_lead == null ? '–' : `${num(r.actual_lead)} gün`),
              },
              {
                key: 'fill_rate',
                label: 'Eksiksiz',
                num: true,
                sort: true,
                cell: (r) => pct(r.fill_rate),
              },
              {
                key: 'reject_rate',
                label: 'Ret',
                num: true,
                sort: true,
                cell: (r) => pct(r.reject_rate),
              },
              {
                key: 'return_rate',
                label: 'Müşteri iadesi',
                num: true,
                sort: true,
                cell: (r) => pct(r.return_rate),
              },
              { key: 'quality_score', label: 'Puan', num: true, sort: true },
              {
                key: 'billed',
                label: 'Toplam alış',
                num: true,
                sort: true,
                cell: (r) => tl0(r.billed),
              },
              {
                key: 'balance',
                label: 'Kalan borç',
                num: true,
                sort: true,
                cell: (r) => tl(r.balance),
              },
              {
                key: 'overdue',
                label: 'Vadesi geçen',
                num: true,
                sort: true,
                cell: (r) => (r.overdue ? <Badge tone="bad">{tl(r.overdue)}</Badge> : '–'),
              },
            ]}
          />
        )}
      </Load>
      {can('purchasing.edit') && (
        <Button icon={Plus} onClick={() => setAdding(true)}>
          Tedarikçi ekle
        </Button>
      )}
      {adding && <SupplierDialog onClose={() => setAdding(false)} onDone={state.reload} />}
    </>
  );
}

function List() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const onSuppliers = query.tab === 'suppliers';
  const state = useLoad('purchasing.list', query, { skip: onSuppliers });
  const suppliers = useLoad('purchasing.suppliers');
  return (
    <>
      <Head title="Satın alma">
        <Export list="suppliers" label="Tedarikçileri aktar" />
        {can('purchasing.edit') && (
          <Button tone="primary" icon={Plus} onClick={() => go('purchasing/yeni')}>
            Sipariş oluştur
          </Button>
        )}
      </Head>
      <Tabs
        value={onSuppliers ? 'suppliers' : query.status || ''}
        onChange={(key) => go('purchasing', key === 'suppliers' ? { tab: key } : { status: key })}
        options={[
          ['', 'Bütün siparişler'],
          ['open', 'Bekleyen'],
          ['late', 'Geciken'],
          ['draft', 'Taslak'],
          ['suppliers', 'Tedarikçiler'],
        ]}
      />
      {onSuppliers ? (
        <Suppliers />
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Sipariş no veya tedarikçi"
            />
            <Pick
              label="Tedarikçi"
              value={query.supplier}
              onChange={(supplier) => set({ supplier })}
              options={(suppliers.data?.rows || []).map((row) => [String(row.id), row.name])}
            />
          </div>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="purchases"
                  rows={data.rows}
                  empty="Bu filtreye uyan sipariş yok"
                  onRow={(row) => go(`purchasing/${row.id}`)}
                  columns={[
                    {
                      key: 'id',
                      label: 'Sipariş',
                      cell: (row) => (
                        <Item
                          title={row.id}
                          to={href(`purchasing/${row.id}`)}
                          note={date(row.created_at)}
                        />
                      ),
                    },
                    { key: 'supplier', label: 'Tedarikçi' },
                    {
                      key: 'due_on',
                      label: 'Beklenen',
                      cell: (row) => (
                        <span className="badges">
                          {date(row.due_on)}
                          {row.late && <Badge tone="bad">Gecikti</Badge>}
                        </span>
                      ),
                    },
                    {
                      key: 'received',
                      label: 'Gelen',
                      num: true,
                      cell: (row) => `${num(row.received)} / ${num(row.qty)}`,
                    },
                    { key: 'total', label: 'Tutar', num: true, cell: (row) => tl(row.total) },
                    {
                      key: 'status',
                      label: 'Durum',
                      cell: (row) => <Status of="purchase" value={row.status} />,
                    },
                    { key: 'warehouse', label: 'Depo', hide: true },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
    </>
  );
}

export default function Purchasing() {
  const { route } = useApp();
  const [, page, id] = route.path;
  if (page === 'yeni') return <Editor onSaved={(saved) => go(`purchasing/${saved}`)} />;
  if (page === 'tedarikci') return <Supplier key={id} id={id} />;
  if (page) return <Order key={page} id={page} />;
  return <List />;
}
