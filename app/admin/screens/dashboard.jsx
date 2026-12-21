import { useState } from 'react';
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import {
  dateTime,
  dayMonth,
  go,
  href,
  monthName,
  num,
  pct,
  tl,
  tl0,
  tlShort,
  useApp,
  useLoad,
  useQuery,
  names,
} from '../api';
import {
  Badge,
  Change,
  Empty,
  Head,
  IconButton,
  Item,
  Load,
  Panel,
  Pick,
  RangePicker,
  Status,
  Table,
  Tabs,
  rangeOf,
} from '../ui';
import { Bars, Trend, series } from '../charts';

const figures = [
  ['net_sales', 'Net satış', tl0, 'KDV dahil, iade düşülmüş'],
  ['net_profit', 'Net kâr', tl0, 'Bütün giderlerden sonra'],
  ['expenses', 'Toplam gider', tl0, 'Ürün maliyeti dahil', true],
  ['orders', 'Sipariş', num],
  ['basket', 'Ortalama sepet', tl0],
  ['conversion', 'Dönüşüm', pct, 'Analiz izni veren ziyaretçiler'],
  ['return_rate', 'İade oranı', pct, 'Adede göre', true],
  ['first_time', 'Yeni müşteri', num, 'İlk siparişini verenler'],
  ['returning', 'Tekrar gelen müşteri', num],
  ['active', 'Aktif müşteri', num, 'Mağazayı ziyaret edenler'],
];
const blocks = {
  figures: 'Temel sayılar',
  trend: 'Satış grafiği',
  alerts: 'Bekleyen işler',
  critical: 'Kritik stok',
  best: 'Çok satanlar',
  latest: 'Son siparişler',
  channels: 'Satış kaynakları',
};

function Arrange({ order, hidden, onChange }) {
  const move = (key, step) => {
    const next = [...order],
      i = next.indexOf(key);
    if (!next[i + step]) return;
    [next[i], next[i + step]] = [next[i + step], next[i]];
    onChange({ order: next, hidden });
  };
  return (
    <details className="menu right">
      <summary className="btn">
        <SlidersHorizontal size={16} aria-hidden="true" /> Düzenle
      </summary>
      <div className="arrange">
        {order.map((key) => (
          <div key={key}>
            <label>
              <input
                type="checkbox"
                checked={!hidden.includes(key)}
                onChange={() =>
                  onChange({
                    order,
                    hidden: hidden.includes(key)
                      ? hidden.filter((item) => item !== key)
                      : [...hidden, key],
                  })
                }
              />
              {blocks[key]}
            </label>
            <IconButton
              label={`${blocks[key]} yukarı`}
              icon={ArrowUp}
              onClick={() => move(key, -1)}
            />
            <IconButton
              label={`${blocks[key]} aşağı`}
              icon={ArrowDown}
              onClick={() => move(key, 1)}
            />
          </div>
        ))}
      </div>
    </details>
  );
}

export default function Dashboard() {
  const { can, preferences, savePreferences } = useApp();
  const [query, set] = useQuery();
  const [measure, setMeasure] = useState('net');
  const state = useLoad('dashboard.get', rangeOf(query), { every: 60_000 });
  const saved = preferences.dashboard || {};
  const order = [
    ...(saved.order || []).filter((key) => blocks[key]),
    ...Object.keys(blocks).filter((key) => !saved.order?.includes(key)),
  ];
  const hidden = saved.hidden || [];
  return (
    <>
      <Head title="Genel bakış">
        <RangePicker query={query} set={set} />
        <Arrange
          order={order}
          hidden={hidden}
          onChange={(dashboard) => savePreferences({ dashboard })}
        />
      </Head>
      <Load state={state}>
        {(data) => {
          const label = data.step === 'month' ? (d) => monthName(d.slice(0, 7)) : dayMonth;
          const render = {
            figures: () => (
              <dl className="figures">
                {figures
                  .filter(([key]) => data.current[key] != null)
                  .map(([key, name, format, note, invert]) => (
                    <div key={key}>
                      <dt title={note}>{name}</dt>
                      <dd>{format(data.current[key])}</dd>
                      <Change now={data.current[key]} before={data.before[key]} invert={invert} />
                    </div>
                  ))}
              </dl>
            ),
            trend: () => (
              <Panel
                className="span-2"
                title={measure === 'net' ? 'Net satış' : 'Sipariş sayısı'}
                actions={
                  <Tabs
                    label="Ölçü"
                    value={measure}
                    onChange={setMeasure}
                    options={[
                      ['net', 'Satış'],
                      ['orders', 'Sipariş'],
                    ]}
                  />
                }
              >
                <Trend
                  title={measure === 'net' ? 'Net satış grafiği' : 'Sipariş grafiği'}
                  labels={data.series.map((row) => label(row.day))}
                  format={measure === 'net' ? tl : num}
                  short={measure === 'net' ? tlShort : num}
                  lines={[
                    {
                      name: 'Bu dönem',
                      color: series[0],
                      values: data.series.map((row) => row[measure]),
                    },
                    {
                      name: 'Önceki dönem',
                      color: '#8b8490',
                      dashed: true,
                      values: data.series.map((_, i) => data.previous[i]?.[measure] ?? 0),
                    },
                  ]}
                />
              </Panel>
            ),
            alerts: () => (
              <Panel title="Bekleyen işler">
                {data.alerts.length ? (
                  <ul className="todo">
                    {data.alerts.map((alert) => (
                      <li key={alert.to + alert.label}>
                        <a href={href(alert.to)}>
                          <Badge tone={{ high: 'bad', mid: 'warn', low: 'info' }[alert.level]}>
                            {num(alert.count)}
                          </Badge>
                          {alert.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty title="Bekleyen iş yok" />
                )}
              </Panel>
            ),
            critical: () =>
              can('stock.view') && (
                <Panel
                  className="span-2"
                  title="Kritik stok"
                  note="Satış hızına göre önce bitecekler"
                  actions={<a href={href('stock?level=critical')}>Stok tablosu</a>}
                >
                  <Table
                    empty="Kritik stok yok"
                    rows={data.critical}
                    onRow={(row) => go(`stock?search=${encodeURIComponent(row.sku)}`)}
                    columns={[
                      {
                        key: 'name',
                        label: 'Ürün',
                        cell: (row) => (
                          <Item
                            image={row.image}
                            title={row.name}
                            note={`${row.color}, ${row.size}`}
                          />
                        ),
                      },
                      { key: 'available', label: 'Satılabilir', num: true },
                      {
                        key: 'days_left',
                        label: 'Kaç gün yeter',
                        num: true,
                        cell: (row) => num(row.days_left),
                      },
                      {
                        key: 'suggest',
                        label: 'Sipariş önerisi',
                        num: true,
                        cell: (row) => num(row.suggest),
                      },
                      {
                        key: 'level',
                        label: 'Durum',
                        cell: (row) => <Status of="stock" value={row.level} />,
                      },
                    ]}
                  />
                </Panel>
              ),
            best: () => (
              <Panel title="Çok satanlar" actions={<a href={href('products')}>Ürünler</a>}>
                {data.best.length ? (
                  <Bars
                    label="Çok satan ürünler"
                    rows={data.best.map((row) => ({
                      key: row.id,
                      name: row.name,
                      value: row.sold,
                      net: row.net,
                      stock: row.stock,
                      to: can('products.view') ? href(`products/${row.id}`) : undefined,
                    }))}
                    note={(row) => `${tl0(row.net)}, stokta ${num(row.stock)}`}
                  />
                ) : (
                  <Empty title="Bu dönemde satış yok" />
                )}
              </Panel>
            ),
            latest: () => (
              <Panel
                className="span-2"
                title="Son siparişler"
                actions={<a href={href('orders')}>Siparişler</a>}
              >
                <Table
                  empty="Henüz sipariş yok"
                  rows={data.latest}
                  onRow={can('orders.view') ? (row) => go(`orders/${row.id}`) : undefined}
                  columns={[
                    {
                      key: 'id',
                      label: 'Sipariş',
                      cell: (row) =>
                        can('orders.view') ? (
                          <a href={href(`orders/${row.id}`)}>{row.id}</a>
                        ) : (
                          row.id
                        ),
                    },
                    { key: 'placed_at', label: 'Tarih', cell: (row) => dateTime(row.placed_at) },
                    { key: 'city', label: 'Şehir' },
                    { key: 'total', label: 'Tutar', num: true, cell: (row) => tl(row.total) },
                    {
                      key: 'status',
                      label: 'Durum',
                      cell: (row) => <Status of="order" value={row.status} />,
                    },
                  ]}
                />
              </Panel>
            ),
            channels: () => (
              <Panel title="Satış kaynakları" note="Siparişin geldiği yer">
                {data.channels.length ? (
                  <Bars
                    label="Satış kaynakları"
                    rows={data.channels.map((row) => ({ ...row, value: row.net }))}
                    format={tl0}
                    note={(row) => `${num(row.orders)} sipariş`}
                  />
                ) : (
                  <Empty title="Bu dönemde satış yok" />
                )}
              </Panel>
            ),
          };
          const shown = order.filter((key) => !hidden.includes(key));
          return (
            <div className="board">
              {shown.map((key) => (
                <div key={key} className={`cell at-${key}`}>
                  {render[key]()}
                </div>
              ))}
              {!shown.length && (
                <Empty title="Bütün bölümler kapalı">Düzenle menüsünden istediğini aç.</Empty>
              )}
            </div>
          );
        }}
      </Load>
    </>
  );
}
