import { useEffect, useState } from 'react';
import { Plus, Printer } from 'lucide-react';
import {
  date,
  dateTime,
  href,
  names,
  num,
  pct,
  tl,
  toInput,
  useApp,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Bulk,
  Button,
  Export,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Pick,
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';

function Carriers({ state }) {
  const { can } = useApp();
  const [editing, setEditing] = useState(null);
  return (
    <>
      <p className="lead">
        Fiyatlar anlaşma fiyatlarındır, gönderi maliyeti desiye göre buradan hesaplanır. Henüz
        hiçbir firmanın API bağlantısı yok; takip numarası ve durumlar elle girilir.
      </p>
      <Load state={state}>
        {(data) => (
          <Table
            name="carriers"
            rows={data.rows}
            onRow={can('shipping.edit') ? setEditing : undefined}
            columns={[
              {
                key: 'name',
                label: 'Firma',
                sort: true,
                cell: (row) => (
                  <span className="badges">
                    <b>{row.name}</b>
                    {!row.active && <Badge>Kapalı</Badge>}
                  </span>
                ),
              },
              {
                key: 'base_price',
                label: 'Taban fiyat',
                num: true,
                sort: true,
                cell: (row) => (
                  <>
                    {tl(row.base_price)}
                    <small>{num(row.desi_included)} desi dahil</small>
                  </>
                ),
              },
              {
                key: 'price_per_desi',
                label: 'Ek desi',
                num: true,
                cell: (r) => tl(r.price_per_desi),
              },
              { key: 'return_price', label: 'İade', num: true, cell: (r) => tl(r.return_price) },
              {
                key: 'shipments',
                label: 'Gönderi',
                num: true,
                sort: true,
                cell: (r) => num(r.shipments),
              },
              {
                key: 'average_cost',
                label: 'Ortalama maliyet',
                num: true,
                sort: true,
                cell: (r) => tl(r.average_cost),
              },
              {
                key: 'average_days',
                label: 'Ortalama teslim',
                num: true,
                sort: true,
                cell: (r) => (r.average_days == null ? '–' : `${num(r.average_days)} gün`),
              },
              {
                key: 'on_time',
                label: 'Zamanında',
                num: true,
                sort: true,
                cell: (r) => pct(r.on_time),
              },
              {
                key: 'problem_rate',
                label: 'Sorunlu',
                num: true,
                sort: true,
                cell: (r) => pct(r.problem_rate),
              },
            ]}
          />
        )}
      </Load>
      {can('shipping.edit') && (
        <Button icon={Plus} onClick={() => setEditing({ active: true, desi_included: 1 })}>
          Kargo firması ekle
        </Button>
      )}
      {editing && (
        <FormDialog
          title={editing.id ? editing.name : 'Yeni kargo firması'}
          action="shipping.saveCarrier"
          initial={{
            ...editing,
            ...Object.fromEntries(
              ['base_price', 'price_per_desi', 'return_price'].map((key) => [
                key,
                toInput(editing[key] ?? 0),
              ]),
            ),
          }}
          data={(v) => ({
            id: editing.id,
            name: v.name,
            tracking_url: v.tracking_url,
            base_price: v.base_price,
            desi_included: v.desi_included,
            price_per_desi: v.price_per_desi,
            return_price: v.return_price,
            promised_days: v.promised_days,
            active: v.active,
          })}
          fields={[
            ['name', 'Firma adı', 'text', { required: true }],
            ['tracking_url', 'Takip sayfası', 'url', { placeholder: 'https://' }],
            ['base_price', 'Taban fiyat (TL)', 'money', { half: true, required: true }],
            ['desi_included', 'Fiyata dahil desi', 'number', { half: true }],
            ['price_per_desi', 'Her ek desi (TL)', 'money', { half: true }],
            ['return_price', 'İade gönderisi (TL)', 'money', { half: true }],
            ['promised_days', 'Söz verilen teslim süresi (gün)', 'number', { required: true }],
            ['active', 'Yeni gönderilerde kullanılsın', 'check'],
          ]}
          done="Kargo firması kaydedildi"
          onClose={() => setEditing(null)}
          onDone={state.reload}
        />
      )}
    </>
  );
}

export default function Shipping() {
  const { can, print } = useApp();
  const [query, set] = useQuery();
  const view = query.view || 'moving';
  const onCarriers = view === 'carriers';
  const state = useLoad('shipping.list', { ...query, view }, { skip: onCarriers, every: 30_000 });
  const carriers = useLoad('shipping.carriers');
  const [picked, setPicked] = useState(new Set());
  const [updating, setUpdating] = useState(false);
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  const counts = state.data?.counts || {};
  return (
    <>
      <Head title="Kargo">
        {can('orders.view') && (
          <a className="btn" href={href('orders?status=ready_to_ship')}>
            Kargoya hazır siparişler
          </a>
        )}
        <Export list="shipments" filters={{ ...query, view }} />
      </Head>
      <Tabs
        value={view}
        onChange={(key) => set({ view: key, search: '', carrier: '' })}
        options={[
          ['moving', 'Yolda', counts.moving],
          ['late', 'Geciken', counts.late],
          ['problem', 'Teslim edilemeyen', counts.problem],
          ['delivered', 'Teslim edilen', counts.delivered],
          ['carriers', 'Firma karşılaştırma'],
        ]}
      />
      {onCarriers ? (
        <Carriers state={carriers} />
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Takip no, sipariş no, müşteri"
            />
            <Pick
              label="Firma"
              value={query.carrier}
              onChange={(carrier) => set({ carrier })}
              options={(carriers.data?.rows || []).map((row) => [row.id, row.name])}
            />
          </div>
          <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
            {can('shipping.edit') && (
              <Button small tone="primary" onClick={() => setUpdating(true)}>
                Kargo durumunu gir
              </Button>
            )}
            <Button
              small
              icon={Printer}
              onClick={() =>
                print({
                  kind: 'labels',
                  ids: [
                    ...new Set(
                      state.data.rows.filter((r) => picked.has(r.id)).map((r) => r.order_id),
                    ),
                  ],
                })
              }
            >
              Etiket yazdır
            </Button>
          </Bulk>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="shipments"
                  empty="Bu filtreye uyan gönderi yok"
                  rows={data.rows}
                  select={picked}
                  onSelect={setPicked}
                  sort={{ sort: query.sort || 'shipped_at', dir: query.dir || 'desc' }}
                  onSort={set}
                  columns={[
                    {
                      key: 'tracking',
                      label: 'Takip no',
                      cell: (row) => (
                        <Item
                          title={row.tracking}
                          note={`${row.carrier}${row.direction === 'in' ? ', iade gönderisi' : ''}`}
                        />
                      ),
                    },
                    {
                      key: 'order_id',
                      label: 'Sipariş',
                      cell: (row) => (
                        <Item
                          title={row.order_id}
                          to={can('orders.view') ? href(`orders/${row.order_id}`) : undefined}
                          note={`${row.customer}, ${row.city}`}
                        />
                      ),
                    },
                    {
                      key: 'shipped_at',
                      label: 'Çıkış',
                      sort: true,
                      cell: (row) => dateTime(row.shipped_at),
                    },
                    {
                      key: 'promised_on',
                      label: 'Söz verilen',
                      sort: true,
                      cell: (row) => (
                        <span className="badges">
                          {date(row.promised_on)}
                          {row.late && <Badge tone="bad">Gecikti</Badge>}
                        </span>
                      ),
                    },
                    {
                      key: 'status',
                      label: 'Durum',
                      sort: true,
                      cell: (row) => <Status of="shipment" value={row.status} />,
                    },
                    { key: 'desi', label: 'Desi', num: true, cell: (row) => num(row.desi) },
                    {
                      key: 'cost',
                      label: 'Maliyet',
                      num: true,
                      sort: true,
                      cell: (row) => tl(row.cost),
                    },
                    {
                      key: 'delivered_at',
                      label: 'Teslim',
                      hide: true,
                      cell: (row) => dateTime(row.delivered_at),
                    },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
      {updating && (
        <FormDialog
          title={`${picked.size} gönderinin durumunu gir`}
          note="Kargo firmasının sayfasında gördüğün durumu seç. Teslim edilen siparişler kendiliğinden kapanır."
          action="shipping.update"
          data={(values) => ({ ...values, ids: [...picked] })}
          fields={[
            [
              'status',
              'Durum',
              'select',
              { required: true, options: Object.entries(names.shipment) },
            ],
            ['place', 'Yer', 'text', { placeholder: 'Örneğin Adapazarı şube' }],
            ['note', 'Not', 'text'],
          ]}
          done={(out) =>
            out.failed.length
              ? `${out.done.length} güncellendi, ${out.failed.length} yapılamadı: ${out.failed[0].message}`
              : `${out.done.length} gönderi güncellendi`
          }
          onClose={() => setUpdating(false)}
          onDone={() => {
            setPicked(new Set());
            state.reload();
          }}
        />
      )}
    </>
  );
}
