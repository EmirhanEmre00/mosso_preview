import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  date,
  dateTime,
  go,
  href,
  monthName,
  num,
  pct,
  tl,
  tl0,
  tlShort,
  toInput,
  today,
  useApp,
  useAct,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Bulk,
  Button,
  Change,
  Empty,
  Export,
  Facts,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Panel,
  Pick,
  RangePicker,
  SearchBox,
  Table,
  Tabs,
  rangeOf,
} from '../ui';
import { Bars, Trend, series } from '../charts';

const providers = {
  test: 'Deneme ödemesi',
  havale: 'Havale',
  kapida: 'Kapıda ödeme',
  diger: 'Diğer',
};
/* key, label, sign, note, strong */
const statement = [
  ['gross_sales', 'Satışlar', 1, 'KDV dahil, indirim düşülmüş'],
  ['returns', 'İadeler', -1],
  ['net_sales', 'Net satış', 1, 'KDV dahil', true],
  ['vat', 'Satış KDV’si', -1],
  ['revenue', 'Net gelir', 1, 'KDV hariç', true],
  ['cost', 'Ürün maliyeti', -1],
  ['gross_profit', 'Brüt kâr', 1, '', true],
  ['shipping_cost', 'Kargo', -1],
  ['return_cost', 'İade kargosu', -1],
  ['fees', 'Ödeme komisyonu', -1],
  ['losses', 'Hasarlı ve kayıp ürün', -1],
  ['ads', 'Reklam', -1],
  ['other_expenses', 'Diğer giderler', -1],
  ['net_profit', 'Net kâr', 1, 'Kurumlar veya gelir vergisi öncesi', true],
];

function Summary({ query }) {
  const { can } = useApp();
  const state = useLoad('finance.summary', rangeOf(query));
  const [tax, setTax] = useState(false);
  return (
    <Load state={state}>
      {(data) => (
        <div className="split">
          <div>
            <Panel
              title="Gelir tablosu"
              note={`${date(data.range.from)} ile ${date(data.range.to)} arası`}
            >
              <Table
                rows={statement.map(([key, label, sign, note, strong]) => ({
                  id: key,
                  label,
                  note,
                  strong,
                  now: sign * data.current[key],
                  before: sign * data.before[key],
                  cost: sign < 0,
                }))}
                columns={[
                  {
                    key: 'label',
                    label: 'Kalem',
                    cell: (row) =>
                      row.strong ? (
                        <Item title={row.label} note={row.note} />
                      ) : (
                        <span className="indent">
                          {row.label}
                          {row.note && <small>{row.note}</small>}
                        </span>
                      ),
                  },
                  {
                    key: 'now',
                    label: 'Bu dönem',
                    num: true,
                    cell: (row) => (row.strong ? <b>{tl(row.now)}</b> : tl(row.now)),
                  },
                  {
                    key: 'before',
                    label: 'Önceki dönem',
                    num: true,
                    cell: (row) => tl(row.before),
                  },
                  {
                    key: 'change',
                    label: 'Değişim',
                    num: true,
                    cell: (row) =>
                      row.before ? (
                        <Change
                          now={Math.abs(row.now)}
                          before={Math.abs(row.before)}
                          invert={row.cost}
                          bare
                        />
                      ) : (
                        '–'
                      ),
                  },
                ]}
              />
            </Panel>
            <Panel title="Son 12 ay">
              <Trend
                title="Aylara göre gelir ve gider"
                labels={data.months.map((row) => monthName(row.month))}
                format={tl}
                short={tlShort}
                lines={[
                  {
                    name: 'Net gelir',
                    color: series[0],
                    values: data.months.map((r) => r.revenue),
                  },
                  {
                    name: 'Toplam gider',
                    color: series[1],
                    values: data.months.map((r) => r.costs),
                  },
                  { name: 'Net kâr', color: series[2], values: data.months.map((r) => r.profit) },
                ]}
              />
              <details className="as-table">
                <summary>Tablo olarak göster</summary>
                <Table
                  rows={data.months}
                  rowKey={(row) => row.month}
                  columns={[
                    { key: 'month', label: 'Ay', cell: (r) => monthName(r.month) },
                    { key: 'revenue', label: 'Net gelir', num: true, cell: (r) => tl0(r.revenue) },
                    { key: 'costs', label: 'Gider', num: true, cell: (r) => tl0(r.costs) },
                    { key: 'profit', label: 'Net kâr', num: true, cell: (r) => tl0(r.profit) },
                  ]}
                />
              </details>
            </Panel>
          </div>
          <div>
            <Panel title="Oranlar">
              <Facts
                rows={[
                  ['Net kâr oranı', pct(data.current.margin)],
                  ['Sipariş', num(data.current.orders)],
                  ['Ortalama sepet', tl(data.current.basket)],
                  ['Satılan parça', num(data.current.units)],
                  ['Verilen indirim', tl(data.current.discounts)],
                  ['Giderlerdeki KDV', tl(data.current.expense_vat)],
                ]}
              />
            </Panel>
            <Panel title="Giderler">
              {data.groups.length ? (
                <Bars
                  label="Gider türleri"
                  format={tl0}
                  rows={data.groups.map((row) => ({ name: row.category, value: row.amount }))}
                />
              ) : (
                <Empty title="Bu dönemde gider yok" />
              )}
            </Panel>
            <Panel
              title="Vergi ve komisyon oranları"
              note="Giyimde uygulanacak KDV oranını mali müşavirine onaylat."
              actions={
                can('finance.edit') && (
                  <Button small onClick={() => setTax(true)}>
                    Değiştir
                  </Button>
                )
              }
            >
              <Facts
                rows={[
                  ['Yeni ürünlerde KDV', pct(data.tax.default_vat)],
                  ['Kargo KDV’si', pct(data.tax.shipping_vat)],
                  ['Ödeme komisyonu', pct(data.tax.commission)],
                ]}
              />
            </Panel>
          </div>
          {tax && (
            <FormDialog
              title="Vergi ve komisyon oranları"
              action="finance.saveTax"
              initial={Object.fromEntries(
                Object.entries(data.tax).map(([key, value]) => [
                  key,
                  String(value).replace('.', ','),
                ]),
              )}
              fields={[
                ['default_vat', 'Ürün KDV oranı (%)', 'money', { required: true }],
                ['shipping_vat', 'Kargo KDV oranı (%)', 'money', { required: true }],
                ['commission', 'Ödeme komisyonu (%)', 'money', { required: true }],
                [
                  'apply',
                  'Bütün ürünlerin KDV oranını da değiştir',
                  'check',
                  { hint: 'Eski siparişler değişmez.' },
                ],
              ]}
              done="Oranlar kaydedildi"
              onClose={() => setTax(false)}
              onDone={state.reload}
            />
          )}
        </div>
      )}
    </Load>
  );
}

function Profit({ query }) {
  const { can } = useApp();
  const state = useLoad('finance.products', rangeOf(query));
  return (
    <Load state={state}>
      {(data) => (
        <>
          <p className="lead">
            Kargo, komisyon ve iade giderleri satış tutarına göre ürünlere paylaştırılır. Kira,
            personel ve reklam gibi genel giderler burada yoktur.
          </p>
          <Table
            name="profit"
            rows={data.rows}
            empty="Bu dönemde satış yok"
            limit={100}
            onRow={can('products.view') ? (row) => go(`products/${row.id}`) : undefined}
            foot={{
              name: 'Toplam',
              ...Object.fromEntries(
                ['net', 'discounts', 'vat', 'cost', 'shared', 'profit'].map((key) => [
                  key,
                  tl0(data.rows.reduce((n, row) => n + row[key], 0)),
                ]),
              ),
            }}
            columns={[
              {
                key: 'name',
                label: 'Ürün',
                sort: true,
                cell: (row) => <Item image={row.image} title={row.name} note={row.category} />,
              },
              { key: 'sold', label: 'Satılan', num: true, sort: true },
              { key: 'returned', label: 'İade', num: true, sort: true },
              { key: 'net', label: 'Net satış', num: true, sort: true, cell: (r) => tl0(r.net) },
              {
                key: 'discounts',
                label: 'İndirim',
                num: true,
                sort: true,
                hide: true,
                cell: (r) => tl0(r.discounts),
              },
              { key: 'vat', label: 'KDV', num: true, sort: true, cell: (r) => tl0(r.vat) },
              { key: 'cost', label: 'Maliyet', num: true, sort: true, cell: (r) => tl0(r.cost) },
              {
                key: 'shared',
                label: 'Kargo ve komisyon',
                num: true,
                sort: true,
                cell: (r) => tl0(r.shared),
              },
              {
                key: 'profit',
                label: 'Kâr',
                num: true,
                sort: true,
                cell: (r) => <b>{tl0(r.profit)}</b>,
              },
              {
                key: 'margin',
                label: 'Kâr oranı',
                num: true,
                sort: true,
                cell: (r) => pct(r.margin),
              },
            ]}
          />
        </>
      )}
    </Load>
  );
}

function Expenses({ query, set }) {
  const { can } = useApp();
  const state = useLoad('finance.expenses', { ...query, ...rangeOf(query) });
  const campaigns = useLoad('campaigns.list', {}, { skip: !can('campaigns.view') });
  const [dialog, setDialog] = useState(null);
  const [removing, setRemoving] = useState(null);
  const edit = can('finance.edit');
  useEffect(() => {
    if (!query.new || !edit) return;
    setDialog({});
    set({ new: '' });
  }, [query.new, edit, set]);
  return (
    <>
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="Firma, belge no, not"
        />
        <Pick
          label="Tür"
          value={query.category}
          onChange={(category) => set({ category })}
          options={state.data?.categories || []}
        />
        <div className="push" />
        {edit && (
          <Button tone="primary" icon={Plus} onClick={() => setDialog({})}>
            Gider ekle
          </Button>
        )}
      </div>
      <Load state={state}>
        {(data) => (
          <>
            <Table
              name="expenses"
              rows={data.rows}
              empty="Bu dönemde gider yok"
              onRow={edit ? setDialog : undefined}
              foot={{ on_date: 'Toplam', amount: tl(data.amount) }}
              sort={{ sort: query.sort || 'on_date', dir: query.dir || 'desc' }}
              onSort={set}
              columns={[
                { key: 'on_date', label: 'Tarih', sort: true, cell: (r) => date(r.on_date) },
                { key: 'category', label: 'Tür' },
                {
                  key: 'vendor',
                  label: 'Firma',
                  cell: (r) => <Item title={r.vendor || '–'} note={r.note} />,
                },
                { key: 'document_no', label: 'Belge', cell: (r) => r.document_no || '–' },
                { key: 'campaign', label: 'Kampanya', cell: (r) => r.campaign || '–' },
                { key: 'vat', label: 'KDV', num: true, cell: (r) => tl(r.vat) },
                { key: 'amount', label: 'Tutar', num: true, sort: true, cell: (r) => tl(r.amount) },
              ]}
            />
            <Pager total={data.total} query={query} set={set} />
            {dialog && (
              <FormDialog
                title={dialog.id ? 'Gideri düzenle' : 'Gider ekle'}
                action="finance.saveExpense"
                initial={
                  dialog.id
                    ? {
                        ...dialog,
                        amount: toInput(dialog.amount),
                        vat: toInput(dialog.vat),
                        campaign: dialog.campaign_id || '',
                      }
                    : { on_date: today() }
                }
                data={(v) => ({
                  id: dialog.id,
                  ...Object.fromEntries(
                    [
                      'on_date',
                      'category',
                      'vendor',
                      'amount',
                      'vat',
                      'campaign',
                      'document_no',
                      'note',
                    ].map((key) => [key, v[key]]),
                  ),
                })}
                fields={[
                  ['on_date', 'Tarih', 'date', { required: true, half: true }],
                  [
                    'category',
                    'Tür',
                    'select',
                    { required: true, half: true, options: data.categories.map((c) => [c, c]) },
                  ],
                  ['amount', 'Tutar (TL, KDV dahil)', 'money', { required: true, half: true }],
                  ['vat', 'İçindeki KDV (TL)', 'money', { half: true }],
                  ['vendor', 'Firma', 'text', { half: true }],
                  ['document_no', 'Belge no', 'text', { half: true }],
                  [
                    'campaign',
                    'Kampanya',
                    'select',
                    {
                      empty: 'Yok',
                      show: (v) => v.category === 'Reklam',
                      options: (campaigns.data?.rows || []).map((c) => [c.id, c.name]),
                    },
                  ],
                  ['note', 'Not', 'text'],
                ]}
                done="Gider kaydedildi"
                onClose={() => setDialog(null)}
                onDone={state.reload}
              >
                {dialog.id && can('finance.delete') && (
                  <Button
                    small
                    onClick={() => {
                      setRemoving(dialog);
                      setDialog(null);
                    }}
                  >
                    Bu gideri sil
                  </Button>
                )}
              </FormDialog>
            )}
            {removing && (
              <FormDialog
                title="Gider silinsin mi?"
                note={`${removing.category}, ${removing.vendor || 'firma yok'}, ${tl(removing.amount)}. Silinen kayıt yalnızca işlem geçmişinde kalır.`}
                action="finance.deleteExpense"
                data={() => ({ id: removing.id })}
                tone="danger"
                submit="Sil"
                done="Gider silindi"
                onClose={() => setRemoving(null)}
                onDone={state.reload}
              />
            )}
          </>
        )}
      </Load>
    </>
  );
}

function Payments({ query, set }) {
  const { can } = useApp();
  const state = useLoad('finance.payments', { ...query, ...rangeOf(query) });
  const [picked, setPicked] = useState(new Set());
  const [dialog, setDialog] = useState('');
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  return (
    <Load state={state}>
      {(data) => (
        <>
          <Panel title="Ödeme kanalları">
            <Table
              rows={data.providers}
              rowKey={(row) => row.provider}
              empty="Bu dönemde ödeme yok"
              columns={[
                {
                  key: 'provider',
                  label: 'Kanal',
                  cell: (row) => (
                    <span className="badges">
                      <b>{providers[row.provider] || row.provider}</b>
                      {row.test && <Badge tone="warn">Gerçek para değil</Badge>}
                    </span>
                  ),
                },
                { key: 'charged', label: 'Tahsilat', num: true, cell: (r) => tl(r.charged) },
                { key: 'refunded', label: 'İade', num: true, cell: (r) => tl(r.refunded) },
                {
                  key: 'refund_pending',
                  label: 'Bekleyen iade',
                  num: true,
                  cell: (r) => tl(r.refund_pending),
                },
                { key: 'fees', label: 'Komisyon', num: true, cell: (r) => tl(r.fees) },
                {
                  key: 'unsettled',
                  label: 'Hesaba geçmeyen',
                  num: true,
                  cell: (r) => <b>{tl(r.unsettled)}</b>,
                },
              ]}
            />
          </Panel>
          <div className="toolbar">
            <Pick
              label="Durum"
              value={query.state}
              onChange={(value) => set({ state: value })}
              options={[
                ['unsettled', 'Hesaba geçmeyen'],
                ['refund_pending', 'Bekleyen iade'],
              ]}
            />
            <Pick
              label="Kanal"
              value={query.provider}
              onChange={(provider) => set({ provider })}
              options={data.providers.map((r) => [r.provider, providers[r.provider] || r.provider])}
            />
          </div>
          <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
            {can('finance.edit') && (
              <Button small tone="primary" onClick={() => setDialog('settle')}>
                Banka hesabına geçti
              </Button>
            )}
          </Bulk>
          <Table
            name="payments"
            rows={data.rows}
            empty="Bu filtreye uyan ödeme yok"
            select={picked}
            onSelect={setPicked}
            sort={{ sort: query.sort || 'at', dir: query.dir || 'desc' }}
            onSort={set}
            columns={[
              { key: 'at', label: 'Tarih', sort: true, cell: (r) => dateTime(r.at) },
              {
                key: 'order_id',
                label: 'Sipariş',
                cell: (r) => (
                  <Item
                    title={r.order_id}
                    to={can('orders.view') ? href(`orders/${r.order_id}`) : undefined}
                    note={r.customer}
                  />
                ),
              },
              {
                key: 'kind',
                label: 'Tür',
                cell: (r) => (r.kind === 'refund' ? 'İade' : 'Tahsilat'),
              },
              { key: 'reference', label: 'İşlem no', cell: (r) => r.reference || '–' },
              { key: 'fee', label: 'Komisyon', num: true, cell: (r) => tl(r.fee) },
              {
                key: 'amount',
                label: 'Tutar',
                num: true,
                sort: true,
                cell: (r) => `${r.kind === 'refund' ? '−' : ''}${tl(r.amount)}`,
              },
              {
                key: 'settled_on',
                label: 'Hesaba geçiş',
                cell: (r) =>
                  r.status === 'pending' ? (
                    <Badge tone="warn">İade bekliyor</Badge>
                  ) : r.settled_on ? (
                    date(r.settled_on)
                  ) : (
                    <Badge>Bekliyor</Badge>
                  ),
              },
            ]}
          />
          <Pager total={data.total} query={query} set={set} />
          {dialog === 'settle' && (
            <FormDialog
              title={`${picked.size} ödeme hesaba geçti`}
              note="Banka hareketlerinde gördüğün tarihi yaz."
              action="finance.settle"
              initial={{ on: today() }}
              data={({ on }) => ({ on, ids: [...picked] })}
              fields={[['on', 'Hesaba geçiş tarihi', 'date', { required: true }]]}
              done={(out) => `${out.count} ödeme eşleştirildi`}
              onClose={() => setDialog('')}
              onDone={() => {
                setPicked(new Set());
                state.reload();
              }}
            />
          )}
        </>
      )}
    </Load>
  );
}

function Invoices({ query, set }) {
  const { can } = useApp();
  const state = useLoad('finance.invoices', query);
  const [dialog, setDialog] = useState(null);
  return (
    <Load state={state}>
      {(data) => (
        <>
          <p className="notice">
            e-Fatura ve e-Arşiv bağlantısı yok, panel fatura kesmez. Faturayı yetkili serviste
            kestikten sonra numarasını buraya kaydet.
          </p>
          <Panel title="Faturası girilmemiş siparişler" note={`${num(data.missing_total)} sipariş`}>
            <Table
              rows={data.missing}
              limit={20}
              empty="Eksik fatura yok"
              columns={[
                {
                  key: 'id',
                  label: 'Sipariş',
                  cell: (r) => (
                    <Item
                      title={r.id}
                      to={can('orders.view') ? href(`orders/${r.id}`) : undefined}
                      note={r.customer}
                    />
                  ),
                },
                { key: 'placed_at', label: 'Tarih', sort: true, cell: (r) => date(r.placed_at) },
                { key: 'amount', label: 'Tutar', num: true, sort: true, cell: (r) => tl(r.amount) },
                { key: 'vat', label: 'KDV', num: true, cell: (r) => tl(r.vat) },
                can('finance.edit') && {
                  key: 'x',
                  label: 'İşlem',
                  cell: (r) => (
                    <Button small onClick={() => setDialog(r)}>
                      Numara gir
                    </Button>
                  ),
                },
              ]}
            />
          </Panel>
          <Panel title="Kayıtlı faturalar">
            <Table
              rows={data.rows}
              empty="Fatura kaydı yok"
              columns={[
                { key: 'number', label: 'Numara', cell: (r) => <b>{r.number}</b> },
                { key: 'kind', label: 'Tür', cell: (r) => data.kinds[r.kind] },
                { key: 'order_id', label: 'Sipariş' },
                { key: 'issued_on', label: 'Tarih', cell: (r) => date(r.issued_on) },
                { key: 'vat', label: 'KDV', num: true, cell: (r) => tl(r.vat) },
                { key: 'amount', label: 'Tutar', num: true, cell: (r) => tl(r.amount) },
              ]}
            />
            <Pager total={data.rows[0]?.full_count || 0} query={query} set={set} />
          </Panel>
          {dialog && (
            <FormDialog
              title={`${dialog.id} faturası`}
              action="finance.saveInvoice"
              initial={{
                kind: 'e_archive',
                issued_on: today(),
                amount: toInput(dialog.amount),
                vat: toInput(dialog.vat),
              }}
              data={(values) => ({ ...values, order: dialog.id })}
              fields={[
                ['number', 'Fatura numarası', 'text', { required: true }],
                [
                  'kind',
                  'Tür',
                  'select',
                  { empty: false, half: true, options: Object.entries(data.kinds) },
                ],
                ['issued_on', 'Fatura tarihi', 'date', { half: true, required: true }],
                ['amount', 'Tutar (TL)', 'money', { half: true, required: true }],
                ['vat', 'KDV (TL)', 'money', { half: true, required: true }],
              ]}
              done="Fatura numarası kaydedildi"
              onClose={() => setDialog(null)}
              onDone={state.reload}
            />
          )}
        </>
      )}
    </Load>
  );
}

const exportsOf = {
  '': ['sales', 'Satış dökümü'],
  products: ['profit', 'Ürün kârını aktar'],
  expenses: ['expenses', 'Giderleri aktar'],
  payments: ['payments', 'Ödemeleri aktar'],
  invoices: ['invoices', 'Faturaları aktar'],
};
export default function Finance() {
  const [query, set] = useQuery();
  const tab = query.tab || '';
  const [list, label] = exportsOf[tab] || exportsOf[''];
  return (
    <>
      <Head title="Finans">
        {tab !== 'invoices' && <RangePicker query={query} set={set} />}
        <Export list={list} label={label} filters={{ ...query, ...rangeOf(query) }} />
      </Head>
      <Tabs
        value={tab}
        onChange={(key) =>
          go('finance', { tab: key, range: query.range, from: query.from, to: query.to })
        }
        options={[
          ['', 'Gelir ve gider'],
          ['products', 'Ürün kârlılığı'],
          ['expenses', 'Giderler'],
          ['payments', 'Ödemeler'],
          ['invoices', 'Faturalar'],
        ]}
      />
      {tab === 'products' ? (
        <Profit query={query} />
      ) : tab === 'expenses' ? (
        <Expenses query={query} set={set} />
      ) : tab === 'payments' ? (
        <Payments query={query} set={set} />
      ) : tab === 'invoices' ? (
        <Invoices query={query} set={set} />
      ) : (
        <Summary query={query} />
      )}
    </>
  );
}
