import { useState } from 'react';
import { date, href, names, num, pct, tl, tl0, useAct, useApp, useLoad, useQuery } from '../api';
import {
  Badge,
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
import { Bars } from '../charts';
import { returnReasons } from '../../../lib/order-lifecycle.mjs';

/* Each returned piece is either fit to sell again, damaged, or written off. */
function Inspect({ row, onClose, onDone }) {
  const [lines, setLines] = useState(() =>
    Object.fromEntries(row.lines.map((line) => [line.id, { restocked: line.qty, damaged: 0 }])),
  );
  const set = (line, key, value) =>
    setLines((old) => {
      const next = { ...old[line.id], [key]: value };
      const other = key === 'restocked' ? 'damaged' : 'restocked';
      next[other] = Math.min(next[other], line.qty - value);
      return { ...old, [line.id]: next };
    });
  return (
    <FormDialog
      title={`${row.id} kabul et`}
      note={
        row.kind === 'exchange'
          ? `Yerine ${row.exchange_to || 'seçilen ürün'} için yeni sipariş açılır.`
          : `Müşteriye ${tl(row.refund)} iade edilecek. Para gönderimi ödeme ekranından yapılır.`
      }
      action="returns.approve"
      data={({ shipping_cost }) => ({
        id: row.id,
        shipping_cost: shipping_cost || 0,
        lines: row.lines.map((line) => ({ id: line.id, ...lines[line.id] })),
      })}
      fields={[['shipping_cost', 'İade kargo bedeli (TL)', 'money', { placeholder: '0' }]]}
      submit="Kabul et"
      done="İade kabul edildi"
      onClose={onClose}
      onDone={onDone}
    >
      <div className="line-picker">
        {row.lines.map((line) => (
          <div key={line.id}>
            <Item
              image={line.image}
              title={line.name}
              note={`${line.color}, ${line.size}, ${line.qty} adet`}
            />
            {[
              ['restocked', 'Satışa dönen'],
              ['damaged', 'Hasarlı'],
            ].map(([key, label]) => (
              <label key={key}>
                {label}
                <select
                  value={lines[line.id][key]}
                  onChange={(event) => set(line, key, Number(event.target.value))}
                >
                  {Array.from({ length: line.qty + 1 }, (_, n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        ))}
      </div>
    </FormDialog>
  );
}

function Causes() {
  const [days, setDays] = useState('180');
  const state = useLoad('returns.insights', { days });
  const table = (title, rows) => (
    <Panel title={title}>
      <Table
        empty="Bu dönemde iade yok"
        rowKey={(row) => row.label}
        rows={rows.map((row) => ({ ...row, rate: (row.returned / row.sold) * 100 }))}
        columns={[
          { key: 'label', label: title, sort: true },
          { key: 'sold', label: 'Satılan', num: true, sort: true, cell: (r) => num(r.sold) },
          { key: 'returned', label: 'İade', num: true, sort: true, cell: (r) => num(r.returned) },
          {
            key: 'rate',
            label: 'Oran',
            num: true,
            sort: true,
            cell: (r) => pct(Math.round(r.rate * 10) / 10),
          },
          { key: 'amount', label: 'Tutar', num: true, sort: true, cell: (r) => tl0(r.amount) },
        ]}
      />
    </Panel>
  );
  return (
    <>
      <div className="toolbar">
        <Pick
          label="Dönem"
          all={null}
          value={days}
          onChange={setDays}
          options={[
            ['30', 'Son 30 gün'],
            ['90', 'Son 90 gün'],
            ['180', 'Son 180 gün'],
            ['365', 'Son 12 ay'],
          ]}
        />
      </div>
      <Load state={state}>
        {(data) => (
          <div className="grid-2">
            <Panel title="İadelerin toplam maliyeti" note={`${num(data.cost.n)} iade`}>
              <Facts
                rows={[
                  ['Müşteriye geri ödenen', tl(data.cost.refund)],
                  ['İade kargosu', tl(data.cost.shipping)],
                  ['Geri dönen siparişlerin ilk kargosu', tl(data.cost.outbound)],
                  ['Satılamaz hale gelen ürün', tl(data.cost.damaged)],
                  [
                    'Mağazanın kaybı',
                    <b key="x">
                      {tl(data.cost.shipping + data.cost.outbound + data.cost.damaged)}
                    </b>,
                  ],
                ]}
              />
            </Panel>
            <Panel title="Nedenler">
              {data.reasons.length ? (
                <Bars
                  label="İade nedenleri"
                  rows={data.reasons.map((row) => ({ name: row.label, value: row.n }))}
                />
              ) : (
                <Empty title="Bu dönemde iade yok" />
              )}
            </Panel>
            {table('Ürün', data.products)}
            {table('Beden', data.sizes)}
            {table('Renk', data.colors)}
            {table('Tedarikçi', data.suppliers)}
          </div>
        )}
      </Load>
    </>
  );
}

export default function Returns() {
  const { can } = useApp();
  const [query, set] = useQuery({ status: 'open' });
  const causes = query.tab === 'causes';
  const state = useLoad(
    'returns.list',
    { ...query, status: query.status === 'all' ? '' : query.status },
    { skip: causes },
  );
  const carriers = useLoad('shipping.carriers', {}, { skip: !can('shipping.view') });
  const [dialog, setDialog] = useState(null);
  const [act, busy] = useAct();
  const { reload } = state;
  const edit = can('returns.edit');
  const close = () => setDialog(null);
  const counts = state.data?.counts || {};
  const open = ['requested', 'in_transit', 'inspection', 'approved', 'refund_pending'];
  const buttons = (row) =>
    edit && (
      <span className="row-actions">
        {row.status === 'requested' && (
          <Button small onClick={() => setDialog(['transit', row])}>
            Kargo bilgisi
          </Button>
        )}
        {['requested', 'in_transit'].includes(row.status) && (
          <Button
            small
            disabled={busy}
            onClick={async () =>
              (await act('returns.receive', { id: row.id }, 'Ürün teslim alındı')) && reload()
            }
          >
            Teslim aldım
          </Button>
        )}
        {['inspection', 'approved'].includes(row.status) && (
          <Button small tone="primary" onClick={() => setDialog(['approve', row])}>
            Kabul et
          </Button>
        )}
        {['requested', 'in_transit', 'inspection'].includes(row.status) && (
          <Button small onClick={() => setDialog(['reject', row])}>
            Reddet
          </Button>
        )}
        {row.status === 'refund_pending' && row.payment && can('finance.edit') && (
          <Button small tone="primary" onClick={() => setDialog(['refund', row])}>
            İade edildi
          </Button>
        )}
      </span>
    );
  return (
    <>
      <Head title="İade ve değişim">
        <Export
          list="returns"
          filters={{ ...query, status: query.status === 'all' ? '' : query.status }}
        />
      </Head>
      <Tabs
        value={causes ? 'causes' : query.status}
        onChange={(key) =>
          set(key === 'causes' ? { tab: 'causes', status: '' } : { tab: '', status: key })
        }
        options={[
          ['open', 'Bekleyen', open.reduce((n, key) => n + (counts[key] || 0), 0)],
          ['completed', 'Tamamlanan', counts.completed || 0],
          ['rejected', 'Reddedilen', counts.rejected || 0],
          ['all', 'Tümü'],
          ['causes', 'Neden iade geliyor?'],
        ]}
      />
      {causes ? (
        <Causes />
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Sipariş no veya müşteri"
            />
            <Pick
              label="Tür"
              value={query.kind}
              onChange={(kind) => set({ kind })}
              options={[
                ['return', 'İade'],
                ['exchange', 'Değişim'],
              ]}
            />
            <Pick
              label="Neden"
              value={query.reason}
              onChange={(reason) => set({ reason })}
              options={returnReasons.map((row) => row.label)}
            />
          </div>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="returns"
                  empty="Bu filtreye uyan talep yok"
                  rows={data.rows}
                  columns={[
                    {
                      key: 'id',
                      label: 'Talep',
                      cell: (row) => (
                        <Item
                          title={row.order_id}
                          to={href(`orders/${row.order_id}`)}
                          note={date(row.requested_at)}
                        />
                      ),
                    },
                    {
                      key: 'customer',
                      label: 'Müşteri',
                      cell: (row) => <Item title={row.customer} note={row.city} />,
                    },
                    {
                      key: 'lines',
                      label: 'Ürün',
                      cell: (row) => (
                        <span className="goods">
                          {row.lines.map((line) => (
                            <span key={line.id}>
                              {line.qty} × {line.name}, {line.color}, {line.size}
                            </span>
                          ))}
                          {row.kind === 'exchange' && <small>Yerine: {row.exchange_to}</small>}
                        </span>
                      ),
                    },
                    {
                      key: 'reason',
                      label: 'Neden',
                      cell: (row) => <Item title={row.reason} note={row.description} />,
                    },
                    {
                      key: 'refund',
                      label: 'Tutar',
                      num: true,
                      cell: (row) =>
                        row.kind === 'exchange' ? 'Değişim' : row.refund ? tl(row.refund) : '–',
                    },
                    {
                      key: 'status',
                      label: 'Durum',
                      cell: (row) => (
                        <span className="badges">
                          <Status of="return" value={row.status} />
                          {row.tracking && <Badge>{row.tracking}</Badge>}
                        </span>
                      ),
                    },
                    edit && { key: 'actions', label: 'İşlem', cell: buttons },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
      {dialog?.[0] === 'approve' && <Inspect row={dialog[1]} onClose={close} onDone={reload} />}
      {dialog?.[0] === 'transit' && (
        <FormDialog
          title={`${dialog[1].id} kargo bilgisi`}
          action="returns.transit"
          data={(values) => ({ ...values, id: dialog[1].id })}
          fields={[
            [
              'carrier',
              'Kargo firması',
              'select',
              {
                required: true,
                options: (carriers.data?.rows || []).map((row) => [row.id, row.name]),
              },
            ],
            ['tracking', 'Takip numarası', 'text', { required: true }],
          ]}
          done={names.return.in_transit}
          onClose={close}
          onDone={reload}
        />
      )}
      {dialog?.[0] === 'reject' && (
        <FormDialog
          title={`${dialog[1].id} reddet`}
          note="Yazdığın neden müşteriye gösterilir."
          tone="danger"
          submit="Reddet"
          action="returns.reject"
          data={(values) => ({ ...values, id: dialog[1].id })}
          fields={[['reason', 'Ret nedeni', 'textarea', { required: true }]]}
          done="Talep reddedildi"
          onClose={close}
          onDone={reload}
        />
      )}
      {dialog?.[0] === 'refund' && (
        <FormDialog
          title={`${tl(dialog[1].refund)} iade edildi olarak işaretle`}
          note="Bu işlem para göndermez. İadeyi ödeme kuruluşunda yaptıktan sonra işlem numarasını yaz."
          action="orders.refundDone"
          data={(values) => ({ ...values, payment: dialog[1].payment.id ?? dialog[1].payment })}
          fields={[['reference', 'İade işlem numarası', 'text', { required: true }]]}
          submit="İade edildi"
          done="Ücret iadesi kaydedildi"
          onClose={close}
          onDone={reload}
        />
      )}
    </>
  );
}
