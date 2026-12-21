import { useEffect, useState } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import {
  date,
  dateTime,
  go,
  href,
  monthName,
  names,
  num,
  pct,
  tl,
  tl0,
  tlShort,
  useAct,
  useApp,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Bulk,
  Button,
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
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';
import { Bars, Heat } from '../charts';
import { MessageDialog } from './messages';

const Segments = ({ value, labels }) => (
  <span className="badges">
    {(value || []).map((key) => (
      <Badge
        key={key}
        tone={
          { vip: 'brand', high_spender: 'brand', loyal: 'good', at_risk: 'warn', dormant: 'bad' }[
            key
          ]
        }
      >
        {labels[key]?.[0] || key}
      </Badge>
    ))}
  </span>
);

function Detail({ id }) {
  const { can } = useApp();
  const state = useLoad('customers.get', { id });
  const [act, busy] = useAct();
  const [dialog, setDialog] = useState('');
  const [note, setNote] = useState('');
  const edit = can('customers.edit');
  const run = async (action, data, text) => {
    const out = await act(action, { id, ...data }, text);
    if (out) state.reload();
    return out;
  };
  return (
    <Load state={state}>
      {(data) => {
        const c = data.customer;
        return (
          <>
            <a className="back" href={href('customers')}>
              <ArrowLeft size={15} aria-hidden="true" /> Müşteriler
            </a>
            <Head
              title={c.name}
              note={[c.email, c.phone, [c.district, c.city].filter(Boolean).join(' / ')]
                .filter(Boolean)
                .join(', ')}
            >
              {edit && <Button onClick={() => setDialog('tags')}>Etiketle</Button>}
              {can('campaigns.edit') && (
                <Button onClick={() => go('campaigns/yeni', { customer: id })}>Özel kupon</Button>
              )}
              {can('messages.edit') && (
                <Button tone="primary" icon={Mail} onClick={() => setDialog('message')}>
                  Mesaj yaz
                </Button>
              )}
            </Head>
            <div className="badges">
              <Segments value={c.segments} labels={data.names} />
              {c.tags.map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
            </div>
            <div className="split">
              <div>
                <Panel title="Siparişler">
                  <Table
                    rows={data.orders}
                    limit={10}
                    empty="Henüz sipariş yok"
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
                      {
                        key: 'placed_at',
                        label: 'Tarih',
                        sort: true,
                        cell: (r) => date(r.placed_at),
                      },
                      {
                        key: 'total',
                        label: 'Tutar',
                        num: true,
                        sort: true,
                        cell: (r) => tl(r.total - r.cancelled_total - r.refunded_total),
                      },
                      { key: 'coupon', label: 'Kupon', cell: (r) => r.coupon || '–' },
                      {
                        key: 'status',
                        label: 'Durum',
                        cell: (r) => <Status of="order" value={r.status} />,
                      },
                    ]}
                  />
                </Panel>
                <div className="grid-2">
                  <Panel title="Aldığı kategoriler">
                    {data.habits.categories.length ? (
                      <Bars
                        label="Kategoriler"
                        rows={data.habits.categories.map((r) => ({ name: r.name, value: r.n }))}
                      />
                    ) : (
                      <Empty title="Alışveriş yok" />
                    )}
                  </Panel>
                  <Panel title="Beden ve renk">
                    <Facts
                      rows={[
                        [
                          'Beden',
                          data.habits.sizes.map((r) => `${r.name} (${r.n})`).join(', ') || '–',
                        ],
                        [
                          'Renk',
                          data.habits.colors.map((r) => `${r.name} (${r.n})`).join(', ') || '–',
                        ],
                        ['İade oranı', pct(data.habits.return_rate)],
                        ['Kuponlu sipariş', num(c.coupon_orders)],
                      ]}
                    />
                  </Panel>
                  <Panel title="Favorileri">
                    {data.favorites.length ? (
                      <div className="stack">
                        {data.favorites.map((row) => (
                          <Item
                            key={row.id}
                            image={row.image}
                            title={row.name}
                            note={tl(row.price)}
                          />
                        ))}
                      </div>
                    ) : (
                      <Empty title="Favori yok" />
                    )}
                  </Panel>
                  <Panel title="Son baktıkları" note="Analiz izni varsa kaydedilir">
                    {data.viewed.length ? (
                      <div className="stack">
                        {data.viewed.slice(0, 8).map((row) => (
                          <Item
                            key={row.id}
                            image={row.image}
                            title={row.name}
                            note={`${num(row.n)} kez, son ${date(row.at)}`}
                          />
                        ))}
                      </div>
                    ) : (
                      <Empty title="Kayıt yok" />
                    )}
                  </Panel>
                </div>
                <Panel title="Notlar">
                  {edit && (
                    <form
                      className="inline-form"
                      onSubmit={async (event) => {
                        event.preventDefault();
                        if (await run('customers.note', { body: note }, 'Not eklendi')) setNote('');
                      }}
                    >
                      <input
                        required
                        aria-label="Yeni not"
                        placeholder="Ekip için not yaz, müşteri görmez"
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                      />
                      <button className="btn" disabled={busy}>
                        Ekle
                      </button>
                    </form>
                  )}
                  <ul className="timeline">
                    {data.notes.map((row) => (
                      <li key={row.id}>
                        <b>{row.body}</b>
                        <span>{row.staff}</span>
                        <time>{dateTime(row.at || row.created_at)}</time>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
              <div>
                <Panel title="Değer">
                  <Facts
                    rows={[
                      ['Toplam harcama', <b key="t">{tl(c.spent)}</b>],
                      ['Sipariş', num(c.orders)],
                      ['Ortalama sepet', tl(c.basket)],
                      ['Tahmini yıllık değer', tl(c.yearly_value)],
                      ['İlk / son sipariş', `${date(c.first_order_at)} / ${date(c.last_order_at)}`],
                      [
                        'Alışveriş sıklığı',
                        c.usual_gap && `${num(Math.round(c.usual_gap))} günde bir`,
                      ],
                      ['Kayıp riski', pct(c.churn)],
                      ['RFM puanı', c.r && `${c.r} - ${c.f} - ${c.m} (yenilik, sıklık, tutar)`],
                    ]}
                  />
                </Panel>
                <Panel title="Kişi">
                  <Facts
                    rows={[
                      ['Üyelik', date(c.created_at)],
                      ['Geldiği yer', c.source || 'Doğrudan'],
                      ['Cinsiyet', c.gender],
                      ['Yaş', c.birth_year && num(new Date().getFullYear() - c.birth_year)],
                      ['Son ziyaret', date(c.seen_at)],
                    ]}
                  />
                </Panel>
                <Panel
                  title="İzinler"
                  note="İzni yalnızca müşteri verebilir. Geri çekme isteğini buradan kaydedebilirsin."
                >
                  {Object.entries(names.purpose).map(([key, label]) => {
                    const last = data.consents.find((row) => row.purpose === key);
                    return (
                      <div className="line" key={key}>
                        <span>
                          {label}
                          <small>{last ? `${date(last.at)}, ${last.source}` : 'Kayıt yok'}</small>
                        </span>
                        <Badge tone={c[`${key}_ok`] ? 'good' : 'mute'}>
                          {c[`${key}_ok`] ? 'Var' : 'Yok'}
                        </Badge>
                        {edit && c[`${key}_ok`] && (
                          <Button
                            small
                            disabled={busy}
                            onClick={() =>
                              run('customers.withdraw', { purpose: key }, `${label} izni kapatıldı`)
                            }
                          >
                            Kapat
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </Panel>
                {data.coupons.length > 0 && (
                  <Panel title="Özel kuponlar">
                    {data.coupons.map((row) => (
                      <div className="line" key={row.code}>
                        <span>
                          {row.code}
                          <small>{row.name}</small>
                        </span>
                        {row.used_at && <Badge tone="good">Kullanıldı</Badge>}
                      </div>
                    ))}
                  </Panel>
                )}
                <Panel title="Mesajlar">
                  {data.messages.length ? (
                    data.messages.slice(0, 10).map((row) => (
                      <div className="line" key={row.id}>
                        <span>
                          {row.subject || row.body}
                          <small>
                            {names.channel[row.channel]}, {dateTime(row.created_at)}
                          </small>
                        </span>
                        <Status of="message" value={row.status} />
                      </div>
                    ))
                  ) : (
                    <Empty title="Mesaj yok" />
                  )}
                </Panel>
              </div>
            </div>
            {dialog === 'tags' && (
              <FormDialog
                title="Etiketler"
                action="customers.tags"
                initial={{ tags: c.tags.join(', ') }}
                data={({ tags }) => ({ ids: [id], mode: 'set', tags: tags.split(',') })}
                fields={[['tags', 'Etiketler', 'text', { hint: 'Virgülle ayır.' }]]}
                done="Etiketler kaydedildi"
                onClose={() => setDialog('')}
                onDone={state.reload}
              />
            )}
            {dialog === 'message' && (
              <MessageDialog
                customers={[id]}
                title={`${c.name} için mesaj`}
                onClose={() => setDialog('')}
                onDone={state.reload}
              />
            )}
          </>
        );
      }}
    </Load>
  );
}

function Overview() {
  const state = useLoad('customers.overview');
  return (
    <Load state={state}>
      {(data) => {
        const cells = new Map(data.grid.map((row) => [`${row.r}${row.f}`, row]));
        const five = [5, 4, 3, 2, 1];
        const months = [...new Set(data.cohorts.map((row) => row.month))].sort();
        const cohort = new Map(data.cohorts.map((row) => [`${row.month}|${row.step}`, row.n]));
        const steps = [...new Set(data.cohorts.map((row) => row.step))].sort((a, b) => a - b);
        return (
          <>
            <dl className="figures">
              {[
                ['Kayıtlı müşteri', num(data.totals.customers)],
                ['Alışveriş yapan', num(data.totals.buyers)],
                [
                  'Tekrar alan',
                  pct(Math.round((data.totals.repeaters / Math.max(1, data.totals.buyers)) * 100)),
                ],
                ['Ortalama yıllık değer', tl0(data.totals.yearly_value)],
                ['Kayıp riski olan', num(data.totals.at_risk)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="grid-2">
              <Panel title="Gruplar" note="Alışverişe göre her gün kendiliğinden yenilenir">
                <Table
                  rows={data.groups}
                  rowKey={(row) => row.segment}
                  onRow={(row) => go('customers', { segment: row.segment })}
                  columns={[
                    {
                      key: 'segment',
                      label: 'Grup',
                      cell: (row) => (
                        <Item
                          title={data.segments[row.segment]?.[0]}
                          note={data.segments[row.segment]?.[1]}
                        />
                      ),
                    },
                    { key: 'n', label: 'Kişi', num: true, sort: true, cell: (r) => num(r.n) },
                    {
                      key: 'spent',
                      label: 'Harcama',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.spent),
                    },
                  ]}
                />
              </Panel>
              <Panel
                title="Yenilik ve sıklık"
                note="Sağ üst: yakında ve sık alanlar. Bir kutuya basınca o müşteriler açılır."
              >
                <Heat
                  label="Yenilik ve sıklığa göre müşteri sayısı"
                  corner="Sıklık"
                  rows={five.map((f) => ({ key: f, name: f }))}
                  columns={[...five].reverse().map((r) => ({ key: r, name: `Yenilik ${r}` }))}
                  cell={(row, column) => cells.get(`${column.key}${row.key}`)?.n}
                  onPick={(row, column) => go('customers', { r: column.key, f: row.key })}
                />
              </Panel>
            </div>
            <Panel
              title="Yeni müşteriler geri geliyor mu?"
              note="İlk siparişini aynı ay verenlerden kaçı sonraki aylarda yeniden aldı"
            >
              <Heat
                label="Aylara göre geri dönüş"
                corner="İlk sipariş"
                format={(value) => pct(Math.round(value))}
                rows={months.map((month) => ({
                  key: month,
                  name: `${monthName(month)} (${num(cohort.get(`${month}|0`) || 0)})`,
                }))}
                columns={steps
                  .filter((step) => step > 0)
                  .map((step) => ({ key: step, name: `${step}. ay` }))}
                cell={(row, column) => {
                  const start = cohort.get(`${row.key}|0`);
                  const n = cohort.get(`${row.key}|${column.key}`);
                  return start && n ? (n / start) * 100 : 0;
                }}
              />
            </Panel>
          </>
        );
      }}
    </Load>
  );
}

function List() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const groups = query.tab === 'groups';
  const state = useLoad('customers.list', query, { skip: groups });
  const overview = useLoad('customers.overview');
  const [picked, setPicked] = useState(new Set());
  const [dialog, setDialog] = useState('');
  const labels = overview.data?.segments || {};
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  const done = () => {
    setPicked(new Set());
    state.reload();
  };
  return (
    <>
      <Head title="Müşteriler">
        <Export list="customers" filters={query} />
      </Head>
      <Tabs
        value={groups ? 'groups' : ''}
        onChange={(tab) => go('customers', { tab })}
        options={[
          ['', 'Liste'],
          ['groups', 'Gruplar ve sadakat'],
        ]}
      />
      {groups ? (
        <Overview />
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Ad, e-posta, telefon"
            />
            <Pick
              label="Grup"
              value={query.segment}
              onChange={(segment) => set({ segment })}
              options={Object.entries(labels).map(([key, [name]]) => [key, name])}
            />
            <Pick
              label="İzin"
              value={query.consent}
              onChange={(consent) => set({ consent })}
              options={Object.entries(names.purpose)}
            />
            {(query.r || query.city || query.tag) && (
              <Button small onClick={() => set({ r: '', f: '', city: '', tag: '' })}>
                {query.r ? `Yenilik ${query.r}, sıklık ${query.f}` : query.city || query.tag}{' '}
                filtresini kaldır
              </Button>
            )}
          </div>
          <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
            {can('messages.edit') && (
              <Button small tone="primary" onClick={() => setDialog('message')}>
                Mesaj gönder
              </Button>
            )}
            {can('customers.edit') && (
              <Button small onClick={() => setDialog('tags')}>
                Etiket ekle
              </Button>
            )}
          </Bulk>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="customers"
                  rows={data.rows}
                  empty="Bu filtreye uyan müşteri yok"
                  select={picked}
                  onSelect={setPicked}
                  onRow={(row) => go(`customers/${row.id}`)}
                  sort={{ sort: query.sort || 'last_order_at', dir: query.dir || 'desc' }}
                  onSort={set}
                  columns={[
                    {
                      key: 'name',
                      label: 'Müşteri',
                      sort: true,
                      cell: (row) => (
                        <Item title={row.name} to={href(`customers/${row.id}`)} note={row.email} />
                      ),
                    },
                    { key: 'city', label: 'Şehir' },
                    {
                      key: 'segments',
                      label: 'Grup',
                      cell: (row) => <Segments value={row.segments} labels={labels} />,
                    },
                    {
                      key: 'orders',
                      label: 'Sipariş',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.orders),
                    },
                    {
                      key: 'spent',
                      label: 'Harcama',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.spent),
                    },
                    {
                      key: 'basket',
                      label: 'Ortalama sepet',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.basket),
                    },
                    {
                      key: 'last_order_at',
                      label: 'Son sipariş',
                      sort: true,
                      cell: (r) => date(r.last_order_at),
                    },
                    {
                      key: 'churn',
                      label: 'Kayıp riski',
                      num: true,
                      sort: true,
                      cell: (r) => pct(r.churn),
                    },
                    {
                      key: 'yearly_value',
                      label: 'Yıllık değer',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.yearly_value),
                    },
                    {
                      key: 'consent',
                      label: 'İzinler',
                      hide: true,
                      cell: (row) =>
                        Object.entries(names.purpose)
                          .filter(([key]) => row[`${key}_ok`])
                          .map(([, name]) => name)
                          .join(', ') || 'Yok',
                    },
                    { key: 'phone', label: 'Telefon', hide: true },
                    {
                      key: 'tags',
                      label: 'Etiket',
                      hide: true,
                      cell: (r) => r.tags.join(', ') || '–',
                    },
                    {
                      key: 'created_at',
                      label: 'Üyelik',
                      sort: true,
                      hide: true,
                      cell: (r) => date(r.created_at),
                    },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
      {dialog === 'message' && (
        <MessageDialog
          customers={[...picked]}
          title={`${picked.size} müşteriye mesaj`}
          onClose={() => setDialog('')}
          onDone={done}
        />
      )}
      {dialog === 'tags' && (
        <FormDialog
          title={`${picked.size} müşteriye etiket ekle`}
          action="customers.tags"
          data={({ tags }) => ({ ids: [...picked], tags: tags.split(',') })}
          fields={[['tags', 'Etiketler', 'text', { required: true, hint: 'Virgülle ayır.' }]]}
          done="Etiketler eklendi"
          onClose={() => setDialog('')}
          onDone={done}
        />
      )}
    </>
  );
}

export default function Customers() {
  const { route } = useApp();
  return route.path[1] ? <Detail key={route.path[1]} id={route.path[1]} /> : <List />;
}
