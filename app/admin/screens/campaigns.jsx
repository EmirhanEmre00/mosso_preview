import { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import {
  call,
  date,
  dayMonth,
  go,
  href,
  num,
  tl,
  tl0,
  tlShort,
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
  Facts,
  Fields,
  Head,
  Item,
  Load,
  Panel,
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';
import { Trend, series } from '../charts';

export const benefit = (row) =>
  ({
    percent: `%${num(row.value)} indirim`,
    amount: `${tl(row.value)} indirim`,
    free_shipping: 'Ücretsiz kargo',
    bundle: `Birlikte alana ${tl(row.value)} indirim`,
    buy_x_pay_y: `${row.rules.buy} al ${row.rules.pay} öde`,
  })[row.kind];
const ages = ['18-24', '25-34', '35-44', '45+'];
/* The day is picked in Istanbul time and the last day counts in full. */
const dayStart = (day) => `${day}T00:00:00+03:00`;
const dayEnd = (day) => `${day}T23:59:59+03:00`;
const dayOf = (iso) =>
  iso ? new Date(Date.parse(iso) + 3 * 3600_000).toISOString().slice(0, 10) : '';

function Editor({ campaign, lists, onSaved }) {
  const { can } = useApp();
  const [query] = useQuery();
  const options = useLoad('products.options', {}, { skip: !can('products.view') });
  const people = useLoad('customers.overview', {}, { skip: !can('customers.view') });
  const rules = campaign?.rules || {},
    who = campaign?.audience || {};
  const [values, setValues] = useState({
    name: campaign?.name || '',
    code: campaign?.code || '',
    kind: campaign?.kind || 'percent',
    value: campaign
      ? ['amount', 'bundle'].includes(campaign.kind)
        ? toInput(campaign.value)
        : String(campaign.value)
      : '10',
    buy: rules.buy || 3,
    pay: rules.pay || 2,
    products: rules.products || [],
    categories: rules.categories || [],
    min_total: rules.min_total ? toInput(rules.min_total) : '',
    trigger: campaign?.trigger || 'manual',
    customer: who.customer || query.customer || '',
    segment: who.segment || query.segment || '',
    city: who.city || query.city || '',
    gender: who.gender || '',
    age: who.age || '',
    min_orders: who.min_orders || '',
    min_spent: who.min_spent ? toInput(who.min_spent) : '',
    channel: campaign?.channel || 'none',
    message: campaign?.message || '',
    starts: dayOf(campaign?.starts_at) || today(),
    ends: dayOf(campaign?.ends_at) || today(14),
    usage_limit: campaign?.usage_limit || '',
    per_customer: campaign?.per_customer || 1,
    budget: campaign?.budget ? toInput(campaign.budget) : '',
    spend: campaign?.spend ? toInput(campaign.spend) : '',
  });
  const [reach, setReach] = useState(null);
  const [act, busy] = useAct();
  const set = (name, value) => setValues((old) => ({ ...old, [name]: value }));
  const body = {
    id: campaign?.id,
    name: values.name,
    code: values.code,
    kind: values.kind,
    value: values.value,
    rules: {
      products: values.products,
      categories: values.categories,
      min_total: values.min_total,
      buy: values.buy,
      pay: values.pay,
    },
    audience: Object.fromEntries(
      ['customer', 'segment', 'city', 'gender', 'age', 'min_orders', 'min_spent'].map((key) => [
        key,
        values[key],
      ]),
    ),
    trigger: values.trigger,
    channel: values.channel,
    message: values.message,
    starts_at: values.starts && dayStart(values.starts),
    ends_at: values.ends && dayEnd(values.ends),
    usage_limit: values.usage_limit,
    per_customer: values.per_customer,
    budget: values.budget,
    spend: values.spend,
  };
  const target = JSON.stringify([body.kind, body.rules, body.audience, body.trigger]);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      const [kind, rule, audience, trigger] = JSON.parse(target);
      call('campaigns.preview', { kind, rules: rule, audience, trigger }).then(
        (out) => live && setReach(out),
        () => live && setReach(null),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [target]);
  const products = (options.data?.products || []).map((p) => [p.id, p.name]);
  const categories = (options.data?.categories || []).map((c) => [c.name, c.name]);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const out = await act('campaigns.save', body, 'Kampanya kaydedildi');
        if (out) onSaved(out.id);
      }}
    >
      <div className="split">
        <div>
          <Panel title="Ne kazandırıyor?">
            <Fields
              values={values}
              set={set}
              fields={[
                ['name', 'Kampanya adı', 'text', { required: true, half: true }],
                [
                  'code',
                  'Kupon kodu',
                  'text',
                  { required: true, half: true, hint: 'Müşterinin sepette yazacağı kod.' },
                ],
                [
                  'kind',
                  'Tür',
                  'select',
                  { empty: false, half: true, options: Object.entries(lists.kinds) },
                ],
                [
                  'value',
                  values.kind === 'percent' ? 'İndirim (%)' : 'İndirim (TL)',
                  'money',
                  {
                    half: true,
                    required: true,
                    show: (v) => ['percent', 'amount', 'bundle'].includes(v.kind),
                  },
                ],
                [
                  'buy',
                  'Alınan adet',
                  'number',
                  { half: true, required: true, show: (v) => v.kind === 'buy_x_pay_y' },
                ],
                [
                  'pay',
                  'Ödenen adet',
                  'number',
                  { half: true, required: true, show: (v) => v.kind === 'buy_x_pay_y' },
                ],
                ['min_total', 'En az sepet tutarı (TL)', 'money', { half: true }],
                [
                  'products',
                  values.kind === 'bundle' ? 'Birlikte alınacak ürünler' : 'Yalnızca bu ürünlerde',
                  'multi',
                  { options: products, hint: 'Seçmezsen bütün ürünlerde geçer.' },
                ],
                [
                  'categories',
                  'Yalnızca bu kategorilerde',
                  'multi',
                  { options: categories, show: (v) => v.kind !== 'bundle' },
                ],
              ]}
            />
          </Panel>
          <Panel title="Kime ve ne zaman?">
            <Fields
              values={values}
              set={set}
              fields={[
                [
                  'trigger',
                  'Koşul',
                  'select',
                  { empty: false, options: Object.entries(lists.triggers) },
                ],
                values.customer && [
                  'customer',
                  'Yalnızca bu müşteri (kayıt no)',
                  'text',
                  { hint: 'Boşaltırsan kampanya herkese açılır.' },
                ],
                [
                  'segment',
                  'Müşteri grubu',
                  'select',
                  {
                    half: true,
                    empty: 'Hepsi',
                    options: Object.entries(people.data?.segments || {}).map(([key, [name]]) => [
                      key,
                      name,
                    ]),
                  },
                ],
                ['city', 'Şehir', 'text', { half: true, placeholder: 'Hepsi' }],
                [
                  'gender',
                  'Cinsiyet',
                  'select',
                  {
                    half: true,
                    empty: 'Hepsi',
                    options: [
                      ['Kadın', 'Kadın'],
                      ['Erkek', 'Erkek'],
                    ],
                  },
                ],
                [
                  'age',
                  'Yaş',
                  'select',
                  { half: true, empty: 'Hepsi', options: ages.map((a) => [a, a]) },
                ],
                ['min_orders', 'En az sipariş sayısı', 'number', { half: true }],
                ['min_spent', 'En az harcama (TL)', 'money', { half: true }],
                ['starts', 'Başlangıç', 'date', { half: true, required: true }],
                ['ends', 'Son gün', 'date', { half: true, required: true }],
              ]}
            />
          </Panel>
          <Panel title="Mesaj">
            <Fields
              values={values}
              set={set}
              fields={[
                [
                  'channel',
                  'Haber ver',
                  'select',
                  {
                    empty: false,
                    options: [
                      ['none', 'Mesaj gönderme'],
                      ['email', 'E-posta'],
                      ['sms', 'SMS'],
                    ],
                  },
                ],
                [
                  'message',
                  'Metin',
                  'textarea',
                  {
                    required: true,
                    show: (v) => v.channel !== 'none',
                    hint: '{ad} müşterinin adı, {kod} kişiye özel kupon olur.',
                  },
                ],
              ]}
            />
          </Panel>
        </div>
        <div>
          <Panel title="Kime ulaşır?">
            <Facts
              rows={[
                ['Koşula uyan', reach ? `${num(reach.people)} kişi` : '–'],
                ['E-posta izni olan', reach ? num(reach.email) : '–'],
                ['SMS izni olan', reach ? num(reach.sms) : '–'],
              ]}
            />
            <p className="quiet">İzin vermeyenlere mesaj gitmez, kuponu yine kullanabilirler.</p>
          </Panel>
          <Panel title="Sınırlar">
            <Fields
              values={values}
              set={set}
              fields={[
                ['per_customer', 'Kişi başı kullanım', 'number', { required: true }],
                ['usage_limit', 'Toplam kullanım', 'number', { placeholder: 'Sınırsız' }],
                [
                  'budget',
                  'İndirim bütçesi (TL)',
                  'money',
                  { placeholder: 'Sınırsız', hint: 'Dolunca kampanya durur.' },
                ],
                [
                  'spend',
                  'Reklam harcaması (TL)',
                  'money',
                  { hint: 'Kârlılık hesabından düşülür.' },
                ],
              ]}
            />
            <button className="btn primary block" disabled={busy}>
              {busy ? 'Kaydediliyor…' : 'Taslak olarak kaydet'}
            </button>
          </Panel>
        </div>
      </div>
    </form>
  );
}

function Detail({ id }) {
  const { can } = useApp();
  const lists = useLoad('campaigns.list');
  const fresh = id === 'yeni';
  const state = useLoad('campaigns.get', { id }, { skip: fresh });
  const [editing, setEditing] = useState(false);
  const [act, busy] = useAct();
  const move = async (to, text) =>
    (await act('campaigns.status', { id, to }, text)) && state.reload();
  const back = (
    <a className="back" href={href('campaigns')}>
      <ArrowLeft size={15} aria-hidden="true" /> Kampanyalar
    </a>
  );
  if (fresh)
    return (
      <>
        {back}
        <Head title="Yeni kampanya" />
        <Load state={lists}>
          {(data) => <Editor lists={data} onSaved={(saved) => go(`campaigns/${saved}`)} />}
        </Load>
      </>
    );
  return (
    <Load state={state}>
      {({ campaign: c, days, products }) => (
        <>
          {back}
          <Head
            title={
              <>
                {c.name} <Status of="campaign" value={c.status} />
              </>
            }
            note={`${c.code}, ${benefit(c)}, ${date(c.starts_at)} ile ${date(c.ends_at)} arası`}
          >
            {can('campaigns.edit') && (
              <>
                {c.status !== 'ended' && (
                  <Button onClick={() => setEditing(!editing)}>
                    {editing ? 'Sonuçlara dön' : 'Düzenle'}
                  </Button>
                )}
                {['active', 'scheduled'].includes(c.status) && (
                  <Button disabled={busy} onClick={() => move('paused', 'Kampanya durduruldu')}>
                    Durdur
                  </Button>
                )}
                {['active', 'paused', 'scheduled'].includes(c.status) && (
                  <Button disabled={busy} onClick={() => move('ended', 'Kampanya bitti')}>
                    Bitir
                  </Button>
                )}
                {['draft', 'paused'].includes(c.status) && (
                  <Button
                    tone="primary"
                    disabled={busy}
                    onClick={() => move('active', 'Kampanya yayında')}
                  >
                    Yayınla
                  </Button>
                )}
              </>
            )}
          </Head>
          {editing ? (
            <Load state={lists}>
              {(data) => (
                <Editor
                  campaign={c}
                  lists={data}
                  onSaved={() => {
                    setEditing(false);
                    state.reload();
                  }}
                />
              )}
            </Load>
          ) : (
            <>
              <dl className="figures">
                {[
                  ['Sipariş', num(c.orders)],
                  ['Müşteri', num(c.buyers)],
                  ['Net satış', tl0(c.revenue)],
                  ['Verilen indirim', tl0(c.discount)],
                  ['Reklam harcaması', tl0(c.spend)],
                  ['Kalan kâr', tl0(c.profit)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="split">
                <div>
                  <Panel title="Günlük net satış">
                    {days.length ? (
                      <Trend
                        title="Kampanyadan gelen net satış"
                        labels={days.map((row) => dayMonth(row.day))}
                        format={tl}
                        short={tlShort}
                        lines={[
                          {
                            name: 'Net satış',
                            color: series[0],
                            values: days.map((row) => row.net),
                          },
                        ]}
                      />
                    ) : (
                      <p className="quiet">Henüz bu kuponla sipariş yok.</p>
                    )}
                  </Panel>
                  <Panel title="Kampanyayla satılan ürünler">
                    <Table
                      rows={products}
                      empty="Henüz satış yok"
                      columns={[
                        { key: 'name', label: 'Ürün', sort: true },
                        { key: 'sold', label: 'Satılan', num: true, sort: true },
                        {
                          key: 'net',
                          label: 'Net satış',
                          num: true,
                          sort: true,
                          cell: (r) => tl0(r.net),
                        },
                        {
                          key: 'profit',
                          label: 'Ürün kârı',
                          num: true,
                          sort: true,
                          cell: (r) => tl0(r.profit),
                        },
                      ]}
                    />
                  </Panel>
                </div>
                <Panel title="Ulaşım">
                  <Facts
                    rows={[
                      ['Kişiye özel kupon', num(c.members)],
                      ['Gönderilen mesaj', num(c.sent)],
                      ['Sırada bekleyen', num(c.waiting)],
                      ['Kişi başı kullanım', num(c.per_customer)],
                      ['Toplam sınır', c.usage_limit ? num(c.usage_limit) : 'Yok'],
                      ['İndirim bütçesi', c.budget ? tl(c.budget) : 'Yok'],
                      [
                        'Dönüşüm',
                        c.members ? `%${num(Math.round((c.buyers / c.members) * 1000) / 10)}` : '–',
                      ],
                    ]}
                  />
                </Panel>
              </div>
            </>
          )}
        </>
      )}
    </Load>
  );
}

function List() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const state = useLoad('campaigns.list', query);
  return (
    <>
      <Head title="Kampanyalar">
        {can('campaigns.edit') && (
          <Button tone="primary" icon={Plus} onClick={() => go('campaigns/yeni')}>
            Kampanya oluştur
          </Button>
        )}
      </Head>
      <Tabs
        value={query.status || ''}
        onChange={(status) => set({ status })}
        options={[
          ['', 'Tümü'],
          ['active', 'Yayında'],
          ['scheduled', 'Planlanan'],
          ['draft', 'Taslak'],
          ['paused', 'Durdurulan'],
          ['ended', 'Biten'],
        ]}
      />
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="Kampanya adı veya kod"
        />
      </div>
      <Load state={state}>
        {(data) => (
          <Table
            name="campaigns"
            rows={data.rows}
            empty="Bu filtreye uyan kampanya yok"
            onRow={(row) => go(`campaigns/${row.id}`)}
            columns={[
              {
                key: 'name',
                label: 'Kampanya',
                sort: true,
                cell: (row) => (
                  <Item title={row.name} to={href(`campaigns/${row.id}`)} note={row.code} />
                ),
              },
              {
                key: 'kind',
                label: 'Fayda',
                cell: (row) => <Item title={benefit(row)} note={data.triggers[row.trigger]} />,
              },
              {
                key: 'ends_at',
                label: 'Bitiş',
                sort: true,
                cell: (row) => date(row.ends_at),
              },
              {
                key: 'status',
                label: 'Durum',
                cell: (row) => (
                  <span className="badges">
                    <Status of="campaign" value={row.status} />
                    {row.waiting > 0 && <Badge>{num(row.waiting)} mesaj sırada</Badge>}
                  </span>
                ),
              },
              {
                key: 'orders',
                label: 'Sipariş',
                num: true,
                sort: true,
                cell: (r) => num(r.orders),
              },
              {
                key: 'discount',
                label: 'İndirim',
                num: true,
                sort: true,
                cell: (r) => tl0(r.discount),
              },
              {
                key: 'revenue',
                label: 'Net satış',
                num: true,
                sort: true,
                cell: (r) => tl0(r.revenue),
              },
              {
                key: 'profit',
                label: 'Kalan kâr',
                num: true,
                sort: true,
                cell: (r) => tl0(r.profit),
              },
            ]}
          />
        )}
      </Load>
    </>
  );
}

export default function Campaigns() {
  const { route } = useApp();
  return route.path[1] ? <Detail key={route.path[1]} id={route.path[1]} /> : <List />;
}
