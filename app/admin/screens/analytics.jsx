import { useState } from 'react';
import { go, href, monthName, names, num, pct, tl, tl0, useApp, useLoad, useQuery } from '../api';
import {
  Badge,
  Button,
  Empty,
  Facts,
  Head,
  Item,
  Load,
  Panel,
  Pick,
  RangePicker,
  Table,
  Tabs,
  rangeOf,
} from '../ui';
import { Bars, Funnel, Heat, TurkeyMap, series } from '../charts';

const ages = ['18-24', '25-34', '35-44', '45+'];
const days = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const bars = (rows, note, format) =>
  rows.length ? (
    <Bars rows={rows} note={note} format={format} label="Sıralama" />
  ) : (
    <Empty title="Bu dönemde kayıt yok" />
  );

/* The same filters work on every tab and stay in the address. */
function Filters({ query, set, options }) {
  return (
    <>
      <Pick
        label="Ürün"
        value={query.product}
        onChange={(product) => set({ product })}
        options={(options?.products || []).map((row) => [row.id, row.name])}
      />
      <Pick
        label="Kategori"
        value={query.category}
        onChange={(category) => set({ category })}
        options={[...new Set((options?.products || []).map((row) => row.category))].sort((a, b) =>
          a.localeCompare(b, 'tr'),
        )}
      />
      <Pick
        label="Cinsiyet"
        value={query.gender}
        onChange={(gender) => set({ gender })}
        options={['Kadın', 'Erkek']}
      />
      <Pick label="Yaş" value={query.age} onChange={(age) => set({ age })} options={ages} />
      <Pick
        label="Cihaz"
        value={query.device}
        onChange={(device) => set({ device })}
        options={Object.entries(names.device)}
      />
      {['product', 'category', 'gender', 'age', 'device', 'city', 'region', 'source'].some(
        (key) => query[key],
      ) && (
        <Button
          small
          onClick={() =>
            set({
              product: '',
              category: '',
              gender: '',
              age: '',
              device: '',
              city: '',
              region: '',
              source: '',
            })
          }
        >
          Filtreleri temizle
        </Button>
      )}
    </>
  );
}

function Behaviour({ query, set }) {
  const state = useLoad('analytics.behavior', { ...query, ...rangeOf(query) });
  return (
    <Load state={state}>
      {(data) => {
        const f = data.funnel;
        const hours = new Map(data.hours.map((row) => [`${row.day}|${row.hour}`, row.n]));
        return (
          <>
            <p className="lead">
              Yalnızca analiz izni veren ziyaretçiler sayılır. Gerçek trafik bu sayılardan
              yüksektir.
            </p>
            <div className="grid-2">
              <Panel title="Ziyaretten siparişe">
                <Funnel
                  steps={[
                    { name: 'Siteye gelen', value: f.visitors },
                    { name: 'Ürün inceleyen', value: f.viewed },
                    { name: 'Sepete ekleyen', value: f.carted },
                    { name: 'Ödemeye geçen', value: f.checkout },
                    { name: 'Sipariş veren', value: f.ordered },
                  ]}
                />
              </Panel>
              <Panel title="Etkileşim">
                <Facts
                  rows={[
                    ['Ürün görüntüleme', num(f.views)],
                    [
                      'Üründe geçen ortalama süre',
                      f.seconds == null ? '–' : `${num(f.seconds)} sn`,
                    ],
                    ['Favoriye ekleme / çıkarma', `${num(f.favorites)} / ${num(f.unfavorites)}`],
                    ['Sepete ekleme / çıkarma', `${num(f.carts)} / ${num(f.uncarts)}`],
                    [
                      'Terk edilen sepet',
                      `${num(data.abandoned.n)} sepet, ${tl0(data.abandoned.total)}`,
                    ],
                    ['Ödeme adımında bırakılan', num(data.abandoned.checkout)],
                  ]}
                />
                {data.abandoned.known > 0 && (
                  <a href={href('campaigns')}>Sepet hatırlatma kampanyasını yönet</a>
                )}
              </Panel>
              <Panel title="Ürünler" className="span-2" note="Satır başlığına basarak sırala">
                <Table
                  name="behaviour"
                  limit={15}
                  rows={data.products}
                  empty="Bu dönemde kayıt yok"
                  onRow={(row) => set({ product: row.id })}
                  columns={[
                    {
                      key: 'name',
                      label: 'Ürün',
                      sort: true,
                      cell: (row) => (
                        <Item image={row.image} title={row.name} note={row.category} />
                      ),
                    },
                    {
                      key: 'views',
                      label: 'Görüntüleme',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.views),
                    },
                    {
                      key: 'viewers',
                      label: 'Tekil kişi',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.viewers),
                    },
                    {
                      key: 'seconds',
                      label: 'Süre (sn)',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.seconds),
                    },
                    {
                      key: 'favorites',
                      label: 'Favori',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.favorites),
                    },
                    {
                      key: 'carts',
                      label: 'Sepet',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.carts),
                    },
                    {
                      key: 'sold',
                      label: 'Satış',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.sold),
                    },
                    {
                      key: 'view_to_cart',
                      label: 'Bakan → sepet',
                      num: true,
                      sort: true,
                      cell: (r) => pct(r.view_to_cart),
                    },
                    {
                      key: 'cart_to_sale',
                      label: 'Sepet → satış',
                      num: true,
                      sort: true,
                      cell: (r) => pct(r.cart_to_sale),
                    },
                    {
                      key: 'favorite_to_sale',
                      label: 'Favori → satış',
                      num: true,
                      sort: true,
                      hide: true,
                      cell: (r) => pct(r.favorite_to_sale),
                    },
                    {
                      key: 'conversion',
                      label: 'Dönüşüm',
                      num: true,
                      sort: true,
                      cell: (r) => pct(r.conversion),
                    },
                    {
                      key: 'unfavorites',
                      label: 'Favoriden çıkan',
                      num: true,
                      sort: true,
                      hide: true,
                    },
                    { key: 'uncarts', label: 'Sepetten çıkan', num: true, sort: true, hide: true },
                  ]}
                />
              </Panel>
              <Panel title="Aramalar">
                <Table
                  rows={data.searches}
                  rowKey={(row) => row.term}
                  limit={12}
                  empty="Arama yapılmamış"
                  columns={[
                    { key: 'term', label: 'Aranan', sort: true },
                    { key: 'n', label: 'Kez', num: true, sort: true },
                    {
                      key: 'results',
                      label: 'Sonuç',
                      num: true,
                      sort: true,
                      cell: (row) =>
                        row.results ? num(row.results) : <Badge tone="bad">Sonuç yok</Badge>,
                    },
                  ]}
                />
              </Panel>
              <Panel title="Üründen ürüne geçiş">
                <Table
                  rows={data.paths}
                  rowKey={(row) => `${row.from_id}|${row.to_id}`}
                  limit={12}
                  empty="Kayıt yok"
                  columns={[
                    { key: 'from_name', label: 'Baktığı' },
                    { key: 'to_name', label: 'Sonra geçtiği' },
                    { key: 'n', label: 'Kez', num: true, sort: true },
                  ]}
                />
              </Panel>
              <Panel title="Kategori ziyaretleri">
                {bars(
                  data.categories.slice(0, 10).map((row) => ({ name: row.name, value: row.n })),
                )}
              </Panel>
              <Panel title="Kullanılan filtreler">
                {bars(data.filters.map((row) => ({ name: row.name, value: row.n })))}
              </Panel>
              <Panel title="İncelenen bedenler">
                {bars(data.sizes.slice(0, 8).map((row) => ({ name: row.name, value: row.n })))}
              </Panel>
              <Panel title="İncelenen renkler">
                {bars(data.colors.slice(0, 8).map((row) => ({ name: row.name, value: row.n })))}
              </Panel>
              <Panel title="Nereden geldiler" note="Kaynağa basınca bütün sayfa süzülür">
                {data.sources.length ? (
                  <Bars
                    label="Trafik kaynakları"
                    rows={data.sources.map((row) => ({ ...row, value: row.visitors }))}
                    note={(row) =>
                      `${num(row.buyers)} alıcı, dönüşüm ${pct(Math.round((row.buyers / Math.max(1, row.visitors)) * 1000) / 10)}`
                    }
                    picked={query.source}
                    onPick={(source) => set({ source })}
                  />
                ) : (
                  <Empty title="Kayıt yok" />
                )}
              </Panel>
              <Panel title="Cihaz ve sıklık">
                {bars(
                  data.devices.map((row) => ({
                    name: names.device[row.name] || row.name,
                    value: row.visitors,
                    buyers: row.buyers,
                  })),
                  (row) => `${num(row.buyers)} alıcı`,
                )}
                <Facts
                  rows={data.frequency.map((row) => [
                    `${row.name} kez gelen`,
                    `${num(row.n)} ziyaretçi`,
                  ])}
                />
              </Panel>
              <Panel title="Gün ve saat" className="span-2" note="Ürün incelemelerinin yoğunluğu">
                <Heat
                  label="Güne ve saate göre inceleme"
                  corner="Gün"
                  rows={[1, 2, 3, 4, 5, 6, 7].map((day) => ({ key: day, name: days[day] }))}
                  columns={Array.from({ length: 24 }, (_, hour) => ({
                    key: hour,
                    name: String(hour).padStart(2, '0'),
                  }))}
                  cell={(row, column) => hours.get(`${row.key}|${column.key}`)}
                />
              </Panel>
            </div>
          </>
        );
      }}
    </Load>
  );
}

function People({ query, set }) {
  const [measure, setMeasure] = useState('net');
  const state = useLoad('analytics.people', { ...query, ...rangeOf(query) });
  /* The map keeps every province visible while one of them filters the rest of the page. */
  const all = useLoad('analytics.people', {
    ...query,
    ...rangeOf(query),
    city: '',
    region: '',
  });
  const format = measure === 'net' ? tl0 : num;
  return (
    <>
      <div className="toolbar">
        <Tabs
          label="Ölçü"
          value={measure}
          onChange={setMeasure}
          options={[
            ['net', 'Satış'],
            ['orders', 'Sipariş'],
            ['customers', 'Müşteri'],
          ]}
        />
      </div>
      <Panel title="Türkiye haritası">
        <Load state={all}>
          {(data) => (
            <TurkeyMap
              label="İllere göre satış"
              values={Object.fromEntries(data.cities.map((row) => [row.name, row[measure]]))}
              format={format}
              picked={query.city}
              onPick={(city) => set({ city, region: '' })}
            />
          )}
        </Load>
      </Panel>
      <Load state={state}>
        {(data) => {
          const groups = new Map(data.groups.map((row) => [`${row.gender}|${row.age}`, row]));
          const genders = [
            ...new Set(
              data.groups.filter((row) => ages.includes(row.age)).map((row) => row.gender),
            ),
          ];
          return (
            <div className="grid-2">
              <Panel title="Bölgeler">
                {data.regions.length ? (
                  <Bars
                    label="Bölgeler"
                    format={tl0}
                    rows={data.regions.map((row) => ({ ...row, value: row.net }))}
                    note={(row) => `${num(row.orders)} sipariş`}
                    picked={query.region}
                    onPick={(region) => set({ region, city: '' })}
                  />
                ) : (
                  <Empty title="Bu filtrede satış yok" />
                )}
              </Panel>
              <Panel title="Yaş ve cinsiyet" note="Analiz izni veren ve bilgisini paylaşan üyeler">
                <Heat
                  label="Yaş ve cinsiyete göre satış"
                  corner="Cinsiyet"
                  format={format}
                  rows={genders.map((g) => ({ key: g, name: g }))}
                  columns={ages.map((age) => ({ key: age, name: age }))}
                  cell={(row, column) => {
                    const cell = groups.get(`${row.key}|${column.key}`);
                    return cell?.[measure === 'orders' ? 'sold' : measure];
                  }}
                  onPick={(row, column) => set({ gender: row.key, age: column.key })}
                />
                {measure === 'orders' && (
                  <p className="quiet">Bu tabloda satılan adet gösterilir.</p>
                )}
              </Panel>
              <Panel title="Şehirler">
                <Table
                  rows={data.cities}
                  rowKey={(row) => row.name}
                  limit={15}
                  empty="Bu filtrede satış yok"
                  onRow={(row) => set({ city: row.name, region: '' })}
                  columns={[
                    { key: 'name', label: 'Şehir', sort: true },
                    { key: 'orders', label: 'Sipariş', num: true, sort: true },
                    { key: 'customers', label: 'Müşteri', num: true, sort: true },
                    {
                      key: 'net',
                      label: 'Net satış',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.net),
                    },
                    {
                      key: 'return_rate',
                      label: 'İade',
                      num: true,
                      sort: true,
                      cell: (r) => pct(r.return_rate),
                    },
                  ]}
                />
              </Panel>
              <div>
                <Panel title="Bu grubun aldığı ürünler">
                  {data.products.length ? (
                    <Bars
                      label="Ürünler"
                      rows={data.products.map((row) => ({ ...row, key: row.id, value: row.sold }))}
                      note={(row) => tl0(row.net)}
                    />
                  ) : (
                    <Empty title="Bu filtrede satış yok" />
                  )}
                </Panel>
                <Panel title="Satılan bedenler">
                  {bars(data.sizes.map((row) => ({ name: row.name, value: row.sold })))}
                </Panel>
              </div>
            </div>
          );
        }}
      </Load>
    </>
  );
}

function Ideas() {
  const { can } = useApp();
  const state = useLoad('analytics.insights');
  const product = (row) => (
    <Item
      image={row.image}
      title={row.name}
      to={can('products.view') ? href(`products/${row.id}`) : undefined}
    />
  );
  const count = (key, label) => ({
    key,
    label,
    num: true,
    sort: true,
    cell: (row) => num(row[key]),
  });
  return (
    <Load state={state}>
      {(data) => {
        const months = [...new Set(data.seasons.map((row) => row.month))].sort();
        const categories = [...new Set(data.seasons.map((row) => row.category))].sort((a, b) =>
          a.localeCompare(b, 'tr'),
        );
        const season = new Map(data.seasons.map((r) => [`${r.category}|${r.month}`, r.sold]));
        const people = data.people.filter((row) => row.segment);
        return (
          <div className="grid-2">
            <Panel
              title="Çok bakılıyor, az alınıyor"
              note="Fiyat, görsel, beden bilgisi ve açıklamayı gözden geçir"
            >
              <Table
                rows={data.looked_not_bought}
                empty="Böyle bir ürün yok"
                columns={[
                  { key: 'name', label: 'Ürün', cell: product },
                  count('views', 'Bakış'),
                  count('carts', 'Sepet'),
                  count('sold', 'Satış'),
                ]}
              />
            </Panel>
            <Panel title="Favoride bekliyor" note="Favori kampanyası için uygun ürünler">
              <Table
                rows={data.loved_not_bought}
                empty="Böyle bir ürün yok"
                columns={[
                  { key: 'name', label: 'Ürün', cell: product },
                  count('favorites', 'Favori'),
                  count('sold', 'Satış'),
                  { key: 'price', label: 'Fiyat', num: true, cell: (r) => tl0(r.price) },
                ]}
              />
              {can('campaigns.edit') && data.loved_not_bought.length > 0 && (
                <Button small onClick={() => go('campaigns/yeni')}>
                  Kampanya oluştur
                </Button>
              )}
            </Panel>
            <Panel title="Stok bitti, satış kaçıyor" note="Son dönem satış hızına göre tahmin">
              <Table
                rows={data.lost_sales}
                empty="Kaçan satış görünmüyor"
                columns={[
                  { key: 'name', label: 'Ürün', cell: product },
                  count('variants', 'Biten varyant'),
                  {
                    key: 'weekly_loss',
                    label: 'Haftalık kayıp',
                    num: true,
                    sort: true,
                    cell: (r) => tl0(r.weekly_loss),
                  },
                ]}
              />
            </Panel>
            <Panel title="Satmayan stok" note="Son 90 günde hareket görmeyenler">
              <Table
                rows={data.idle}
                empty="Bekleyen stok yok"
                columns={[
                  { key: 'name', label: 'Ürün', cell: product },
                  count('units', 'Adet'),
                  {
                    key: 'value',
                    label: 'Değer',
                    num: true,
                    sort: true,
                    cell: (r) => tl0(r.value),
                  },
                ]}
              />
            </Panel>
            <Panel title="Çok iade gelen ürünler">
              <Table
                rows={data.returned}
                empty="Öne çıkan iade yok"
                columns={[
                  { key: 'name', label: 'Ürün', cell: product },
                  { key: 'rate', label: 'Oran', num: true, sort: true, cell: (r) => pct(r.rate) },
                  { key: 'reason', label: 'En sık neden' },
                ]}
              />
            </Panel>
            <Panel
              title="Birlikte alınanlar"
              note="Kat: rastgele birlikte alınmasına göre kaç kat sık"
            >
              <Table
                rows={data.pairs}
                rowKey={(row) => `${row.a}|${row.b}`}
                empty="Yeterli sipariş yok"
                columns={[
                  {
                    key: 'a_name',
                    label: 'Ürünler',
                    cell: (row) => <Item title={row.a_name} note={`ile ${row.b_name}`} />,
                  },
                  count('n', 'Sipariş'),
                  { key: 'lift', label: 'Kat', num: true, sort: true, cell: (r) => num(r.lift) },
                ]}
              />
            </Panel>
            {people.some((row) => row.profit != null) && (
              <Panel
                title="En kârlı müşteri grupları"
                note="Bir müşteri birden çok grupta olabilir"
              >
                <Segments people={people} />
              </Panel>
            )}
            {data.best_profit.length > 0 && (
              <Panel title="En kârlı ürünler" note="Son 30 gün, bütün paylar düşülmüş">
                <Bars
                  label="En kârlı ürünler"
                  color={series[0]}
                  format={tl0}
                  rows={[...data.best_profit, ...data.worst_profit].map((row) => ({
                    key: row.id,
                    name: row.name,
                    value: row.profit,
                    margin: row.margin,
                  }))}
                  note={(row) => `kâr oranı ${pct(row.margin)}`}
                />
              </Panel>
            )}
            <Panel title="Mevsime göre talep" className="span-2" note="Aylık satılan adet">
              <Heat
                label="Kategorilerin aylara göre satışı"
                corner="Kategori"
                rows={categories.map((name) => ({ key: name, name }))}
                columns={months.map((month) => ({ key: month, name: monthName(month) }))}
                cell={(row, column) => season.get(`${row.key}|${column.key}`)}
              />
            </Panel>
          </div>
        );
      }}
    </Load>
  );
}
function Segments({ people }) {
  const { can } = useApp();
  const overview = useLoad('customers.overview', {}, { skip: !can('customers.view') });
  const name = (key) => overview.data?.segments[key]?.[0] || key;
  return (
    <Table
      rows={people}
      rowKey={(row) => row.segment}
      onRow={can('customers.view') ? (row) => go('customers', { segment: row.segment }) : undefined}
      columns={[
        { key: 'segment', label: 'Grup', cell: (row) => <b>{name(row.segment)}</b> },
        { key: 'customers', label: 'Kişi', num: true, sort: true },
        { key: 'net', label: 'Net satış', num: true, sort: true, cell: (r) => tl0(r.net) },
        { key: 'profit', label: 'Kâr', num: true, sort: true, cell: (r) => tl(r.profit) },
      ]}
    />
  );
}

export default function Analytics() {
  const [query, set] = useQuery();
  const { can } = useApp();
  const options = useLoad('products.options', {}, { skip: !can('products.view') });
  const tab = query.tab || '';
  return (
    <>
      <Head title="Analiz">{tab !== 'ideas' && <RangePicker query={query} set={set} />}</Head>
      <Tabs
        value={tab}
        onChange={(key) => set({ tab: key })}
        options={[
          ['', 'Davranış'],
          ['people', 'Kim, nereden alıyor?'],
          ['ideas', 'Fırsatlar'],
        ]}
      />
      {tab !== 'ideas' && (
        <div className="toolbar">
          <Filters query={query} set={set} options={options.data} />
          {(query.city || query.region) && (
            <Badge tone="brand">{query.city || `${query.region} bölgesi`}</Badge>
          )}
        </div>
      )}
      {tab === 'people' ? (
        <People query={query} set={set} />
      ) : tab === 'ideas' ? (
        <Ideas />
      ) : (
        <Behaviour query={query} set={set} />
      )}
    </>
  );
}
