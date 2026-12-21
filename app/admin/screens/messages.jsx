import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { date, dateTime, go, href, names, num, useAct, useApp, useLoad, useQuery } from '../api';
import {
  Badge,
  Bulk,
  Button,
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

export function MessageDialog({ customers = [], title = 'Toplu mesaj', onClose, onDone }) {
  const { can } = useApp();
  const overview = useLoad(
    'customers.overview',
    {},
    { skip: customers.length > 0 || !can('customers.view') },
  );
  const templates = useLoad('messages.templates');
  const segments = Object.entries(overview.data?.segments || {}).map(([key, [name]]) => [
    key,
    name,
  ]);
  return (
    <FormDialog
      title={title}
      note="Mesaj sıraya alınır. E-posta veya SMS servisi bağlanana kadar kimseye gönderilmez."
      action="messages.send"
      initial={{ kind: customers.length === 1 ? 'support' : 'marketing', channel: 'email' }}
      data={({ at, template, ...values }) => ({
        ...values,
        customers,
        at: at ? new Date(at).toISOString() : '',
      })}
      fields={[
        !customers.length && ['segment', 'Kime', 'select', { required: true, options: segments }],
        [
          'kind',
          'Tür',
          'select',
          {
            empty: false,
            half: true,
            options: customers.length
              ? [
                  ['support', 'Destek'],
                  ['marketing', 'Pazarlama'],
                ]
              : [['marketing', 'Pazarlama']],
          },
        ],
        [
          'channel',
          'Kanal',
          'select',
          {
            empty: false,
            half: true,
            options: [
              ['email', 'E-posta'],
              ['sms', 'SMS'],
            ],
          },
        ],
        ['subject', 'Konu', 'text', { show: (v) => v.channel === 'email' }],
        [
          'body',
          'Mesaj',
          'textarea',
          { rows: 5, required: true, hint: '{ad} yazdığın yere müşterinin adı gelir.' },
        ],
        ['at', 'Gönderim zamanı', 'datetime-local', { hint: 'Boşsa hemen sıraya alınır.' }],
      ]}
      submit="Sıraya al"
      done={(out) =>
        `${out.queued} mesaj sıraya alındı${out.skipped ? `, ${out.skipped} kişinin izni veya iletişim bilgisi yok` : ''}`
      }
      onClose={onClose}
      onDone={onDone}
    >
      {(values, set) => (
        <>
          {values.kind === 'marketing' && (
            <p className="notice">
              Pazarlama mesajı yalnızca bu kanal için izin vermiş müşterilere gider.
            </p>
          )}
          {templates.data?.rows.some((row) => row.kind === values.kind) && (
            <Pick
              label="Hazır metin"
              all="Seç"
              value=""
              options={templates.data.rows
                .filter((row) => row.kind === values.kind && row.active)
                .map((row) => [row.id, row.name])}
              onChange={(id) => {
                const row = templates.data.rows.find((x) => x.id === id);
                if (!row) return;
                set('subject', row.subject);
                set('body', row.body);
                set('channel', row.channel);
              }}
            />
          )}
        </>
      )}
    </FormDialog>
  );
}

function Templates() {
  const { can } = useApp();
  const state = useLoad('messages.templates');
  const [editing, setEditing] = useState(null);
  const edit = can('messages.edit');
  return (
    <Load state={state}>
      {(data) => (
        <>
          <div className="toolbar">
            <p className="lead">
              İşlem mesajları sipariş adımlarında kendiliğinden hazırlanır. Pazarlama metinleri
              ayrıdır ve izin ister.
            </p>
            <div className="push" />
            {edit && (
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => setEditing({ kind: 'marketing', channel: 'email', active: true })}
              >
                Şablon ekle
              </Button>
            )}
          </div>
          <Table
            rows={data.rows}
            onRow={edit ? setEditing : undefined}
            columns={[
              {
                key: 'name',
                label: 'Şablon',
                sort: true,
                cell: (row) => (
                  <Item title={row.name} note={row.subject || row.body.slice(0, 60)} />
                ),
              },
              { key: 'kind', label: 'Tür', sort: true, cell: (row) => names.kind[row.kind] },
              { key: 'event', label: 'Ne zaman', cell: (row) => data.events[row.event] || 'Elle' },
              { key: 'channel', label: 'Kanal', cell: (row) => names.channel[row.channel] },
              {
                key: 'active',
                label: 'Durum',
                cell: (row) => (
                  <Badge tone={row.active ? 'good' : 'mute'}>
                    {row.active ? 'Açık' : 'Kapalı'}
                  </Badge>
                ),
              },
            ]}
          />
          {editing && (
            <FormDialog
              title={editing.id ? editing.name : 'Yeni şablon'}
              action="messages.saveTemplate"
              initial={editing}
              fields={[
                ['name', 'Şablon adı', 'text', { required: true }],
                [
                  'kind',
                  'Tür',
                  'select',
                  { empty: false, half: true, options: Object.entries(names.kind) },
                ],
                [
                  'channel',
                  'Kanal',
                  'select',
                  {
                    empty: false,
                    half: true,
                    options: [
                      ['email', 'E-posta'],
                      ['sms', 'SMS'],
                    ],
                  },
                ],
                [
                  'event',
                  'Ne zaman hazırlansın',
                  'select',
                  {
                    required: true,
                    show: (v) => v.kind === 'transactional',
                    options: Object.entries(data.events),
                  },
                ],
                ['subject', 'Konu', 'text', { show: (v) => v.channel === 'email' }],
                [
                  'body',
                  'Mesaj',
                  'textarea',
                  {
                    rows: 7,
                    required: true,
                    hint: 'Kullanılabilir alanlar: {ad}, {siparis}. Kargo mesajında {kargo} ve {takip}.',
                  },
                ],
                ['active', 'Şablon açık', 'check'],
              ]}
              done="Şablon kaydedildi"
              onClose={() => setEditing(null)}
              onDone={state.reload}
            />
          )}
        </>
      )}
    </Load>
  );
}

export default function Messages() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const onTemplates = query.tab === 'templates';
  const state = useLoad('messages.list', query, { skip: onTemplates, every: 30_000 });
  const [picked, setPicked] = useState(new Set());
  const [writing, setWriting] = useState(false);
  const [act, busy] = useAct();
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  const count = (kind) =>
    (state.data?.counts || [])
      .filter((row) => !kind || row.kind === kind)
      .reduce((n, row) => n + row.n, 0);
  const run = async (action, text) => {
    if (!(await act(action, { ids: [...picked] }, text))) return;
    setPicked(new Set());
    state.reload();
  };
  return (
    <>
      <Head title="İletişim">
        {can('messages.edit') && can('customers.view') && (
          <Button tone="primary" icon={Plus} onClick={() => setWriting(true)}>
            Toplu mesaj
          </Button>
        )}
      </Head>
      <Tabs
        value={onTemplates ? 'templates' : query.kind || ''}
        onChange={(key) => go('messages', key === 'templates' ? { tab: key } : { kind: key })}
        options={[
          ['', 'Bütün mesajlar', state.data && count()],
          ...Object.entries(names.kind).map(([key, name]) => [key, name, state.data && count(key)]),
          ['templates', 'Şablonlar'],
        ]}
      />
      {onTemplates ? (
        <Templates />
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Müşteri, sipariş no, metin"
            />
            <Pick
              label="Durum"
              value={query.status}
              onChange={(status) => set({ status })}
              options={Object.entries(names.message)}
            />
            <Pick
              label="Kanal"
              value={query.channel}
              onChange={(channel) => set({ channel })}
              options={[
                ['email', 'E-posta'],
                ['sms', 'SMS'],
              ]}
            />
          </div>
          <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
            {can('messages.edit') && (
              <>
                <Button small disabled={busy} onClick={() => run('messages.stop', 'Durduruldu')}>
                  Gönderimi durdur
                </Button>
                <Button
                  small
                  disabled={busy}
                  onClick={() => run('messages.retry', 'Yeniden sıraya alındı')}
                >
                  Yeniden dene
                </Button>
              </>
            )}
          </Bulk>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="messages"
                  rows={data.rows}
                  empty="Bu filtreye uyan mesaj yok"
                  select={picked}
                  onSelect={setPicked}
                  sort={{ sort: query.sort || 'created_at', dir: query.dir || 'desc' }}
                  onSort={set}
                  columns={[
                    {
                      key: 'customer',
                      label: 'Kime',
                      cell: (row) => (
                        <Item
                          title={row.customer || 'Silinmiş kişi'}
                          to={
                            row.customer && can('customers.view')
                              ? href(`customers/${row.customer_id}`)
                              : undefined
                          }
                          note={row.target}
                        />
                      ),
                    },
                    {
                      key: 'body',
                      label: 'Mesaj',
                      cell: (row) => (
                        <span className="clip" title={row.body}>
                          <b>{row.subject}</b> {row.body}
                        </span>
                      ),
                    },
                    {
                      key: 'kind',
                      label: 'Tür',
                      cell: (row) => `${names.kind[row.kind]}, ${names.channel[row.channel]}`,
                    },
                    {
                      key: 'created_at',
                      label: 'Hazırlandı',
                      sort: true,
                      cell: (row) => dateTime(row.created_at),
                    },
                    {
                      key: 'scheduled_at',
                      label: 'Gönderim',
                      sort: true,
                      hide: true,
                      cell: (row) => dateTime(row.scheduled_at),
                    },
                    {
                      key: 'status',
                      label: 'Durum',
                      sort: true,
                      cell: (row) => (
                        <span>
                          <Status of="message" value={row.status} />
                          {row.last_error && <small>{row.last_error}</small>}
                          {row.status === 'queued' && new Date(row.scheduled_at) > new Date() && (
                            <small>{date(row.scheduled_at)} için planlı</small>
                          )}
                        </span>
                      ),
                    },
                    {
                      key: 'attempts',
                      label: 'Deneme',
                      num: true,
                      hide: true,
                      cell: (r) => num(r.attempts),
                    },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
      {writing && <MessageDialog onClose={() => setWriting(false)} onDone={state.reload} />}
    </>
  );
}
