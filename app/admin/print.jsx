import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { call, date, dateTime, names, num, tl, useApp, useLoad } from './api';
import { Button, Dialog, Load, Pick } from './ui';

/* Code 128 (set B). Each symbol is six bar and space widths, the stop symbol has seven. */
const widths =
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(
    ' ',
  );
export function codes128(text) {
  const values = [...text].map((char) => char.charCodeAt(0) - 32);
  if (!text || values.some((value) => value < 0 || value > 94)) return null;
  const sum = values.reduce((total, value, i) => total + value * (i + 1), 104) % 103;
  return [104, ...values, sum, 106];
}
export function Barcode({ text, height = 50 }) {
  const codes = codes128(String(text || ''));
  if (!codes) return null;
  const bars = [];
  let x = 10;
  for (const code of codes)
    [...widths[code]].forEach((size, i) => {
      if (i % 2 === 0) bars.push(<rect key={x} x={x} y="0" width={size} height={height} />);
      x += Number(size);
    });
  return (
    <svg
      className="barcode"
      viewBox={`0 0 ${x + 10} ${height}`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`Barkod ${text}`}
    >
      {bars}
    </svg>
  );
}

const labelSizes = {
  '100x150': ['100 × 150 mm', 100, 150],
  '100x100': ['100 × 100 mm', 100, 100],
  '80x100': ['80 × 100 mm', 80, 100],
  '105x148': ['A6 (105 × 148 mm)', 105, 148],
};
const address = (to) =>
  [to.neighborhood, to.address, [to.district, to.city].filter(Boolean).join(' / ')]
    .filter(Boolean)
    .join(', ');

const returnsOf = (order) =>
  order.returns.map((row) => `${row.reason}, ${names.return[row.status]}`).join('; ');

function Label({ order, company, box, boxes }) {
  const shipment = order.shipment;
  return (
    <article className="sheet label">
      <header>
        <b>{company.name || 'mos’so'}</b>
        <span>{shipment?.carrier || 'Kargo firması seçilmedi'}</span>
      </header>
      <section className="to">
        <small>Alıcı</small>
        <strong>{order.delivery.name}</strong>
        <p>{address(order.delivery)}</p>
        <p>{order.delivery.phone}</p>
        {order.delivery_note && <p className="note">{order.delivery_note}</p>}
      </section>
      <section className="codes">
        {shipment?.barcode ? (
          <>
            <Barcode text={shipment.barcode} />
            <span>{shipment.barcode}</span>
          </>
        ) : (
          <>
            <Barcode text={order.id} />
            <span>{order.id}</span>
            <small>
              Mağaza içi barkod. Kargo firmasının barkodu değildir
              {shipment?.tracking ? `, takip no ${shipment.tracking}` : ''}.
            </small>
          </>
        )}
      </section>
      <footer>
        <span>
          Paket {box}/{boxes}
        </span>
        <span>{shipment?.desi ? `${num(shipment.desi)} desi` : ''}</span>
        <span>{order.id}</span>
      </footer>
      <p className="from">
        Gönderen: {[company.name, company.address, company.phone].filter(Boolean).join(', ')}
      </p>
    </article>
  );
}
function Slip({ order, company }) {
  return (
    <article className="sheet slip">
      <header>
        <div>
          <h1>Sipariş fişi {order.id}</h1>
          <p>{dateTime(order.placed_at)}</p>
        </div>
        <div className="slip-code">
          <Barcode text={order.id} height={34} />
        </div>
      </header>
      <section className="two">
        <div>
          <b>{order.delivery.name}</b>
          <p>{address(order.delivery)}</p>
          <p>{order.delivery.phone}</p>
        </div>
        <div>
          <p>Ödeme: {order.payment_method}</p>
          {order.shipment && (
            <p>
              Kargo: {order.shipment.carrier} {order.shipment.tracking}
            </p>
          )}
          {order.delivery_note && <p>Not: {order.delivery_note}</p>}
          {order.returns && <p>İade: {returnsOf(order)}</p>}
        </div>
      </section>
      <table>
        <thead>
          <tr>
            <th>Ürün</th>
            <th>Renk</th>
            <th>Beden</th>
            <th>SKU</th>
            <th>Raf</th>
            <th className="num">Adet</th>
            <th className="num">Tutar</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.sku}>
              <td>{line.name}</td>
              <td>{line.color}</td>
              <td>{line.size}</td>
              <td>{line.sku}</td>
              <td>{line.bin}</td>
              <td className="num">{line.qty}</td>
              <td className="num">{tl(line.price * line.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="total">Toplam {tl(order.total - order.cancelled_total)}</p>
      <p className="from">
        {[company.name, company.address, company.phone, company.email].filter(Boolean).join(', ')}.
        Bu belge fatura değildir.
      </p>
    </article>
  );
}
function Picking({ orders, by }) {
  const rows = new Map();
  for (const order of orders)
    for (const line of order.lines) {
      const row = rows.get(line.sku) || { ...line, qty: 0, orders: [] };
      row.qty += line.qty;
      row.orders.push(`${order.id.replace('MS-', '')}${line.qty > 1 ? ` (${line.qty})` : ''}`);
      rows.set(line.sku, row);
    }
  const sorted = [...rows.values()].sort((a, b) =>
    (a.bin || 'ZZ').localeCompare(b.bin || 'ZZ', 'tr', { numeric: true }),
  );
  return (
    <article className="sheet slip">
      <header>
        <div>
          <h1>Toplama listesi</h1>
          <p>
            {orders.length} sipariş, {sorted.reduce((n, row) => n + row.qty, 0)} parça.{' '}
            {dateTime(new Date())}
            {by ? `, ${by}` : ''}
          </p>
        </div>
      </header>
      <table>
        <thead>
          <tr>
            <th className="box" />
            <th>Raf</th>
            <th>Ürün</th>
            <th>Renk</th>
            <th>Beden</th>
            <th className="num">Adet</th>
            <th>SKU</th>
            <th>Siparişler</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.sku}>
              <td className="box">
                <i />
              </td>
              <td>
                <b>{row.bin || '–'}</b>
              </td>
              <td>{row.name}</td>
              <td>{row.color}</td>
              <td>
                <b>{row.size}</b>
              </td>
              <td className="num">
                <b>{row.qty}</b>
              </td>
              <td>{row.sku}</td>
              <td>{row.orders.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
function OrderList({ orders, title, by }) {
  return (
    <article className="sheet slip">
      <header>
        <div>
          <h1>{title || 'Sipariş listesi'}</h1>
          <p>
            {orders.length} sipariş. {dateTime(new Date())}
            {by ? `, ${by}` : ''}
          </p>
        </div>
      </header>
      <table>
        <thead>
          <tr>
            <th>Sipariş</th>
            <th>Tarih</th>
            <th>Müşteri</th>
            <th>Ürünler</th>
            <th>Kargo</th>
            <th className="num">Tutar</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <td>{order.id}</td>
              <td>{date(order.placed_at)}</td>
              <td>
                {order.delivery.name}
                <br />
                {order.delivery.city}
              </td>
              <td>
                {order.lines.map((line) => (
                  <div key={line.sku}>
                    {line.qty} × {line.name}, {line.color}, {line.size}
                  </div>
                ))}
                {order.returns && <div>İade: {returnsOf(order)}</div>}
              </td>
              <td>
                {order.shipment?.carrier}
                <br />
                {order.shipment?.tracking}
              </td>
              <td className="num">{tl(order.total - order.cancelled_total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

const kinds = {
  picking: 'Toplama listesi',
  slips: 'Sipariş fişleri',
  list: 'Sipariş listesi',
  labels: 'Kargo etiketleri',
};
/* job: { kind, ids, title } prints orders, { tags: [variants] } prints shelf or product tags. */
export function PrintView({ job, onClose }) {
  const { can, toast, preferences, savePreferences } = useApp();
  const [kind, setKind] = useState(job.kind || 'picking');
  const size = labelSizes[preferences.label] ? preferences.label : '100x150';
  const state = useLoad('shipping.print', { ids: job.ids || [] }, { skip: !!job.tags });
  const [, width, height] = labelSizes[size];
  const tags = !!job.tags;
  const page = tags
    ? '50mm 30mm; margin: 0'
    : kind === 'labels'
      ? `${width}mm ${height}mm; margin: 0`
      : 'A4; margin: 12mm';
  const pages = (given) => {
    const data = given && {
      ...given,
      orders: given.orders.map((order) => ({ ...order, lines: order.lines || [] })),
    };
    if (tags)
      return job.tags.map((row) => (
        <article className="sheet tag" key={row.sku}>
          <b>{row.name}</b>
          <span>
            {row.color}, {row.size}
          </span>
          <Barcode text={row.barcode || row.sku} height={40} />
          <small>{row.barcode || row.sku}</small>
          <strong>{tl(row.price)}</strong>
        </article>
      ));
    if (kind === 'picking') return <Picking {...data} />;
    if (kind === 'list') return <OrderList {...data} title={job.title} />;
    if (kind === 'slips')
      return data.orders.map((order) => (
        <Slip key={order.id} order={order} company={data.company} />
      ));
    return data.orders.flatMap((order) => {
      const boxes = order.shipment?.packages || 1;
      return Array.from({ length: boxes }, (_, i) => (
        <Label key={order.id + i} order={order} company={data.company} box={i + 1} boxes={boxes} />
      ));
    });
  };
  const print = async () => {
    window.print();
    if (tags || !can('shipping.edit')) return;
    try {
      await call('shipping.printed', {
        ids: job.ids,
        kind: { labels: 'label', picking: 'pick' }[kind] || 'list',
        key: crypto.randomUUID(),
      });
      window.dispatchEvent(new Event('mosso-printed'));
    } catch (error) {
      toast(error.message, 'bad');
    }
  };
  const ready = tags || state.data;
  return (
    <Dialog
      wide
      title={tags ? 'Ürün etiketi' : kinds[kind]}
      note="Yazdır penceresinde hedef olarak PDF seçersen dosya olarak kaydedilir."
      onClose={onClose}
    >
      <div className="toolbar">
        {!tags && (
          <Pick
            label="Baskı"
            all={null}
            value={kind}
            options={Object.entries(kinds)}
            onChange={setKind}
          />
        )}
        {!tags && kind === 'labels' && (
          <Pick
            label="Etiket boyu"
            all={null}
            value={size}
            options={Object.entries(labelSizes).map(([key, [name]]) => [key, name])}
            onChange={(label) => savePreferences({ label })}
          />
        )}
        <div className="push" />
        <Button tone="primary" icon={Printer} disabled={!ready} onClick={print}>
          Yazdır veya PDF kaydet
        </Button>
      </div>
      <div
        className={`preview ${kind === 'labels' ? 'as-label' : ''}`}
        style={{ '--w': `${width}mm`, '--h': `${height}mm` }}
      >
        {tags ? pages() : <Load state={state}>{pages}</Load>}
      </div>
      {ready &&
        createPortal(
          <div
            className={`paper ${kind === 'labels' ? 'as-label' : ''}`}
            style={{ '--w': `${width}mm`, '--h': `${height}mm` }}
          >
            <style>{`@page { size: ${page}; }`}</style>
            {pages(state.data)}
          </div>,
          document.body,
        )}
    </Dialog>
  );
}
