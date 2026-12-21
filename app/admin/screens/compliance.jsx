import { useState } from 'react';
import { Plus } from 'lucide-react';
import {
  date,
  dateTime,
  go,
  href,
  names,
  num,
  saveFile,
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
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Panel,
  Pick,
  Table,
  Tabs,
} from '../ui';

const companyFields = [
  ['name', 'Ticaret unvanı'],
  ['tax_office', 'Vergi dairesi', 'text', { half: true }],
  ['tax_no', 'Vergi no', 'text', { half: true }],
  ['mersis', 'MERSİS no', 'text', { half: true }],
  ['trade_registry', 'Ticaret sicil no', 'text', { half: true }],
  ['address', 'Adres', 'textarea', { rows: 2 }],
  ['return_address', 'İade adresi', 'textarea', { rows: 2 }],
  ['phone', 'Telefon', 'tel', { half: true }],
  ['email', 'E-posta', 'email', { half: true }],
  ['kep', 'KEP adresi', 'text', { half: true }],
  ['website', 'Site adresi', 'text', { half: true }],
  ['etbis', 'ETBİS kaydı', 'text', { half: true }],
  ['iys_brand', 'İYS marka kodu', 'text', { half: true }],
  ['verbis', 'VERBİS durumu'],
];
const needs = { expert: 'Uzman kontrolü gerekli', integration: 'Dış bağlantı gerekli' };
const daysLeft = (row) =>
  row.status !== 'open' ? null : row.days_left == null ? (
    '–'
  ) : row.days_left < 0 ? (
    <Badge tone="bad">{num(-row.days_left)} gün geçti</Badge>
  ) : (
    <Badge tone={row.days_left <= 7 ? 'bad' : row.days_left <= 30 ? 'warn' : 'mute'}>
      {num(row.days_left)} gün kaldı
    </Badge>
  );

function Requests({ data, reload }) {
  const { can } = useApp();
  const [dialog, setDialog] = useState(null);
  const [act, busy] = useAct();
  const edit = can('compliance.edit');
  return (
    <>
      <div className="toolbar">
        <p className="lead">
          Başvurular en geç 30 gün içinde yanıtlanır. Silme isteği tamamlanınca kişinin bilgileri
          kaldırılır, kanunen saklanması gereken sipariş kaydı kimliksiz kalır.
        </p>
        <div className="push" />
        {edit && (
          <Button tone="primary" icon={Plus} onClick={() => setDialog({ open: true })}>
            Başvuru kaydet
          </Button>
        )}
      </div>
      <Table
        rows={data.requests}
        empty="Başvuru yok"
        columns={[
          {
            key: 'applicant',
            label: 'Başvuran',
            cell: (row) => (
              <Item
                title={row.applicant}
                to={
                  row.customer && can('customers.view')
                    ? href(`customers/${row.customer_id}`)
                    : undefined
                }
                note={row.detail}
              />
            ),
          },
          { key: 'kind', label: 'İstek', cell: (row) => data.names.requests[row.kind] },
          { key: 'received_on', label: 'Geliş', sort: true, cell: (row) => date(row.received_on) },
          { key: 'due_on', label: 'Son gün', sort: true, cell: (row) => date(row.due_on) },
          {
            key: 'status',
            label: 'Durum',
            cell: (row) =>
              daysLeft(row) || (
                <Item
                  title={row.status === 'completed' ? 'Tamamlandı' : 'Reddedildi'}
                  note={row.result}
                />
              ),
          },
          {
            key: 'x',
            label: 'İşlem',
            cell: (row) =>
              row.status === 'open' && (
                <span className="row-actions">
                  {row.customer_id && can('compliance.export') && (
                    <Button
                      small
                      disabled={busy}
                      onClick={async () => {
                        const out = await act(
                          'compliance.personFile',
                          { customer: row.customer_id },
                          'Kişi dosyası hazır',
                        );
                        if (out) saveFile(out);
                      }}
                    >
                      Kişi dosyası
                    </Button>
                  )}
                  {edit && (
                    <Button small tone="primary" onClick={() => setDialog(row)}>
                      Sonuçlandır
                    </Button>
                  )}
                </span>
              ),
          },
        ]}
      />
      {dialog?.open && (
        <RequestDialog data={data} onClose={() => setDialog(null)} onDone={reload} />
      )}
      {dialog?.id && (
        <FormDialog
          title={`${dialog.applicant}: ${data.names.requests[dialog.kind]}`}
          note={
            ['erase', 'anonymize'].includes(dialog.kind)
              ? 'Tamamlandı seçersen kişinin bilgileri kalıcı olarak kaldırılır. Bu işlem geri alınamaz.'
              : undefined
          }
          tone={['erase', 'anonymize'].includes(dialog.kind) ? 'danger' : 'primary'}
          action="compliance.closeRequest"
          initial={{ status: 'completed' }}
          data={(values) => ({ ...values, id: dialog.id })}
          fields={[
            [
              'status',
              'Sonuç',
              'select',
              {
                empty: false,
                options: [
                  ['completed', 'Tamamlandı'],
                  ['rejected', 'Reddedildi'],
                ],
              },
            ],
            [
              'result',
              'Yapılan işlem veya gerekçe',
              'textarea',
              { required: true, hint: 'Kişiye verdiğin yanıtı özetle.' },
            ],
          ]}
          submit="Sonuçlandır"
          done="Başvuru kapatıldı"
          onClose={() => setDialog(null)}
          onDone={reload}
        />
      )}
    </>
  );
}
function RequestDialog({ data, onClose, onDone }) {
  const { can } = useApp();
  const [search, setSearch] = useState('');
  const people = useLoad(
    'customers.list',
    { search, size: 20 },
    { skip: search.length < 3 || !can('customers.view') },
  );
  return (
    <FormDialog
      title="KVKK başvurusu"
      action="compliance.openRequest"
      initial={{ received_on: today(), kind: 'access' }}
      fields={[
        ['applicant', 'Başvuranın adı', 'text', { required: true }],
        [
          'customer',
          'Müşteri kaydı',
          'select',
          {
            empty: 'Kayıtlı müşteri değil',
            options: (people.data?.rows || []).map((c) => [c.id, `${c.name}, ${c.email}`]),
            hint: 'Silme ve kişi dosyası için kayıt seçilmeli.',
          },
        ],
        [
          'kind',
          'İstek',
          'select',
          { empty: false, half: true, options: Object.entries(data.names.requests) },
        ],
        ['received_on', 'Geliş tarihi', 'date', { half: true, required: true }],
        ['detail', 'Ayrıntı', 'textarea', { rows: 3 }],
      ]}
      done="Başvuru kaydedildi"
      onClose={onClose}
      onDone={onDone}
    >
      {can('customers.view') && (
        <label className="field">
          <span>Müşteriyi bul</span>
          <input
            type="search"
            placeholder="Ad, e-posta veya telefon (en az 3 harf)"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      )}
    </FormDialog>
  );
}

function Obligations({ data, reload }) {
  const { can } = useApp();
  const [dialog, setDialog] = useState(null);
  const edit = can('compliance.edit');
  const close = () => setDialog(null);
  return (
    <>
      <div className="toolbar">
        <p className="lead">
          Bu liste hatırlatmadır, hukuki görüş değildir. Süre ve kapsam değişebilir, kaynağı aç ve
          mali müşavirin veya avukatınla doğrula.
        </p>
        <div className="push" />
        {edit && (
          <Button icon={Plus} onClick={() => setDialog(['edit', {}])}>
            Yükümlülük ekle
          </Button>
        )}
      </div>
      <Table
        rows={data.obligations}
        empty="Kayıt yok"
        columns={[
          {
            key: 'title',
            label: 'Yükümlülük',
            cell: (row) => <Item title={row.title} note={`${row.area}. ${row.detail}`} />,
          },
          {
            key: 'due_on',
            label: 'Son tarih',
            sort: true,
            cell: (row) => (
              <span className="badges">
                {date(row.due_on)} {daysLeft(row)}
              </span>
            ),
          },
          {
            key: 'needs',
            label: 'Durum',
            cell: (row) =>
              row.status === 'done' ? (
                <Item title="Tamamlandı" note={row.document_ref} />
              ) : row.needs ? (
                <Badge tone="warn">{needs[row.needs]}</Badge>
              ) : (
                'Açık'
              ),
          },
          {
            key: 'source_url',
            label: 'Kaynak',
            cell: (row) =>
              row.source_url ? (
                <a href={row.source_url} target="_blank" rel="noreferrer">
                  Kaynağı aç
                </a>
              ) : (
                '–'
              ),
          },
          edit && {
            key: 'x',
            label: 'İşlem',
            cell: (row) =>
              row.status === 'open' && (
                <span className="row-actions">
                  <Button small onClick={() => setDialog(['edit', row])}>
                    Düzenle
                  </Button>
                  <Button small onClick={() => setDialog(['done', row])}>
                    Yapıldı
                  </Button>
                </span>
              ),
          },
        ]}
      />
      {dialog?.[0] === 'edit' && (
        <FormDialog
          title={dialog[1].id ? 'Yükümlülüğü düzenle' : 'Yükümlülük ekle'}
          action="compliance.saveObligation"
          initial={dialog[1]}
          fields={[
            ['title', 'Başlık', 'text', { required: true }],
            ['area', 'Alan', 'text', { required: true, half: true }],
            ['owner', 'Sorumlu', 'text', { half: true }],
            ['detail', 'Açıklama', 'textarea', { rows: 3 }],
            ['due_on', 'Son tarih', 'date', { half: true }],
            [
              'repeats',
              'Tekrar',
              'select',
              {
                half: true,
                empty: 'Tek sefer',
                options: [
                  ['monthly', 'Her ay'],
                  ['yearly', 'Her yıl'],
                ],
              },
            ],
            ['needs', 'Gereken', 'select', { empty: 'Yok', options: Object.entries(needs) }],
            ['source_url', 'Kaynak adresi', 'url'],
          ]}
          done="Yükümlülük kaydedildi"
          onClose={close}
          onDone={reload}
        />
      )}
      {dialog?.[0] === 'done' && (
        <FormDialog
          title={dialog[1].title}
          note="Panel resmî kuruma bildirim yapmaz. İşlemi kurumda tamamladıysan belge numarasını yaz."
          action="compliance.doneObligation"
          data={(values) => ({ ...values, id: dialog[1].id })}
          fields={[['document_ref', 'Belge veya işlem numarası', 'text', { required: true }]]}
          submit="Yapıldı"
          done="Yükümlülük tamamlandı"
          onClose={close}
          onDone={reload}
        />
      )}
    </>
  );
}

function Texts({ data, reload }) {
  const { can } = useApp();
  const [dialog, setDialog] = useState(null);
  const edit = can('compliance.edit');
  const close = () => setDialog(null);
  return (
    <>
      <div className="toolbar">
        <p className="lead">
          Hazır metinler taslaktır. Yayınlanan metin değişmez, yeni sürüm eklenir; böylece kimin
          hangi metni onayladığı belli kalır.
        </p>
        <div className="push" />
        {edit && (
          <Button icon={Plus} onClick={() => setDialog(['edit', { kind: 'notice' }])}>
            Yeni sürüm
          </Button>
        )}
      </div>
      <Table
        rows={data.texts}
        onRow={(row) => setDialog([row.status === 'draft' && edit ? 'edit' : 'read', row])}
        columns={[
          {
            key: 'title',
            label: 'Metin',
            sort: true,
            cell: (row) => <Item title={row.title} note={data.names.texts[row.kind]} />,
          },
          { key: 'version', label: 'Sürüm' },
          {
            key: 'status',
            label: 'Durum',
            cell: (row) => (
              <Badge tone={{ draft: 'warn', published: 'good' }[row.status]}>
                {
                  {
                    draft: 'Taslak, uzman kontrolü bekliyor',
                    published: 'Yayında',
                    retired: 'Eski sürüm',
                  }[row.status]
                }
              </Badge>
            ),
          },
          { key: 'published_at', label: 'Yayın', cell: (row) => date(row.published_at) },
          edit && {
            key: 'x',
            label: 'İşlem',
            cell: (row) =>
              row.status === 'draft' && (
                <Button small onClick={() => setDialog(['publish', row])}>
                  Yayınla
                </Button>
              ),
          },
        ]}
      />
      {dialog?.[0] === 'edit' && (
        <FormDialog
          wide
          title={dialog[1].id ? dialog[1].title : 'Yeni metin sürümü'}
          action="compliance.saveText"
          initial={dialog[1]}
          data={(v) => ({
            id: v.id,
            kind: v.kind,
            version: v.version,
            title: v.title,
            body: v.body,
          })}
          fields={[
            [
              'kind',
              'Metin türü',
              'select',
              { empty: false, half: true, options: Object.entries(data.names.texts) },
            ],
            ['version', 'Sürüm', 'text', { half: true, required: true, placeholder: '2027-01' }],
            ['title', 'Başlık', 'text', { required: true }],
            ['body', 'Metin', 'textarea', { rows: 14, required: true }],
          ]}
          submit="Taslağı kaydet"
          done="Taslak kaydedildi"
          onClose={close}
          onDone={reload}
        />
      )}
      {dialog?.[0] === 'publish' && (
        <FormDialog
          title={`${dialog[1].title} yayınlansın mı?`}
          note="Yayındaki sürüm eski sürüme döner. Yayınlanan metin sonradan değiştirilemez."
          action="compliance.saveText"
          data={(v) => ({
            id: dialog[1].id,
            kind: dialog[1].kind,
            publish: true,
            expert_checked: v.expert_checked === true,
          })}
          fields={[
            [
              'expert_checked',
              'Bu metni bir hukuk uzmanı kontrol etti',
              'check',
              { required: true },
            ],
          ]}
          submit="Yayınla"
          done="Metin yayınlandı"
          onClose={close}
          onDone={reload}
        />
      )}
      {dialog?.[0] === 'read' && (
        <Panel
          title={dialog[1].title}
          actions={
            <Button small onClick={close}>
              Kapat
            </Button>
          }
        >
          <p className="legal">{dialog[1].body}</p>
        </Panel>
      )}
    </>
  );
}

function Consents({ data, query, set }) {
  const state = useLoad('compliance.consents', query);
  return (
    <>
      <dl className="figures">
        {Object.entries(names.purpose).map(([key, label]) => (
          <div key={key}>
            <dt>{label} izni</dt>
            <dd>{num(data.consent[key])}</dd>
            <span className="change">{num(data.consent.people)} müşteriden</span>
          </div>
        ))}
        <div>
          <dt>İYS’ye bildirilmeyi bekleyen</dt>
          <dd>{num(data.iys_waiting)}</dd>
          <span className="change">İYS bağlantısı yok, hiçbiri bildirilmedi</span>
        </div>
      </dl>
      <div className="toolbar">
        <Pick
          label="İzin"
          value={query.purpose}
          onChange={(purpose) => set({ purpose })}
          options={Object.entries(names.purpose)}
        />
        <Pick
          label="Karar"
          value={query.granted}
          onChange={(granted) => set({ granted })}
          options={[
            ['yes', 'Verdi'],
            ['no', 'Vermedi veya geri çekti'],
          ]}
        />
      </div>
      <Load state={state}>
        {(list) => (
          <>
            <Table
              rows={list.rows}
              empty="Kayıt yok"
              columns={[
                { key: 'at', label: 'Zaman', cell: (r) => dateTime(r.at) },
                {
                  key: 'customer',
                  label: 'Kişi',
                  cell: (r) => r.customer || 'Üye olmayan ziyaretçi',
                },
                { key: 'purpose', label: 'Amaç', cell: (r) => names.purpose[r.purpose] },
                {
                  key: 'granted',
                  label: 'Karar',
                  cell: (r) => (
                    <Badge tone={r.granted ? 'good' : 'mute'}>
                      {r.granted ? 'Verdi' : 'Vermedi'}
                    </Badge>
                  ),
                },
                { key: 'text_version', label: 'Metin sürümü' },
                { key: 'source', label: 'Nereden' },
                {
                  key: 'iys_status',
                  label: 'İYS',
                  cell: (r) =>
                    r.purpose === 'analysis'
                      ? 'Gerekmez'
                      : r.iys_status === 'not_connected'
                        ? 'Bildirilmedi'
                        : r.iys_status,
                },
              ]}
            />
            <Pager total={list.total} query={query} set={set} />
          </>
        )}
      </Load>
    </>
  );
}

function Company({ data, reload }) {
  const { can } = useApp();
  const [dialog, setDialog] = useState('');
  const edit = can('compliance.edit');
  return (
    <div className="grid-2">
      <Panel
        title="Şirket bilgileri"
        note="Etiket, fiş ve sözleşmelerde kullanılır"
        actions={
          edit && (
            <Button small onClick={() => setDialog('company')}>
              Düzenle
            </Button>
          )
        }
      >
        <Facts
          rows={companyFields.map(([key, label]) => [
            label,
            data.company[key] || <Badge tone="warn">Eksik</Badge>,
          ])}
        />
      </Panel>
      <Panel
        title="Saklama süreleri"
        note="Süresi dolan kayıtlar her gece temizlenir"
        actions={
          edit && (
            <Button small onClick={() => setDialog('retention')}>
              Düzenle
            </Button>
          )
        }
      >
        <Facts
          rows={[
            ['Davranış kayıtları', `${num(data.retention.events_days)} gün`],
            ['Mesaj geçmişi', `${num(data.retention.messages_days)} gün`],
            ['Sipariş ve ödeme', `${num(data.retention.orders_years)} yıl`],
          ]}
        />
      </Panel>
      {dialog === 'company' && (
        <FormDialog
          title="Şirket bilgileri"
          action="compliance.saveCompany"
          initial={data.company}
          data={(company) => ({ company })}
          fields={companyFields}
          done="Şirket bilgileri kaydedildi"
          onClose={() => setDialog('')}
          onDone={reload}
        />
      )}
      {dialog === 'retention' && (
        <FormDialog
          title="Saklama süreleri"
          note="Süreyi kısaltırsan eski kayıtlar bu gece silinir."
          action="compliance.saveRetention"
          initial={data.retention}
          fields={[
            ['events_days', 'Davranış kayıtları (gün)', 'number', { required: true }],
            ['messages_days', 'Mesaj geçmişi (gün)', 'number', { required: true }],
            ['orders_years', 'Sipariş ve ödeme (yıl, en az 10)', 'number', { required: true }],
          ]}
          done="Saklama süreleri kaydedildi"
          onClose={() => setDialog('')}
          onDone={reload}
        />
      )}
    </div>
  );
}

export default function Compliance() {
  const [query, set] = useQuery();
  const state = useLoad('compliance.overview');
  const tab = query.tab || '';
  const Tab = {
    '': Requests,
    obligations: Obligations,
    texts: Texts,
    consents: Consents,
    company: Company,
  }[tab];
  return (
    <>
      <Head title="KVKK ve şirket" />
      <Tabs
        value={tab}
        onChange={(key) => go('compliance', { tab: key })}
        options={[
          ['', 'Başvurular', state.data?.requests.filter((r) => r.status === 'open').length],
          [
            'obligations',
            'Yükümlülükler',
            state.data?.obligations.filter((r) => r.status === 'open').length,
          ],
          ['texts', 'Hukuki metinler'],
          ['consents', 'İzin kayıtları'],
          ['company', 'Şirket ve saklama'],
        ]}
      />
      <Load state={state}>
        {(data) => Tab && <Tab data={data} reload={state.reload} query={query} set={set} />}
      </Load>
    </>
  );
}
