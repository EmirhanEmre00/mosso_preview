import { useState } from 'react';
import { Plus } from 'lucide-react';
import { dateTime, go, num, toInput, useAct, useApp, useLoad, useQuery } from '../api';
import {
  Badge,
  Button,
  Dialog,
  Facts,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Panel,
  Pick,
  SearchBox,
  Table,
  Tabs,
} from '../ui';

const rightNames = { view: 'Görme', edit: 'Düzenleme', delete: 'Silme', export: 'Dışa aktarma' };

/* Shown once. The server keeps only a hash of it. */
const NewPassword = ({ person, onClose }) => (
  <Dialog
    title="Geçici şifre"
    note={`${person.name} ilk girişten sonra değiştirmeli.`}
    onClose={onClose}
  >
    <output className="secret">{person.password}</output>
    <p className="quiet">Bu şifre bir daha gösterilmez. Güvendiğin bir yoldan ilet.</p>
    <footer>
      <Button tone="primary" onClick={onClose}>
        Not aldım
      </Button>
    </footer>
  </Dialog>
);

function Team({ state }) {
  const { can, me } = useApp();
  const [dialog, setDialog] = useState(null);
  const [password, setPassword] = useState(null);
  const edit = can('staff.edit');
  const { rows, roles } = state.data;
  return (
    <>
      <div className="toolbar">
        <div className="push" />
        {edit && (
          <Button tone="primary" icon={Plus} onClick={() => setDialog(['edit', { active: true }])}>
            Kişi ekle
          </Button>
        )}
      </div>
      <Table
        rows={rows}
        columns={[
          { key: 'name', label: 'Kişi', cell: (r) => <Item title={r.name} note={r.email} /> },
          { key: 'role', label: 'Rol' },
          {
            key: 'totp_enabled',
            label: 'İki adımlı doğrulama',
            cell: (r) => (
              <Badge tone={r.totp_enabled ? 'good' : 'warn'}>
                {r.totp_enabled ? 'Açık' : 'Kapalı'}
              </Badge>
            ),
          },
          { key: 'last_login_at', label: 'Son giriş', cell: (r) => dateTime(r.last_login_at) },
          { key: 'sessions', label: 'Açık oturum', num: true },
          {
            key: 'active',
            label: 'Durum',
            cell: (r) => (
              <Badge tone={!r.active ? 'mute' : r.locked ? 'bad' : 'good'}>
                {!r.active ? 'Kapalı' : r.locked ? 'Kilitli' : 'Açık'}
              </Badge>
            ),
          },
          edit && {
            key: 'x',
            label: 'İşlem',
            cell: (r) => (
              <span className="row-actions">
                <Button small onClick={() => setDialog(['edit', { ...r, role: r.role_id }])}>
                  Düzenle
                </Button>
                {r.id !== me.staff.id && (
                  <Button small onClick={() => setDialog(['reset', r])}>
                    Şifre sıfırla
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
      {dialog?.[0] === 'edit' && (
        <FormDialog
          title={dialog[1].id ? dialog[1].name : 'Kişi ekle'}
          action="staff.save"
          initial={dialog[1]}
          data={(v) => ({ id: v.id, name: v.name, email: v.email, role: v.role, active: v.active })}
          fields={[
            ['name', 'Ad soyad', 'text', { required: true }],
            ['email', 'E-posta', 'email', { required: true }],
            [
              'role',
              'Rol',
              'select',
              { required: true, options: roles.map((r) => [r.id, r.name]) },
            ],
            ['active', 'Giriş yapabilir', 'check'],
          ]}
          done="Kişi kaydedildi"
          onClose={() => setDialog(null)}
          onDone={(out, values) => {
            state.reload();
            if (out.password) setPassword({ name: values.name, password: out.password });
          }}
        />
      )}
      {dialog?.[0] === 'reset' && (
        <FormDialog
          title={`${dialog[1].name} için yeni şifre`}
          note="Kişinin bütün oturumları kapanır."
          action="staff.reset"
          data={(v) => ({ id: dialog[1].id, totp: v.totp === true })}
          fields={[['totp', 'İki adımlı doğrulamayı da sıfırla', 'check']]}
          submit="Yeni şifre oluştur"
          onClose={() => setDialog(null)}
          onDone={(out) => {
            state.reload();
            setPassword({ name: dialog[1].name, password: out.password });
          }}
        />
      )}
      {password && <NewPassword person={password} onClose={() => setPassword(null)} />}
    </>
  );
}

function Roles({ state }) {
  const { can } = useApp();
  const { roles, areas, rights } = state.data;
  const [editing, setEditing] = useState(null);
  const edit = can('staff.edit');
  return (
    <>
      <div className="toolbar">
        <p className="lead">
          Yetki sunucuda denetlenir. Müşteri ekranını göremeyen roller, siparişlerde kişisel bilgiyi
          yalnızca işi kadar görür.
        </p>
        <div className="push" />
        {edit && (
          <Button icon={Plus} onClick={() => setEditing({ permissions: {} })}>
            Rol ekle
          </Button>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Alan</th>
              {roles.map((role) => (
                <th key={role.id}>
                  {role.name}
                  {edit && role.id !== 'owner' && (
                    <Button small onClick={() => setEditing(role)}>
                      Düzenle
                    </Button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Object.entries(areas).map(([area, name]) => (
              <tr key={area}>
                <th scope="row">{name}</th>
                {roles.map((role) => (
                  <td key={role.id}>
                    {role.permissions[area]?.length === rights.length
                      ? 'Hepsi'
                      : (role.permissions[area] || []).map((r) => rightNames[r]).join(', ') || '–'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <FormDialog
          wide
          title={editing.id ? `${editing.name} rolü` : 'Yeni rol'}
          action="staff.saveRole"
          initial={{ id: editing.id, name: editing.name, permissions: editing.permissions }}
          fields={[['name', 'Rol adı', 'text', { required: true }]]}
          done="Rol kaydedildi"
          onClose={() => setEditing(null)}
          onDone={state.reload}
        >
          {(values, set) => (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Alan</th>
                    {rights.map((right) => (
                      <th key={right}>{rightNames[right]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(areas).map(([area, name]) => (
                    <tr key={area}>
                      <th scope="row">{name}</th>
                      {rights.map((right) => {
                        const now = values.permissions[area] || [];
                        return (
                          <td key={right}>
                            <input
                              type="checkbox"
                              aria-label={`${name}, ${rightNames[right]}`}
                              checked={now.includes(right)}
                              onChange={() =>
                                set('permissions', {
                                  ...values.permissions,
                                  [area]: now.includes(right)
                                    ? right === 'view'
                                      ? []
                                      : now.filter((x) => x !== right)
                                    : [...new Set([...now, 'view', right])],
                                })
                              }
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </FormDialog>
      )}
    </>
  );
}

function Log({ query, set, people }) {
  const state = useLoad('staff.audit', query);
  return (
    <>
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="İşlem, kayıt no, kişi"
        />
        <Pick
          label="Kişi"
          value={query.staff}
          onChange={(staff) => set({ staff })}
          options={people.map((r) => [r.id, r.name])}
        />
        <label className="pick">
          <span>Tarih</span>
          {['from', 'to'].map((key) => (
            <input
              key={key}
              type="date"
              aria-label={key === 'from' ? 'Başlangıç tarihi' : 'Bitiş tarihi'}
              value={query[key] || ''}
              onChange={(event) => set({ [key]: event.target.value })}
            />
          ))}
        </label>
      </div>
      <Load state={state}>
        {(data) => (
          <>
            <Table
              rows={data.rows}
              empty="Bu filtreye uyan işlem yok"
              columns={[
                { key: 'at', label: 'Zaman', cell: (r) => dateTime(r.at) },
                { key: 'staff_name', label: 'Kişi', cell: (r) => r.staff_name || 'Sistem' },
                {
                  key: 'action',
                  label: 'İşlem',
                  cell: (r) => <Item title={r.action} note={r.entity_id} />,
                },
                {
                  key: 'detail',
                  label: 'Ayrıntı',
                  cell: (r) => (
                    <code className="clip" title={JSON.stringify(r.detail)}>
                      {Object.entries(r.detail || {})
                        .map(
                          ([key, value]) =>
                            `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`,
                        )
                        .join(', ') || '–'}
                    </code>
                  ),
                },
                { key: 'ip', label: 'IP' },
              ]}
            />
            <Pager total={data.total} query={query} set={set} />
          </>
        )}
      </Load>
    </>
  );
}

function System() {
  const { can } = useApp();
  const state = useLoad('system.status', {}, { every: 30_000 });
  const stock = useLoad('stock.table', {}, { skip: !can('stock.view') });
  const [editing, setEditing] = useState(false);
  const [act, busy] = useAct();
  const edit = can('staff.edit');
  return (
    <Load state={state}>
      {(data) => {
        const { settings, database } = data;
        return (
          <>
            {data.mode !== 'live' && (
              <p className="notice">
                Örnek veriyle çalışıyorsun. Gerçek mağaza ayrı bir veri alanında durur, iki kayıt
                birbirine karışmaz.
              </p>
            )}
            <Panel
              title="Dış bağlantılar"
              note="Bağlı olmayan servis adına hiçbir işlem yapılmış gösterilmez"
            >
              <Table
                rows={data.integrations}
                columns={[
                  { key: 'name', label: 'Servis', cell: (r) => <b>{r.name}</b> },
                  {
                    key: 'connected',
                    label: 'Durum',
                    cell: (r) => (
                      <Badge tone={r.connected ? 'good' : 'warn'}>
                        {r.connected ? 'Bağlı' : 'Bağlı değil'}
                      </Badge>
                    ),
                  },
                  { key: 'effect', label: 'Şu anki çalışma' },
                  { key: 'need', label: 'Bağlamak için gereken' },
                ]}
              />
            </Panel>
            <div className="grid-2">
              <Panel
                title="Mağaza ayarları"
                actions={
                  edit && (
                    <Button small onClick={() => setEditing(true)}>
                      Düzenle
                    </Button>
                  )
                }
              >
                <Facts
                  rows={[
                    [
                      'Kargo ücreti',
                      settings.shipping.fee ? `${toInput(settings.shipping.fee)} TL` : 'Ücretsiz',
                    ],
                    [
                      'Ücretsiz kargo sınırı',
                      settings.shipping.free_over
                        ? `${toInput(settings.shipping.free_over)} TL`
                        : 'Yok',
                    ],
                    ['Ödenmeyen sipariş', `${num(settings.orders.unpaid_hours)} saat sonra iptal`],
                    ['İade süresi', `${num(settings.returns.days)} gün`],
                  ]}
                />
              </Panel>
              <Panel title="Veritabanı ve güvenlik">
                <Facts
                  rows={[
                    ['Tür', database.kind === 'local' ? 'Bu bilgisayardaki dosya' : 'PostgreSQL'],
                    ['Veri alanı', database.schema],
                    database.kind !== 'local' && [
                      'Sunucu kimliği',
                      <Badge key="v" tone={database.verified ? 'good' : 'warn'}>
                        {database.verified ? 'Doğrulandı' : 'Sertifika eklenmedi'}
                      </Badge>,
                    ],
                    [
                      'Kayıtlar',
                      `${num(database.orders)} sipariş, ${num(database.customers)} müşteri, ${num(database.events)} davranış`,
                    ],
                    [
                      'İki adımlı doğrulaması olmayan yönetici',
                      data.owners_without_totp ? (
                        <Badge key="o" tone="warn">
                          {num(data.owners_without_totp)}
                        </Badge>
                      ) : (
                        'Yok'
                      ),
                    ],
                  ]}
                />
              </Panel>
              <Panel title="Arka plan işleri">
                <Table
                  rows={data.jobs}
                  rowKey={(row) => row.name}
                  columns={[
                    {
                      key: 'label',
                      label: 'İş',
                      cell: (r) => (
                        <Item
                          title={r.label}
                          note={
                            r.minutes >= 1440
                              ? 'Günde bir'
                              : r.minutes >= 60
                                ? `${r.minutes / 60} saatte bir`
                                : `${r.minutes} dakikada bir`
                          }
                        />
                      ),
                    },
                    {
                      key: 'last',
                      label: 'Son çalışma',
                      cell: (r) => (
                        <Item
                          title={dateTime(r.ran_at || r.last_run_at || r.finished_at)}
                          note={r.note || r.last_note}
                        />
                      ),
                    },
                    edit && {
                      key: 'x',
                      label: 'İşlem',
                      cell: (r) => (
                        <Button
                          small
                          disabled={busy}
                          onClick={async () => {
                            if (await act('system.runJob', { name: r.name }, `${r.label} çalıştı`))
                              state.reload();
                          }}
                        >
                          Çalıştır
                        </Button>
                      ),
                    },
                  ]}
                />
              </Panel>
              <Panel
                title="Yedekler"
                note="Geri yükleme komut satırından yapılır: npm run office:db -- yukle <dosya>"
              >
                <Table
                  rows={data.backups}
                  rowKey={(row) => row.name || row.file}
                  empty="Henüz yedek yok"
                  hint="Yedekleme işini çalıştırınca burada görünür."
                  columns={[
                    { key: 'name', label: 'Dosya', cell: (r) => r.name || r.file },
                    { key: 'at', label: 'Zaman', cell: (r) => dateTime(r.at) },
                    {
                      key: 'size',
                      label: 'Boyut',
                      num: true,
                      cell: (r) => `${num(Math.round((r.size || 0) / 1024))} KB`,
                    },
                  ]}
                />
              </Panel>
            </div>
            {editing && (
              <FormDialog
                title="Mağaza ayarları"
                action="system.saveStore"
                initial={{
                  fee: toInput(settings.shipping.fee),
                  free_over: toInput(settings.shipping.free_over),
                  unpaid_hours: settings.orders.unpaid_hours,
                  return_days: settings.returns.days,
                  main_warehouse: settings.main_warehouse.id,
                }}
                fields={[
                  ['fee', 'Kargo ücreti (TL)', 'money', { half: true }],
                  ['free_over', 'Ücretsiz kargo sınırı (TL)', 'money', { half: true }],
                  [
                    'unpaid_hours',
                    'Ödenmeyen sipariş kaç saat sonra iptal olsun',
                    'number',
                    { hint: '0 yazarsan iptal edilmez.' },
                  ],
                  [
                    'return_days',
                    'İade süresi (gün)',
                    'number',
                    { hint: 'Cayma hakkı nedeniyle en az 14 gün.' },
                  ],
                  [
                    'main_warehouse',
                    'Siparişlerin çıktığı depo',
                    'select',
                    {
                      empty: false,
                      options: (stock.data?.warehouses || [settings.main_warehouse])
                        .filter((w) => w.sellable !== false)
                        .map((w) => [w.id, w.name || w.id]),
                    },
                  ],
                ]}
                done="Mağaza ayarları kaydedildi"
                onClose={() => setEditing(false)}
                onDone={state.reload}
              />
            )}
          </>
        );
      }}
    </Load>
  );
}

export default function Staff() {
  const [query, set] = useQuery();
  const state = useLoad('staff.list');
  const tab = query.tab || '';
  return (
    <>
      <Head title="Ekip ve ayarlar" />
      <Tabs
        value={tab}
        onChange={(key) => go('staff', { tab: key })}
        options={[
          ['', 'Ekip'],
          ['roles', 'Yetkiler'],
          ['log', 'İşlem geçmişi'],
          ['system', 'Sistem ve bağlantılar'],
        ]}
      />
      {tab === 'system' ? (
        <System />
      ) : (
        <Load state={state}>
          {(data) =>
            tab === 'roles' ? (
              <Roles state={state} />
            ) : tab === 'log' ? (
              <Log query={query} set={set} people={data.rows} />
            ) : (
              <Team state={state} />
            )
          }
        </Load>
      )}
    </>
  );
}
