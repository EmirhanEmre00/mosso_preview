import { useEffect, useMemo, useState } from 'react';
import { Plus, Printer, ScanBarcode } from 'lucide-react';
import {
  date,
  dateTime,
  go,
  href,
  names,
  num,
  tl,
  tl0,
  useAct,
  useApp,
  useLoad,
  useQuery,
} from '../api';
import {
  Badge,
  Bulk,
  Button,
  Dialog,
  Empty,
  Export,
  Facts,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Photo,
  Pick,
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';

const sizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
export const bySize = (a, b) => {
  const x = sizes.indexOf(a),
    y = sizes.indexOf(b);
  return x >= 0 && y >= 0
    ? x - y
    : x >= 0
      ? -1
      : y >= 0
        ? 1
        : a.localeCompare(b, 'tr', { numeric: true });
};
const clean = (text) => String(text || '').toLocaleLowerCase('tr');
const kinds = {
  manual_in: 'Giriş',
  manual_out: 'Çıkış',
  damaged: 'Hasarlı ayır',
  lost: 'Kayıp düş',
  count: 'Sayılan adedi yaz',
  transfer: 'Başka depoya aktar',
};

/* Adds products by typing, or by scanning a barcode into the same box. */
export function VariantPicker({ rows, taken, onAdd, label = 'Ürün ekle' }) {
  const [query, setQuery] = useState('');
  const words = clean(query).split(/\s+/).filter(Boolean);
  const found = words.length
    ? rows
        .filter((row) => {
          if (taken.has(row.id)) return false;
          const all = clean(`${row.name} ${row.color} ${row.size} ${row.sku} ${row.barcode}`);
          return words.every((word) => all.includes(word));
        })
        .slice(0, 8)
    : [];
  const add = (row) => {
    onAdd(row);
    setQuery('');
  };
  return (
    <div className="variant-picker">
      <label className="search-box">
        <ScanBarcode size={15} aria-hidden="true" />
        <input
          type="search"
          aria-label={label}
          placeholder="Ad, SKU yaz veya barkod okut"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const exact = rows.find(
              (row) => row.barcode === query.trim() || row.sku === query.trim(),
            );
            if (exact || found[0]) add(exact || found[0]);
          }}
        />
      </label>
      {found.length > 0 && (
        <ul>
          {found.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => add(row)}>
                <b>{row.name}</b>
                <small>
                  {row.color}, {row.size}, {row.sku}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AdjustDialog({ rows, start, warehouses, onClose, onDone }) {
  const [items, setItems] = useState(() => start.map((row) => ({ row, qty: '' })));
  const taken = new Set(items.map((item) => item.row.id));
  const shops = warehouses.filter((w) => w.active);
  return (
    <FormDialog
      wide
      title="Stok hareketi"
      note="Her hareket kim, ne zaman ve neden bilgisiyle geçmişe yazılır."
      action="stock.adjust"
      initial={{ kind: 'manual_in', warehouse: shops[0]?.id }}
      data={(values) => ({
        ...values,
        items: items.map((item) => ({ variant: item.row.id, qty: item.qty })),
      })}
      fields={[
        ['kind', 'İşlem', 'select', { empty: false, half: true, options: Object.entries(kinds) }],
        [
          'warehouse',
          'Depo',
          'select',
          { empty: false, half: true, options: shops.map((w) => [w.id, w.name]) },
        ],
        [
          'target',
          'Hedef depo',
          'select',
          {
            required: true,
            show: (values) => values.kind === 'transfer',
            options: (values) =>
              shops.filter((w) => w.id !== values.warehouse).map((w) => [w.id, w.name]),
          },
        ],
        ['note', 'Neden', 'text', { required: true, placeholder: 'Örneğin raf düzenlemesi' }],
        ['ref', 'Belge no', 'text'],
      ]}
      submit="Hareketi kaydet"
      done="Stok güncellendi"
      onClose={onClose}
      onDone={onDone}
    >
      <VariantPicker
        rows={rows}
        taken={taken}
        onAdd={(row) => setItems([...items, { row, qty: '1' }])}
      />
      <div className="line-picker">
        {items.map((item) => (
          <div key={item.row.id}>
            <Item
              image={item.row.image}
              title={item.row.name}
              note={`${item.row.color}, ${item.row.size}, depoda ${item.row.on_hand}`}
            />
            <label>
              Adet
              <input
                className="tiny"
                inputMode="numeric"
                required
                aria-label={`${item.row.sku} adet`}
                value={item.qty}
                onChange={(event) =>
                  setItems(items.map((x) => (x === item ? { ...x, qty: event.target.value } : x)))
                }
              />
            </label>
            <Button small onClick={() => setItems(items.filter((x) => x !== item))}>
              Çıkar
            </Button>
          </div>
        ))}
      </div>
    </FormDialog>
  );
}
function CardDialog({ rows, warehouses, onClose, onDone }) {
  const one = rows.length === 1 ? rows[0] : null;
  return (
    <FormDialog
      title={one ? one.name : `${rows.length} varyantın kartı`}
      note={one ? `${one.color}, ${one.size}, ${one.sku}` : 'Boş bıraktığın alanlar değişmez.'}
      action="stock.card"
      initial={{
        warehouse: warehouses[0]?.id,
        ...(one && {
          min_stock: String(one.min_stock),
          cost: String(one.cost / 100).replace('.', ','),
          desi: String(one.desi).replace('.', ','),
          barcode: one.barcode || '',
          bin: one.bin || '',
        }),
      }}
      data={(values) => ({ ...values, variants: rows.map((row) => row.id) })}
      fields={[
        ['min_stock', 'Kritik sınır (adet)', 'number', { half: true }],
        ['cost', 'Birim maliyet (TL, KDV hariç)', 'money', { half: true }],
        ['desi', 'Desi', 'money', { half: true }],
        one && ['barcode', 'Barkod', 'text', { half: true }],
        [
          'warehouse',
          'Raf bilgisi hangi depo için',
          'select',
          { empty: false, half: true, options: warehouses.map((w) => [w.id, w.name]) },
        ],
        ['bin', 'Raf', 'text', { half: true, placeholder: 'A-01-2' }],
      ]}
      done="Stok kartı kaydedildi"
      onClose={onClose}
      onDone={onDone}
    />
  );
}

/* Colour by size, the way a size run lies on the shelf. */
export function SizeRun({ rows, onPick }) {
  const columns = [...new Set(rows.map((row) => row.size))].sort(bySize);
  const colors = [...new Map(rows.map((row) => [row.color, row.color_hex])).entries()];
  const at = new Map(rows.map((row) => [`${row.color}|${row.size}`, row]));
  return (
    <div className="table-wrap size-run">
      <table>
        <thead>
          <tr>
            <th>Renk</th>
            {columns.map((size) => (
              <th key={size}>{size}</th>
            ))}
            <th>Toplam</th>
          </tr>
        </thead>
        <tbody>
          {colors.map(([color, hex]) => (
            <tr key={color}>
              <th scope="row">
                <i style={{ background: hex || '#ddd' }} /> {color}
              </th>
              {columns.map((size) => {
                const row = at.get(`${color}|${size}`);
                if (!row) return <td key={size} className="none" />;
                const text = `${color}, ${size}: ${num(row.available)} satılabilir, ${names.stock[row.level] || ''}`;
                return (
                  <td key={size} className={row.level}>
                    {onPick ? (
                      <button
                        type="button"
                        title={text}
                        aria-label={text}
                        onClick={() => onPick(row)}
                      >
                        {num(row.available)}
                      </button>
                    ) : (
                      num(row.available)
                    )}
                  </td>
                );
              })}
              <td className="sum">
                {num(rows.filter((r) => r.color === color).reduce((n, r) => n + r.available, 0))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const levelOrder = ['out', 'critical', 'low', 'ok', 'idle'];
function Grid({ state, query, set }) {
  const { can, print } = useApp();
  const { rows, warehouses } = state.data;
  const [picked, setPicked] = useState(new Set());
  const [dialog, setDialog] = useState(null);
  const edit = can('stock.edit');
  const shown = useMemo(() => {
    const words = clean(query.search).split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
      if (query.level === 'reorder' ? !row.suggest : query.level && row.level !== query.level)
        return false;
      if (query.category && row.category !== query.category) return false;
      if (query.color && row.color !== query.color) return false;
      if (query.size_name && row.size !== query.size_name) return false;
      if (query.supplier && row.supplier !== query.supplier) return false;
      if (!words.length) return true;
      const all = clean(
        `${row.name} ${row.color} ${row.size} ${row.sku} ${row.barcode} ${row.bin}`,
      );
      return words.every((word) => all.includes(word));
    });
  }, [rows, query]);
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  useEffect(() => {
    if (query.new && edit) {
      setDialog(['adjust', []]);
      set({ new: '' });
    }
  }, [query.new, edit, set]);
  const unique = (key) =>
    [...new Set(rows.map((row) => row[key]).filter(Boolean))].sort(
      key === 'size' ? bySize : (a, b) => a.localeCompare(b, 'tr'),
    );
  const sum = (key, list = shown) => list.reduce((n, row) => n + (row[key] || 0), 0);
  const selected = rows.filter((row) => picked.has(row.id));
  const groups = useMemo(() => {
    const out = new Map();
    for (const row of shown) out.set(row.product_id, [...(out.get(row.product_id) || []), row]);
    return [...out.values()];
  }, [shown]);
  const matrix = query.tab === 'matrix';
  return (
    <>
      <div className="levels" role="group" aria-label="Stok durumuna göre süz">
        {levelOrder.map((level) => {
          const n = rows.filter((row) => row.level === level).length;
          return (
            <button
              type="button"
              key={level}
              className={level}
              aria-pressed={query.level === level}
              onClick={() => set({ level: query.level === level ? '' : level })}
            >
              <b>{num(n)}</b>
              {names.stock[level]}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={query.level === 'reorder'}
          onClick={() => set({ level: query.level === 'reorder' ? '' : 'reorder' })}
        >
          <b>{num(rows.filter((row) => row.suggest > 0).length)}</b>
          Sipariş önerilen
        </button>
      </div>
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="Ürün, SKU, barkod, raf"
        />
        <Pick
          label="Depo"
          value={query.warehouse}
          onChange={(warehouse) => set({ warehouse })}
          options={warehouses.map((w) => [w.id, w.name])}
        />
        <Pick
          label="Kategori"
          value={query.category}
          onChange={(category) => set({ category })}
          options={unique('category')}
        />
        <Pick
          label="Renk"
          value={query.color}
          onChange={(color) => set({ color })}
          options={unique('color')}
        />
        <Pick
          label="Beden"
          value={query.size_name}
          onChange={(size_name) => set({ size_name })}
          options={unique('size')}
        />
        <Pick
          label="Tedarikçi"
          value={query.supplier}
          onChange={(supplier) => set({ supplier })}
          options={unique('supplier')}
        />
      </div>
      <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
        {edit && (
          <Button small tone="primary" onClick={() => setDialog(['adjust', selected])}>
            Stok hareketi
          </Button>
        )}
        {edit && (
          <Button small onClick={() => setDialog(['card', selected])}>
            Sınır, maliyet, raf
          </Button>
        )}
        {can('purchasing.edit') && (
          <Button
            small
            onClick={() => go('purchasing/yeni', { variants: [...picked].slice(0, 120).join(',') })}
          >
            Satın alma siparişi
          </Button>
        )}
        <Button small icon={Printer} onClick={() => print({ tags: selected })}>
          Barkod etiketi
        </Button>
      </Bulk>
      {matrix ? (
        groups.length ? (
          <div className="runs">
            {groups.slice(0, 60).map((list) => (
              <section key={list[0].product_id}>
                <header>
                  <Photo src={list[0].image} size={38} />
                  <div>
                    <h3>
                      {can('products.view') ? (
                        <a href={href(`products/${list[0].product_id}`)}>{list[0].name}</a>
                      ) : (
                        list[0].name
                      )}
                    </h3>
                    <p>
                      {list[0].category}, {num(sum('available', list))} satılabilir, son 30 günde{' '}
                      {num(sum('sold30', list))} satış
                    </p>
                  </div>
                </header>
                <SizeRun rows={list} onPick={(row) => setDialog(['detail', row])} />
              </section>
            ))}
          </div>
        ) : (
          <Empty title="Bu filtreye uyan ürün yok" />
        )
      ) : (
        <Table
          name="stock"
          rows={shown}
          limit={100}
          empty="Bu filtreye uyan ürün yok"
          select={picked}
          onSelect={setPicked}
          onRow={(row) => setDialog(['detail', row])}
          foot={{
            name: `${num(shown.length)} varyant`,
            on_hand: num(sum('on_hand')),
            reserved: num(sum('reserved')),
            available: num(sum('available')),
            damaged: num(sum('damaged')),
            incoming: num(sum('incoming')),
            sold30: num(sum('sold30')),
            suggest: num(sum('suggest')),
            value: tl0(sum('value')),
          }}
          columns={[
            {
              key: 'name',
              label: 'Ürün',
              sort: true,
              cell: (row) => <Item image={row.image} title={row.name} note={row.sku} />,
            },
            {
              key: 'color',
              label: 'Renk',
              sort: true,
              cell: (row) => (
                <span className="swatch">
                  <i style={{ background: row.color_hex || '#ddd' }} />
                  {row.color}
                </span>
              ),
            },
            { key: 'size', label: 'Beden', sort: true, cell: (row) => <b>{row.size}</b> },
            {
              key: 'level',
              label: 'Durum',
              sort: true,
              cell: (row) => <Status of="stock" value={row.level} />,
            },
            {
              key: 'available',
              label: 'Satılabilir',
              num: true,
              sort: true,
              cell: (row) => <b>{num(row.available)}</b>,
            },
            { key: 'on_hand', label: 'Depoda', num: true, sort: true },
            { key: 'reserved', label: 'Ayrılan', num: true, sort: true },
            { key: 'incoming', label: 'Yolda', num: true, sort: true },
            { key: 'damaged', label: 'Hasarlı', num: true, sort: true, hide: true },
            { key: 'sold30', label: '30 gün satış', num: true, sort: true },
            {
              key: 'days_left',
              label: 'Biteceği gün',
              num: true,
              sort: true,
              cell: (row) =>
                row.days_left == null ? (
                  '–'
                ) : (
                  <>
                    {num(row.days_left)} gün
                    <small>{date(row.runs_out)}</small>
                  </>
                ),
            },
            {
              key: 'suggest',
              label: 'Öneri',
              num: true,
              sort: true,
              cell: (row) => (row.suggest ? <b>{num(row.suggest)}</b> : '–'),
            },
            { key: 'bin', label: 'Raf', sort: true, cell: (row) => row.bin || '–' },
            {
              key: 'cost',
              label: 'Maliyet',
              num: true,
              sort: true,
              hide: true,
              cell: (row) => tl(row.cost),
            },
            {
              key: 'value',
              label: 'Stok değeri',
              num: true,
              sort: true,
              cell: (row) => tl0(row.value),
            },
            { key: 'category', label: 'Kategori', sort: true, hide: true },
            { key: 'supplier', label: 'Tedarikçi', sort: true, hide: true },
            { key: 'barcode', label: 'Barkod', hide: true },
            { key: 'min_stock', label: 'Kritik sınır', num: true, sort: true, hide: true },
          ]}
        />
      )}
      {dialog?.[0] === 'detail' && (
        <Detail
          row={dialog[1]}
          edit={edit}
          onClose={() => setDialog(null)}
          onMove={() => setDialog(['adjust', [dialog[1]]])}
          onCard={() => setDialog(['card', [dialog[1]]])}
        />
      )}
      {dialog?.[0] === 'adjust' && (
        <AdjustDialog
          rows={rows}
          start={dialog[1]}
          warehouses={warehouses}
          onClose={() => setDialog(null)}
          onDone={() => {
            setPicked(new Set());
            state.reload();
          }}
        />
      )}
      {dialog?.[0] === 'card' && (
        <CardDialog
          rows={dialog[1]}
          warehouses={warehouses}
          onClose={() => setDialog(null)}
          onDone={() => {
            setPicked(new Set());
            state.reload();
          }}
        />
      )}
    </>
  );
}

const moveColumns = (kindNames, full) => [
  { key: 'at', label: 'Tarih', cell: (row) => dateTime(row.at) },
  full && {
    key: 'name',
    label: 'Ürün',
    cell: (row) => <Item title={row.name} note={`${row.color}, ${row.size}, ${row.sku}`} />,
  },
  { key: 'kind', label: 'Hareket', cell: (row) => kindNames[row.kind] },
  {
    key: 'delta',
    label: 'Değişim',
    num: true,
    cell: (row) => {
      const [value, what] = row.on_hand_delta
        ? [row.on_hand_delta, 'depo']
        : row.reserved_delta
          ? [row.reserved_delta, 'ayrılan']
          : [row.damaged_delta, 'hasarlı'];
      return (
        <>
          <b>
            {value > 0 ? '+' : value < 0 ? '−' : ''}
            {num(Math.abs(value))}
          </b>
          <small>{what}</small>
        </>
      );
    },
  },
  { key: 'on_hand_after', label: 'Depoda kalan', num: true },
  full && { key: 'warehouse', label: 'Depo' },
  {
    key: 'ref',
    label: 'Kaynak',
    cell: (row) => (
      <Item
        title={row.ref || '–'}
        to={
          row.ref?.startsWith('MS-')
            ? href(`orders/${row.ref}`)
            : row.ref?.startsWith('SA-')
              ? href(`purchasing/${row.ref}`)
              : undefined
        }
        note={[row.note, row.staff].filter(Boolean).join(', ')}
      />
    ),
  },
];
function Detail({ row, edit, onClose, onMove, onCard }) {
  const moves = useLoad('stock.moves', { variant: row.id, size: 15 });
  return (
    <Dialog wide title={row.name} note={`${row.color}, ${row.size}, ${row.sku}`} onClose={onClose}>
      <div className="detail-top">
        <Photo src={row.image} size={96} />
        <Facts
          rows={[
            ['Satılabilir', <b key="a">{num(row.available)}</b>],
            ['Depoda / ayrılan', `${num(row.on_hand)} / ${num(row.reserved)}`],
            ['Yolda', row.incoming ? `${num(row.incoming)} adet, ${date(row.due)}` : 'Yok'],
            [
              'Satış (7 / 30 / 90 gün)',
              `${num(row.sold7)} / ${num(row.sold30)} / ${num(row.sold90)}`,
            ],
            [
              'Tahmini bitiş',
              row.days_left == null
                ? 'Satış yok, tahmin edilemiyor'
                : `${date(row.runs_out)} (${num(row.days_left)} gün)`,
            ],
            ['Önerilen sipariş', row.suggest ? `${num(row.suggest)} adet` : 'Gerek yok'],
            ['Tedarik süresi', `${num(row.lead_days)} gün, ${row.supplier || 'tedarikçi yok'}`],
            ['Raf / barkod', `${row.bin || '–'} / ${row.barcode || '–'}`],
          ]}
        />
      </div>
      <Load state={moves}>
        {(data) => (
          <Table empty="Hareket yok" rows={data.rows} columns={moveColumns(data.kinds, false)} />
        )}
      </Load>
      <footer>
        <Button onClick={() => go('stock', { tab: 'moves', search: row.sku })}>
          Bütün hareketler
        </Button>
        {edit && <Button onClick={onCard}>Kartı düzenle</Button>}
        {edit && (
          <Button tone="primary" onClick={onMove}>
            Stok hareketi
          </Button>
        )}
      </footer>
    </Dialog>
  );
}

function Moves({ query, set }) {
  const state = useLoad('stock.moves', query);
  return (
    <>
      <div className="toolbar">
        <SearchBox
          value={query.search}
          onChange={(search) => set({ search })}
          placeholder="Ürün, SKU, sipariş no, not"
        />
        <Pick
          label="Hareket"
          value={query.kind}
          onChange={(kind) => set({ kind })}
          options={Object.entries(state.data?.kinds || {})}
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
              name="moves"
              empty="Bu filtreye uyan hareket yok"
              rows={data.rows}
              columns={moveColumns(data.kinds, true)}
            />
            <Pager total={data.total} query={query} set={set} />
          </>
        )}
      </Load>
    </>
  );
}

function CountSheet({ id, onClose }) {
  const state = useLoad('stock.count', { id });
  const [values, setValues] = useState({});
  const [act, busy] = useAct();
  const { can } = useApp();
  return (
    <Load state={state}>
      {({ head, rows }) => {
        const open = head.status === 'open' && can('stock.edit');
        const now = (row) => values[row.variant_id] ?? row.counted ?? '';
        const lines = Object.entries(values).map(([variant, counted]) => ({ variant, counted }));
        const done = rows.filter((row) => now(row) !== '').length;
        const different = rows.filter(
          (row) => now(row) !== '' && Number(now(row)) !== row.expected,
        ).length;
        const send = async (extra, text) => {
          if (!(await act('stock.saveCount', { id, lines, ...extra }, text))) return;
          setValues({});
          if (extra.apply || extra.cancel) onClose();
          else state.reload();
        };
        return (
          <>
            <Head
              title={head.title}
              note={`${num(done)} / ${num(rows.length)} varyant sayıldı, ${num(different)} fark var`}
            >
              <Button onClick={onClose}>Sayımlara dön</Button>
              {open && (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => send({ cancel: true }, 'Sayım iptal edildi')}
                  >
                    Sayımı iptal et
                  </Button>
                  <Button
                    disabled={busy || !lines.length}
                    onClick={() => send({}, 'Sayım kaydedildi')}
                  >
                    Ara kaydet
                  </Button>
                  <Button
                    tone="primary"
                    disabled={busy || !done}
                    onClick={() =>
                      send({ apply: true }, (out) => `Sayım bitti, ${out.changed} stok düzeltildi`)
                    }
                  >
                    Bitir ve stoğa yaz
                  </Button>
                </>
              )}
            </Head>
            <Table
              rows={rows}
              limit={200}
              rowKey={(row) => row.variant_id}
              columns={[
                { key: 'bin', label: 'Raf', sort: true, cell: (row) => row.bin || '–' },
                {
                  key: 'name',
                  label: 'Ürün',
                  sort: true,
                  cell: (row) => (
                    <Item title={row.name} note={`${row.color}, ${row.size}, ${row.sku}`} />
                  ),
                },
                { key: 'expected', label: 'Kayıtta', num: true },
                {
                  key: 'counted',
                  label: 'Sayılan',
                  num: true,
                  cell: (row) =>
                    open ? (
                      <input
                        className="tiny"
                        inputMode="numeric"
                        aria-label={`${row.sku} sayılan`}
                        value={now(row)}
                        onChange={(event) =>
                          setValues({ ...values, [row.variant_id]: event.target.value })
                        }
                      />
                    ) : (
                      num(row.counted)
                    ),
                },
                {
                  key: 'diff',
                  label: 'Fark',
                  num: true,
                  cell: (row) => {
                    if (now(row) === '') return '–';
                    const diff = Number(now(row)) - row.expected;
                    return diff ? <Badge tone="bad">{diff > 0 ? `+${diff}` : diff}</Badge> : '0';
                  },
                },
              ]}
            />
          </>
        );
      }}
    </Load>
  );
}
function Counts({ warehouses, categories, query, set }) {
  const { can } = useApp();
  const state = useLoad('stock.counts');
  const [starting, setStarting] = useState(false);
  if (query.count)
    return (
      <CountSheet
        id={query.count}
        onClose={() => {
          set({ count: '' });
          state.reload();
        }}
      />
    );
  return (
    <>
      <div className="toolbar">
        <p className="lead">
          Sayım sürerken satış durmaz. Bitirdiğinde yalnızca bulunan fark stoğa yazılır.
        </p>
        <div className="push" />
        {can('stock.edit') && (
          <Button tone="primary" icon={Plus} onClick={() => setStarting(true)}>
            Sayım başlat
          </Button>
        )}
      </div>
      <Load state={state}>
        {(data) => (
          <Table
            rows={data.rows}
            empty="Henüz sayım yapılmadı"
            hint="Bir kategoriyle başla, bütün depoyu tek seferde saymak zorunda değilsin."
            onRow={(row) => set({ count: String(row.id) })}
            columns={[
              { key: 'title', label: 'Sayım', cell: (row) => <b>{row.title}</b> },
              { key: 'warehouse', label: 'Depo' },
              { key: 'created_at', label: 'Başlangıç', cell: (r) => dateTime(r.created_at) },
              { key: 'staff', label: 'Başlatan' },
              {
                key: 'counted',
                label: 'Sayılan',
                num: true,
                cell: (row) => `${num(row.counted)} / ${num(row.lines)}`,
              },
              {
                key: 'difference',
                label: 'Toplam fark',
                num: true,
                cell: (r) => num(r.difference),
              },
              {
                key: 'status',
                label: 'Durum',
                cell: (row) => (
                  <Badge tone={{ open: 'info', applied: 'good' }[row.status]}>
                    {{ open: 'Sürüyor', applied: 'Stoğa yazıldı', cancelled: 'İptal' }[row.status]}
                  </Badge>
                ),
              },
            ]}
          />
        )}
      </Load>
      {starting && (
        <FormDialog
          title="Sayım başlat"
          action="stock.startCount"
          initial={{ warehouse: warehouses[0]?.id, title: `Sayım ${date(new Date())}` }}
          fields={[
            ['title', 'Sayım adı', 'text', { required: true }],
            [
              'warehouse',
              'Depo',
              'select',
              { empty: false, options: warehouses.map((w) => [w.id, w.name]) },
            ],
            [
              'category',
              'Kategori',
              'select',
              { empty: 'Bütün ürünler', options: categories.map((name) => [name, name]) },
            ],
          ]}
          submit="Başlat"
          done="Sayım başladı"
          onClose={() => setStarting(false)}
          onDone={(out) => set({ count: String(out.id) })}
        />
      )}
    </>
  );
}
function Warehouses({ state }) {
  const { can } = useApp();
  const [editing, setEditing] = useState(null);
  const edit = can('stock.edit');
  return (
    <>
      <Table
        rows={state.data.warehouses}
        onRow={edit ? setEditing : undefined}
        columns={[
          { key: 'name', label: 'Depo', cell: (row) => <b>{row.name}</b> },
          {
            key: 'sellable',
            label: 'Satış',
            cell: (row) => (row.sellable ? 'Buradaki stok satılır' : 'Satışa kapalı'),
          },
          {
            key: 'active',
            label: 'Durum',
            cell: (row) => (
              <Badge tone={row.active ? 'good' : 'mute'}>{row.active ? 'Açık' : 'Kapalı'}</Badge>
            ),
          },
        ]}
      />
      {edit && (
        <Button icon={Plus} onClick={() => setEditing({ sellable: true, active: true })}>
          Depo ekle
        </Button>
      )}
      {editing && (
        <FormDialog
          title={editing.id ? editing.name : 'Yeni depo'}
          action="stock.saveWarehouse"
          initial={editing}
          fields={[
            ['name', 'Depo adı', 'text', { required: true }],
            ['sellable', 'Buradaki stok mağazada satılsın', 'check'],
            ['active', 'Depo açık', 'check'],
          ]}
          done="Depo kaydedildi"
          onClose={() => setEditing(null)}
          onDone={state.reload}
        />
      )}
    </>
  );
}

export default function Stock() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const tab = query.tab || '';
  const state = useLoad(
    'stock.table',
    { warehouse: ['', 'matrix'].includes(tab) ? query.warehouse || '' : '' },
    { every: 30_000 },
  );
  const rows = state.data?.rows || [];
  return (
    <>
      <Head
        title="Stok ve depo"
        note={
          state.data &&
          `${num(rows.reduce((n, r) => n + r.on_hand, 0))} parça, maliyet değeri ${tl0(rows.reduce((n, r) => n + r.value, 0))}`
        }
      >
        {can('stock.edit') && (
          <Button icon={Plus} tone="primary" onClick={() => set({ tab: '', new: '1' })}>
            Stok hareketi
          </Button>
        )}
        <Export list={tab === 'moves' ? 'moves' : 'stock'} filters={query} />
      </Head>
      <Tabs
        value={tab}
        onChange={(key) => go('stock', { tab: key })}
        options={[
          ['', 'Tablo'],
          ['matrix', 'Renk ve beden'],
          ['moves', 'Hareketler'],
          ['counts', 'Sayım'],
          ['warehouses', 'Depolar'],
        ]}
      />
      {tab === 'moves' ? (
        <Moves query={query} set={set} />
      ) : (
        <Load state={state}>
          {(data) =>
            tab === 'counts' ? (
              <Counts
                query={query}
                set={set}
                warehouses={data.warehouses.filter((w) => w.active)}
                categories={[...new Set(data.rows.map((row) => row.category))].sort((a, b) =>
                  a.localeCompare(b, 'tr'),
                )}
              />
            ) : tab === 'warehouses' ? (
              <Warehouses state={state} />
            ) : (
              <Grid state={state} query={query} set={set} />
            )
          }
        </Load>
      )}
    </>
  );
}
