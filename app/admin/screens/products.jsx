import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ImagePlus, Plus, Upload } from 'lucide-react';
import {
  call,
  date,
  dayMonth,
  go,
  href,
  names,
  num,
  pct,
  readFile,
  tl,
  tl0,
  tlShort,
  toInput,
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
  Export,
  Facts,
  Fields,
  FormDialog,
  Head,
  Item,
  Load,
  Pager,
  Panel,
  Photo,
  Pick,
  SearchBox,
  Status,
  Table,
  Tabs,
} from '../ui';
import { Trend, series } from '../charts';
import { SizeRun } from './stock';

const bulkKinds = {
  price: 'Fiyatı yüzde değiştir',
  sale: 'İndirime al',
  sale_end: 'İndirimi bitir',
  status: 'Satış durumu',
  category: 'Kategori',
  collection: 'Koleksiyona ekle',
  tag: 'Ürün etiketi',
};
function BulkDialog({ ids, options, onClose, onDone }) {
  return (
    <FormDialog
      title={`${ids.length} ürünü düzenle`}
      action="products.bulk"
      initial={{ kind: 'price' }}
      data={(v) => ({
        ids,
        kind: v.kind,
        value:
          v.kind === 'sale'
            ? -Math.abs(Number(String(v.percent).replace(',', '.')))
            : v.kind === 'price'
              ? v.percent
              : v[v.kind],
      })}
      fields={[
        ['kind', 'Değişiklik', 'select', { empty: false, options: Object.entries(bulkKinds) }],
        [
          'percent',
          'Yüzde',
          'text',
          {
            required: true,
            show: (v) => ['price', 'sale'].includes(v.kind),
            hint: 'Zam için 10, indirim için -10 yaz. Fiyatlar tam liraya yuvarlanır.',
          },
        ],
        [
          'status',
          'Durum',
          'select',
          {
            required: true,
            show: (v) => v.kind === 'status',
            options: Object.entries(names.product),
          },
        ],
        [
          'category',
          'Kategori',
          'select',
          {
            required: true,
            show: (v) => v.kind === 'category',
            options: options.categories.map((row) => [row.name, row.name]),
          },
        ],
        [
          'collection',
          'Koleksiyon',
          'select',
          {
            required: true,
            show: (v) => v.kind === 'collection',
            options: options.collections.map((row) => [row.id, row.name]),
          },
        ],
        [
          'tag',
          'Etiket',
          'text',
          { show: (v) => v.kind === 'tag', hint: 'Boş bırakırsan etiket kalkar.' },
        ],
      ]}
      submit="Uygula"
      done={(out) => `${out.count} ürün güncellendi`}
      onClose={onClose}
      onDone={onDone}
    />
  );
}

/* The file is checked first. Nothing changes until the result has been seen and confirmed. */
function ImportDialog({ onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [act, busy] = useAct();
  const send = async (data, apply) => {
    const out = await act('products.import', { file: data, apply });
    if (!out) return;
    setResult(out);
    if (out.applied) onDone();
  };
  return (
    <Dialog
      title="Excel veya CSV ile ürün yükle"
      note="Önce ürünleri dışa aktar, dosyayı düzenle ve aynı sütunlarla geri yükle."
      onClose={onClose}
    >
      <input
        type="file"
        accept=".xlsx,.csv"
        aria-label="Ürün dosyası"
        onChange={async (event) => {
          const chosen = event.target.files[0];
          if (!chosen) return;
          const data = await readFile(chosen);
          setFile(data);
          setResult(null);
          send(data, false);
        }}
      />
      {busy && <p className="quiet">Dosya okunuyor…</p>}
      {result && (
        <>
          <Facts
            rows={[
              ['Yeni ürün', num(result.created)],
              ['Güncellenecek ürün', num(result.updated)],
              ['Varyant', num(result.variants)],
              ['Hatalı satır', num(result.error_count)],
            ]}
          />
          {result.errors.length > 0 && (
            <ul className="errors">
              {result.errors.map((error, i) => (
                <li key={i}>
                  {typeof error === 'string' ? error : `Satır ${error.row}: ${error.message}`}
                </li>
              ))}
            </ul>
          )}
          {result.applied && <p className="notice good">Ürünler yüklendi.</p>}
        </>
      )}
      <footer>
        <Button onClick={onClose}>Kapat</Button>
        {result && !result.applied && (
          <Button
            tone="primary"
            disabled={busy || result.error_count > 0 || !result.products}
            onClick={() => send(file, true)}
          >
            {num(result.products)} ürünü uygula
          </Button>
        )}
      </footer>
    </Dialog>
  );
}

function Images({ image, gallery, label = '', first = 'Ana görsel', onChange }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const all = [image, ...gallery].filter(Boolean);
  const save = (list) => onChange({ image: list[0] || '', gallery: list.slice(1) });
  return (
    <div className="images">
      {all.map((url, i) => (
        <figure key={url}>
          <Photo src={url} size={84} />
          <figcaption>
            {i === 0 ? (
              first
            ) : (
              <button type="button" onClick={() => save([url, ...all.filter((x) => x !== url)])}>
                Ana yap
              </button>
            )}
            <button type="button" onClick={() => save(all.filter((x) => x !== url))}>
              Kaldır
            </button>
          </figcaption>
        </figure>
      ))}
      <button
        type="button"
        className="drop"
        aria-label={label ? `${label} için görsel ekle` : undefined}
        disabled={busy}
        onClick={() => input.current.click()}
      >
        <ImagePlus size={20} aria-hidden="true" />
        {busy ? 'Yükleniyor…' : 'Görsel ekle'}
      </button>
      <input
        ref={input}
        hidden
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        onChange={async (event) => {
          setBusy(true);
          const added = [];
          try {
            for (const file of event.target.files)
              added.push((await call('products.upload', { data: await readFile(file) })).url);
          } catch (error) {
            toast(error.message, 'bad');
          }
          save([...new Set([...all, ...added])]);
          setBusy(false);
        }}
      />
    </div>
  );
}

const splitList = (text) => [
  ...new Set(
    String(text || '')
      .split(/[,\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
function Editor({ data, options, onSaved }) {
  const product = data?.product;
  const { can } = useApp();
  const money = !data || data.variants.some((v) => v.cost !== undefined);
  const [values, setValues] = useState({
    name: product?.name || '',
    category: product?.category || '',
    price: toInput(product?.price) || '',
    compare_price: toInput(product?.compare_price) || '',
    vat_rate: String(product?.vat_rate ?? '10').replace('.', ','),
    tag: product?.tag || '',
    status: product?.status || 'draft',
    description: product?.description || '',
    groups: (product?.groups || []).join(', '),
    attributes: Object.entries(product?.attributes || {})
      .map(([key, value]) => `${key}: ${value}`)
      .join('\n'),
    image: product?.image || '',
    gallery: product?.gallery || [],
  });
  const [variants, setVariants] = useState(
    (data?.variants || []).map((v) => ({ ...v, cost: toInput(v.cost) })),
  );
  const [photos, setPhotos] = useState(() =>
    Object.fromEntries((data?.photos || []).map((row) => [row.color, row.images])),
  );
  const colors = [...new Set(variants.map((v) => v.color))];
  const colored = colors.some((color) => photos[color]?.length);
  // Orders may point to saved variants, so a removed color is taken off sale and not deleted.
  const dropColor = (color) =>
    setVariants(
      variants
        .filter((v) => v.color !== color || v.id)
        .map((v) => (v.color === color ? { ...v, active: false } : v)),
    );
  const [maker, setMaker] = useState({ colors: '', sizes: 'S, M, L, XL' });
  const [act, busy] = useAct();
  const set = (name, value) => setValues((old) => ({ ...old, [name]: value }));
  const change = (i, patch) =>
    setVariants(variants.map((row, n) => (n === i ? { ...row, ...patch } : row)));
  const make = () => {
    const known = new Set(variants.map((v) => `${v.color}|${v.size}`));
    const next = splitList(maker.colors).flatMap((color) =>
      splitList(maker.sizes)
        .filter((size) => !known.has(`${color}|${size}`))
        .map((size) => ({
          color,
          size,
          color_hex: variants.find((v) => v.color === color)?.color_hex || '#cccccc',
          min_stock: '4',
          cost: variants[0]?.cost || '',
          active: true,
        })),
    );
    setVariants([...variants, ...next]);
  };
  const categories = options.categories.map((row) => [row.name, row.name]);
  if (values.category && !categories.some(([key]) => key === values.category))
    categories.unshift([values.category, values.category]);
  const submit = async (event) => {
    event.preventDefault();
    const out = await act(
      'products.save',
      {
        ...values,
        id: product?.id,
        groups: splitList(values.groups),
        attributes: Object.fromEntries(
          values.attributes
            .split('\n')
            .map((line) => line.split(':'))
            .filter((parts) => parts.length > 1)
            .map(([key, ...rest]) => [key.trim(), rest.join(':').trim()]),
        ),
        variants: variants.map((v) => ({
          color: v.color,
          color_hex: v.color_hex,
          size: v.size,
          sku: v.sku || '',
          barcode: v.barcode || '',
          min_stock: String(v.min_stock),
          ...(money ? { cost: v.cost } : {}),
          active: v.active !== false,
        })),
        photos: colors.map((color) => ({ color, images: photos[color] || [] })),
      },
      'Ürün kaydedildi',
    );
    if (out) onSaved(out.id);
  };
  return (
    <form onSubmit={submit}>
      <div className="split">
        <div>
          <Panel title="Ürün">
            <Fields
              values={values}
              set={set}
              fields={[
                ['name', 'Ürün adı', 'text', { required: true }],
                ['description', 'Açıklama', 'textarea', { rows: 5 }],
                [
                  'attributes',
                  'Özellikler',
                  'textarea',
                  {
                    rows: 3,
                    placeholder: 'Kumaş: %100 pamuk',
                    hint: 'Her satıra bir özellik yaz.',
                  },
                ],
              ]}
            />
            {!colored && (
              <Images
                image={values.image}
                gallery={values.gallery}
                onChange={(next) => setValues((old) => ({ ...old, ...next }))}
              />
            )}
          </Panel>
          {colors.length > 0 && (
            <Panel
              title="Renk fotoğrafları"
              note="Mağazada renk seçilince o rengin fotoğrafı açılır. Ana görsel satıştaki ilk renkten gelir."
            >
              {colors.map((color) => {
                const own = variants.filter((v) => v.color === color);
                const [image = '', ...gallery] = photos[color] || [];
                return (
                  <section
                    key={color}
                    className="color-photos"
                    aria-label={`${color} fotoğrafları`}
                  >
                    <header>
                      <span className="swatch">
                        <i style={{ background: own[0].color_hex || '#cccccc' }} />
                        <b>{color}</b>
                      </span>
                      {own.some((v) => v.active !== false) ? (
                        <Button small onClick={() => dropColor(color)}>
                          Rengi satıştan kaldır
                        </Button>
                      ) : (
                        <small>Satışta değil</small>
                      )}
                    </header>
                    <Images
                      image={image}
                      gallery={gallery}
                      label={color}
                      first="Rengin ana görseli"
                      onChange={(next) =>
                        setPhotos((old) => ({
                          ...old,
                          [color]: [next.image, ...next.gallery].filter(Boolean),
                        }))
                      }
                    />
                  </section>
                );
              })}
            </Panel>
          )}
          <Panel
            title="Renk, beden ve SKU"
            note="Boş bıraktığın SKU ve barkod kayıtta oluşturulur."
          >
            <div className="toolbar">
              <label className="field">
                <span>Renkler</span>
                <input
                  value={maker.colors}
                  placeholder="Siyah, Ekru"
                  onChange={(event) => setMaker({ ...maker, colors: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Bedenler</span>
                <input
                  value={maker.sizes}
                  onChange={(event) => setMaker({ ...maker, sizes: event.target.value })}
                />
              </label>
              <Button icon={Plus} onClick={make}>
                Varyantları ekle
              </Button>
            </div>
            <Table
              rows={variants.map((row, i) => ({ ...row, i }))}
              rowKey={(row) => `${row.color}|${row.size}`}
              empty="Henüz varyant yok"
              hint="Renkleri ve bedenleri yazıp ekle."
              columns={[
                {
                  key: 'color',
                  label: 'Renk',
                  cell: (row) => (
                    <span className="swatch">
                      <input
                        type="color"
                        aria-label={`${row.color} renk kodu`}
                        value={row.color_hex || '#cccccc'}
                        onChange={(event) =>
                          setVariants(
                            variants.map((v) =>
                              v.color === row.color ? { ...v, color_hex: event.target.value } : v,
                            ),
                          )
                        }
                      />
                      {row.color}
                    </span>
                  ),
                },
                { key: 'size', label: 'Beden', cell: (row) => <b>{row.size}</b> },
                ...[
                  ['sku', 'SKU', 'code'],
                  ['barcode', 'Barkod', 'code'],
                  ...(money ? [['cost', 'Maliyet (TL)', 'tiny wide']] : []),
                  ['min_stock', 'Kritik sınır', 'tiny'],
                ].map(([key, label, size]) => ({
                  key,
                  label,
                  cell: (row) => (
                    <input
                      className={size}
                      aria-label={`${row.color} ${row.size} ${label}`}
                      value={row[key] ?? ''}
                      onChange={(event) => change(row.i, { [key]: event.target.value })}
                    />
                  ),
                })),
                {
                  key: 'active',
                  label: 'Satışta',
                  cell: (row) => (
                    <input
                      type="checkbox"
                      aria-label={`${row.color} ${row.size} satışta`}
                      checked={row.active !== false}
                      onChange={(event) => change(row.i, { active: event.target.checked })}
                    />
                  ),
                },
                {
                  key: 'x',
                  label: '',
                  cell: (row) =>
                    !row.id && (
                      <Button
                        small
                        onClick={() => setVariants(variants.filter((_, n) => n !== row.i))}
                      >
                        Çıkar
                      </Button>
                    ),
                },
              ]}
            />
          </Panel>
        </div>
        <Panel title="Satış">
          <Fields
            values={values}
            set={set}
            fields={[
              [
                'status',
                'Durum',
                'select',
                { empty: false, options: Object.entries(names.product) },
              ],
              ['price', 'Satış fiyatı (TL, KDV dahil)', 'money', { required: true }],
              [
                'compare_price',
                'Eski fiyat (TL)',
                'money',
                { hint: 'Doluysa mağazada üstü çizili görünür.' },
              ],
              ['vat_rate', 'KDV oranı (%)', 'money', { required: true }],
              ['category', 'Kategori', 'select', { required: true, options: categories }],
              ['tag', 'Etiket', 'text', { placeholder: 'YENİ' }],
              ['groups', 'Mağaza grupları', 'text', { hint: 'Virgülle ayır.' }],
            ]}
          />
          {can('products.edit') && (
            <button className="btn primary block" disabled={busy}>
              {busy ? 'Kaydediliyor…' : 'Ürünü kaydet'}
            </button>
          )}
        </Panel>
      </div>
    </form>
  );
}

function Performance({ data }) {
  const { can } = useApp();
  const { product, variants, weeks, totals, interest, log } = data;
  const rows = variants.map((v) => ({
    ...v,
    available: v.on_hand - v.reserved,
    level:
      v.on_hand - v.reserved <= 0
        ? 'out'
        : v.on_hand - v.reserved <= v.min_stock
          ? 'critical'
          : 'ok',
  }));
  const profit = totals.cost == null ? null : totals.net - totals.vat - totals.cost;
  return (
    <div className="split">
      <div>
        <Panel title="Haftalık satış">
          {weeks.length ? (
            <Trend
              title="Haftalık net satış"
              labels={weeks.map((row) => dayMonth(row.week))}
              format={tl}
              short={tlShort}
              lines={[{ name: 'Net satış', color: series[0], values: weeks.map((row) => row.net) }]}
            />
          ) : (
            <p className="quiet">Henüz satış yok.</p>
          )}
        </Panel>
        <Panel
          title="Renk ve bedene göre stok"
          actions={
            can('stock.view') && <a href={href('stock', { search: product.name })}>Stok tablosu</a>
          }
        >
          <SizeRun rows={rows} />
        </Panel>
        <Panel title="Varyant satışı" note="Son 90 gün">
          <Table
            rows={rows}
            columns={[
              { key: 'color', label: 'Renk', sort: true },
              { key: 'size', label: 'Beden', sort: true },
              { key: 'sku', label: 'SKU' },
              { key: 'sold90', label: 'Satılan', num: true, sort: true },
              { key: 'available', label: 'Satılabilir', num: true, sort: true },
              {
                key: 'level',
                label: 'Durum',
                cell: (row) => <Status of="stock" value={row.level} />,
              },
            ]}
          />
        </Panel>
      </div>
      <div>
        <Panel title="Toplam">
          <Facts
            rows={[
              ['Satılan', `${num(totals.sold)} adet`],
              ['İade', `${num(totals.returned)} adet`],
              ['Net satış', tl(totals.net)],
              profit != null && ['Ürün kârı', tl(profit)],
              ['Fiyat', tl(product.price)],
              ['Eski fiyat', product.compare_price && tl(product.compare_price)],
            ]}
          />
        </Panel>
        <Panel title="İlgi" note="Analiz izni verenler, son 90 gün">
          <Facts
            rows={[
              ['Görüntüleme', num(interest.views)],
              ['Favori', num(interest.favorites)],
              ['Sepete ekleme', num(interest.carts)],
              ['Ortalama inceleme', interest.seconds == null ? '–' : `${num(interest.seconds)} sn`],
            ]}
          />
        </Panel>
        {log.length > 0 && (
          <Panel title="Değişiklikler">
            <ul className="timeline">
              {log.map((row) => (
                <li key={row.id}>
                  <b>{row.action}</b>
                  <span>{row.staff_name}</span>
                  <time>{date(row.at)}</time>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  );
}
function Detail({ id }) {
  const { can } = useApp();
  const [query, set] = useQuery();
  const fresh = id === 'yeni';
  const state = useLoad('products.get', { id }, { skip: fresh });
  const options = useLoad('products.options');
  const tab = query.tab || (fresh ? 'edit' : '');
  return (
    <>
      <a className="back" href={href('products')}>
        <ArrowLeft size={15} aria-hidden="true" /> Ürünler
      </a>
      {fresh ? (
        <>
          <Head title="Yeni ürün" />
          <Load state={options}>
            {(list) => <Editor options={list} onSaved={(saved) => go(`products/${saved}`)} />}
          </Load>
        </>
      ) : (
        <Load state={state}>
          {(data) => (
            <>
              <Head
                title={
                  <>
                    {data.product.name} <Status of="product" value={data.product.status} />
                  </>
                }
                note={data.product.category}
              />
              {can('products.edit') && (
                <Tabs
                  value={tab}
                  onChange={(key) => set({ tab: key })}
                  options={[
                    ['', 'Performans'],
                    ['edit', 'Ürünü düzenle'],
                  ]}
                />
              )}
              {tab === 'edit' ? (
                <Load state={options}>
                  {(list) => (
                    <Editor
                      key={data.product.updated_at}
                      data={data}
                      options={list}
                      onSaved={state.reload}
                    />
                  )}
                </Load>
              ) : (
                <Performance data={data} />
              )}
            </>
          )}
        </Load>
      )}
    </>
  );
}

function Groups({ options }) {
  const { can } = useApp();
  const [dialog, setDialog] = useState(null);
  const edit = can('products.edit');
  const { categories, collections, products } = options.data;
  const close = () => setDialog(null);
  return (
    <div className="grid-2">
      <Panel
        title="Kategoriler"
        actions={
          edit && (
            <Button small icon={Plus} onClick={() => setDialog(['category', { active: true }])}>
              Ekle
            </Button>
          )
        }
      >
        <Table
          rows={categories}
          onRow={edit ? (row) => setDialog(['category', row]) : undefined}
          columns={[
            {
              key: 'name',
              label: 'Kategori',
              sort: true,
              cell: (row) => (
                <Item
                  title={row.name}
                  note={categories.find((c) => c.id === row.parent_id)?.name}
                />
              ),
            },
            { key: 'products', label: 'Ürün', num: true, sort: true },
            { key: 'active', label: 'Durum', cell: (row) => (row.active ? 'Açık' : 'Kapalı') },
          ]}
        />
      </Panel>
      <Panel
        title="Koleksiyonlar"
        actions={
          edit && (
            <Button small icon={Plus} onClick={() => setDialog(['collection', { active: true }])}>
              Ekle
            </Button>
          )
        }
      >
        <Table
          rows={collections}
          empty="Koleksiyon yok"
          hint="Sezon veya tema için ürünleri bir araya getir."
          onRow={edit ? (row) => setDialog(['collection', row]) : undefined}
          columns={[
            { key: 'name', label: 'Koleksiyon', cell: (row) => <b>{row.name}</b> },
            {
              key: 'products',
              label: 'Ürün',
              num: true,
              cell: (row) => num(Array.isArray(row.products) ? row.products.length : row.products),
            },
            { key: 'active', label: 'Durum', cell: (row) => (row.active ? 'Açık' : 'Kapalı') },
          ]}
        />
      </Panel>
      {dialog?.[0] === 'category' && (
        <FormDialog
          title={dialog[1].id ? dialog[1].name : 'Yeni kategori'}
          action="products.saveCategory"
          initial={{ ...dialog[1], parent: dialog[1].parent_id || '', sort: dialog[1].sort ?? 0 }}
          data={(v) => ({
            id: v.id,
            name: v.name,
            parent: v.parent,
            sort: v.sort,
            active: v.active,
          })}
          fields={[
            ['name', 'Kategori adı', 'text', { required: true }],
            [
              'parent',
              'Üst kategori',
              'select',
              {
                empty: 'Yok',
                options: categories
                  .filter((c) => c.id !== dialog[1].id && !c.parent_id)
                  .map((c) => [c.id, c.name]),
              },
            ],
            ['sort', 'Sıra', 'number'],
            ['active', 'Kategori açık', 'check'],
          ]}
          done="Kategori kaydedildi"
          onClose={close}
          onDone={options.reload}
        />
      )}
      {dialog?.[0] === 'collection' && (
        <FormDialog
          title={dialog[1].id ? dialog[1].name : 'Yeni koleksiyon'}
          action="products.saveCollection"
          initial={{
            ...dialog[1],
            products: Array.isArray(dialog[1].products) ? dialog[1].products : [],
          }}
          fields={[
            ['name', 'Koleksiyon adı', 'text', { required: true }],
            ['products', 'Ürünler', 'multi', { options: products.map((p) => [p.id, p.name]) }],
            ['active', 'Koleksiyon açık', 'check'],
          ]}
          done="Koleksiyon kaydedildi"
          onClose={close}
          onDone={options.reload}
        />
      )}
    </div>
  );
}

function List() {
  const { can } = useApp();
  const [query, set] = useQuery();
  const options = useLoad('products.options');
  const groups = query.tab === 'groups';
  const state = useLoad('products.list', query, { skip: groups });
  const [picked, setPicked] = useState(new Set());
  const [dialog, setDialog] = useState('');
  const filterKey = JSON.stringify(query);
  useEffect(() => setPicked(new Set()), [filterKey]);
  const edit = can('products.edit');
  const refresh = () => {
    setPicked(new Set());
    state.reload();
    options.reload();
  };
  return (
    <>
      <Head title="Ürünler">
        {edit && (
          <Button icon={Upload} onClick={() => setDialog('import')}>
            İçe aktar
          </Button>
        )}
        <Export list="products" filters={query} />
        {edit && (
          <Button tone="primary" icon={Plus} onClick={() => go('products/yeni')}>
            Ürün ekle
          </Button>
        )}
      </Head>
      <Tabs
        value={groups ? 'groups' : query.status || ''}
        onChange={(key) => go('products', key === 'groups' ? { tab: key } : { status: key })}
        options={[
          ['', 'Tümü'],
          ...Object.entries(names.product),
          ['groups', 'Kategori ve koleksiyon'],
        ]}
      />
      {groups ? (
        <Load state={options}>{() => <Groups options={options} />}</Load>
      ) : (
        <>
          <div className="toolbar">
            <SearchBox
              value={query.search}
              onChange={(search) => set({ search })}
              placeholder="Ürün adı, SKU, barkod"
            />
            <Pick
              label="Kategori"
              value={query.category}
              onChange={(category) => set({ category })}
              options={(options.data?.categories || []).map((row) => row.name)}
            />
            <Pick
              label="Koleksiyon"
              value={query.collection}
              onChange={(collection) => set({ collection })}
              options={(options.data?.collections || []).map((row) => [row.id, row.name])}
            />
          </div>
          <Bulk count={picked.size} onClear={() => setPicked(new Set())}>
            {edit && (
              <Button small tone="primary" onClick={() => setDialog('bulk')}>
                Toplu düzenle
              </Button>
            )}
          </Bulk>
          <Load state={state}>
            {(data) => (
              <>
                <Table
                  name="products"
                  rows={data.rows}
                  empty="Bu filtreye uyan ürün yok"
                  select={picked}
                  onSelect={setPicked}
                  onRow={(row) => go(`products/${row.id}`)}
                  sort={{ sort: query.sort || '', dir: query.dir || 'desc' }}
                  onSort={set}
                  columns={[
                    {
                      key: 'name',
                      label: 'Ürün',
                      sort: true,
                      cell: (row) => (
                        <Item
                          image={row.image}
                          title={row.name}
                          to={href(`products/${row.id}`)}
                          note={`${row.category}, ${num(row.variants)} varyant`}
                        />
                      ),
                    },
                    {
                      key: 'status',
                      label: 'Durum',
                      cell: (row) => (
                        <span className="badges">
                          <Status of="product" value={row.status} />
                          {row.tag && <Badge>{row.tag}</Badge>}
                        </span>
                      ),
                    },
                    {
                      key: 'price',
                      label: 'Fiyat',
                      num: true,
                      sort: true,
                      cell: (row) => (
                        <>
                          {tl(row.price)}
                          {row.compare_price && <del>{tl(row.compare_price)}</del>}
                        </>
                      ),
                    },
                    {
                      key: 'stock',
                      label: 'Stok',
                      num: true,
                      sort: true,
                      cell: (row) => (
                        <>
                          {num(row.stock)}
                          {row.out_of_stock > 0 && (
                            <small>{row.out_of_stock} varyant tükendi</small>
                          )}
                        </>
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
                      key: 'sold',
                      label: 'Satılan',
                      num: true,
                      sort: true,
                      cell: (r) => num(r.sold),
                    },
                    {
                      key: 'revenue',
                      label: 'Net satış',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.revenue),
                    },
                    data.rows.some((r) => r.profit != null) && {
                      key: 'profit',
                      label: 'Ürün kârı',
                      num: true,
                      sort: true,
                      cell: (r) => tl0(r.profit),
                    },
                    {
                      key: 'return_rate',
                      label: 'İade',
                      num: true,
                      cell: (r) => pct(r.return_rate),
                    },
                  ]}
                />
                <Pager total={data.total} query={query} set={set} />
              </>
            )}
          </Load>
        </>
      )}
      {dialog === 'bulk' && options.data && (
        <BulkDialog
          ids={[...picked]}
          options={options.data}
          onClose={() => setDialog('')}
          onDone={refresh}
        />
      )}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog('')} onDone={refresh} />}
    </>
  );
}

export default function Products() {
  const { route } = useApp();
  return route.path[1] ? <Detail key={route.path[1]} id={route.path[1]} /> : <List />;
}
