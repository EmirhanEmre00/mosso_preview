import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Search,
  X,
} from 'lucide-react';
import { call, names, num, pct, saveFile, today, tones, useAct, useApp } from './api';

export const Button = ({ tone = '', small, icon: Icon, children, ...rest }) => (
  <button type="button" className={`btn ${tone} ${small ? 'small' : ''}`} {...rest}>
    {Icon && <Icon size={small ? 14 : 16} aria-hidden="true" />}
    {children}
  </button>
);
export const IconButton = ({ label, icon: Icon, ...rest }) => (
  <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}>
    <Icon size={17} aria-hidden="true" />
  </button>
);
export const Badge = ({ tone = 'mute', children }) => (
  <span className={`badge tone-${tone}`}>{children}</span>
);
export const Status = ({ of, value }) => (
  <Badge tone={of === 'purchase' && value === 'sent' ? 'info' : tones[value]}>
    {names[of][value] || value}
  </Badge>
);
export const Empty = ({ title, children }) => (
  <div className="empty">
    <strong>{title}</strong>
    {children && <p>{children}</p>}
  </div>
);
export const Head = ({ title, note, children }) => (
  <header className="page-head">
    <div>
      <h1>{title}</h1>
      {note && <p>{note}</p>}
    </div>
    {children && <div className="actions">{children}</div>}
  </header>
);
export const Panel = ({ title, note, actions, children, className = '' }) => (
  <section className={`panel ${className}`}>
    {(title || actions) && (
      <header>
        <div>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </header>
    )}
    {children}
  </section>
);
export const Facts = ({ rows }) => (
  <dl className="facts">
    {rows
      .filter((row) => row && row[1] !== '' && row[1] != null)
      .map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
  </dl>
);
export const Tabs = ({ value, options, onChange, label = 'Bölümler' }) => (
  <div className="tabs" role="group" aria-label={label}>
    {options.map(([key, name, count]) => (
      <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>
        {name}
        {count != null && <span>{num(count)}</span>}
      </button>
    ))}
  </div>
);

/* Wraps anything that loads, so every screen tells the reader what is going on. */
export function Load({ state, children }) {
  if (state.data)
    return (
      <div aria-busy={state.busy}>
        {state.error && <p className="notice bad">{state.error}</p>}
        {children(state.data)}
      </div>
    );
  if (state.error)
    return (
      <div className="empty">
        <strong>{state.error}</strong>
        <Button onClick={state.reload}>Tekrar dene</Button>
      </div>
    );
  return (
    <div className="skeleton" role="status" aria-label="Yükleniyor">
      <i />
      <i />
      <i />
    </div>
  );
}

export function Dialog({ title, note, onClose, children, wide }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'wide' : ''}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <h2 id={id}>{title}</h2>
          {note && <p>{note}</p>}
        </div>
        <IconButton label="Kapat" icon={X} onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}

/* One field: [name, label, type, { options, hint, required, show, placeholder, half }] */
function Field({ spec, value, set, values }) {
  const [name, label, type = 'text', more = {}] = spec;
  const id = useId();
  if (more.show && !more.show(values)) return null;
  const common = {
    id,
    value: value ?? '',
    required: more.required,
    placeholder: more.placeholder,
    onChange: (event) => set(name, event.target.value),
  };
  if (type === 'check')
    return (
      <label className="check-field">
        <input
          type="checkbox"
          checked={!!value}
          required={more.required}
          onChange={(event) => set(name, event.target.checked)}
        />
        <span>
          {label}
          {more.hint && <small>{more.hint}</small>}
        </span>
      </label>
    );
  const options = typeof more.options === 'function' ? more.options(values) : more.options;
  return (
    <div className={`field ${more.half ? 'half' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {type === 'select' ? (
        <select {...common}>
          {more.empty !== false && <option value="">{more.empty || 'Seç'}</option>}
          {options.map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      ) : type === 'multi' ? (
        <PickMany
          id={id}
          options={options}
          value={value || []}
          onChange={(next) => set(name, next)}
        />
      ) : type === 'textarea' ? (
        <textarea rows={more.rows || 4} {...common} />
      ) : (
        <input
          type={['money', 'number'].includes(type) ? 'text' : type}
          inputMode={type === 'money' ? 'decimal' : type === 'number' ? 'numeric' : undefined}
          autoComplete={more.autoComplete || 'off'}
          {...common}
        />
      )}
      {more.hint && <small>{more.hint}</small>}
    </div>
  );
}
function PickMany({ id, options, value, onChange }) {
  const [query, setQuery] = useState('');
  const clean = (word) => word.toLocaleLowerCase('tr');
  return (
    <div className="pick-many">
      <input
        id={id}
        type="search"
        placeholder={`Ara (${value.length} seçili)`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div>
        {options
          .filter(([, label]) => clean(label).includes(clean(query)))
          .map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={value.includes(key)}
                onChange={() =>
                  onChange(value.includes(key) ? value.filter((x) => x !== key) : [...value, key])
                }
              />
              {label}
            </label>
          ))}
      </div>
    </div>
  );
}
export const Fields = ({ fields, values, set }) => (
  <div className="fields">
    {fields.filter(Boolean).map((spec) => (
      <Field key={spec[0]} spec={spec} value={values[spec[0]]} set={set} values={values} />
    ))}
  </div>
);

/* A dialog that sends one action. It stays open with the entered values when the server refuses. */
export function FormDialog({
  title,
  note,
  fields = [],
  initial = {},
  action,
  data,
  submit = 'Kaydet',
  tone = 'primary',
  done,
  onClose,
  onDone,
  wide,
  children,
}) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  const { toast } = useApp();
  const set = (name, value) => setValues((old) => ({ ...old, [name]: value }));
  return (
    <Dialog title={title} note={note} onClose={onClose} wide={wide}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError('');
          try {
            const body = data ? data(values) : values;
            const out = await call(action, { key: key.current, ...body });
            if (done) toast(typeof done === 'function' ? done(out) : done);
            onClose();
            onDone?.(out, values);
          } catch (problem) {
            setError(problem.message);
            setBusy(false);
          }
        }}
      >
        {typeof children === 'function' ? children(values, set) : children}
        {fields.length > 0 && <Fields fields={fields} values={values} set={set} />}
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
        <footer>
          <Button onClick={onClose}>Vazgeç</Button>
          <button className={`btn ${tone}`} disabled={busy}>
            {busy ? 'Kaydediliyor…' : submit}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

/* Columns: { key, label, cell, num, sort, hide }. The server sorts when onSort is given, otherwise
   the rows at hand are sorted here. */
export function Table({
  name,
  columns: given,
  rows,
  sort,
  onSort,
  select,
  onSelect,
  rowKey = (row) => row.id,
  onRow,
  empty = 'Kayıt yok',
  hint,
  foot,
  limit,
}) {
  const { preferences, savePreferences } = useApp();
  const columns = given.filter(Boolean);
  const saved = name && preferences.columns?.[name];
  const hidden = saved || columns.filter((c) => c.hide).map((c) => c.key);
  const shown = columns.filter((column) => !hidden.includes(column.key));
  const [own, setOwn] = useState({ sort: '', dir: 'desc' });
  const [extra, setExtra] = useState(0);
  const state = sort || own;
  const sortKey = (column) => (column.sort === true ? column.key : column.sort);
  const order = (column) => {
    const key = sortKey(column);
    const next = { sort: key, dir: state.sort === key && state.dir !== 'asc' ? 'asc' : 'desc' };
    (onSort || setOwn)(next);
  };
  const sorted = useMemo(() => {
    if (onSort || !own.sort) return rows;
    const sign = own.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = a[own.sort],
        y = b[own.sort];
      if (x == null || y == null) return (x == null) - (y == null);
      return sign * (typeof x === 'string' ? x.localeCompare(y, 'tr') : x - y);
    });
  }, [rows, own, onSort]);
  const visible = limit ? sorted.slice(0, limit + extra) : sorted;
  if (!rows.length) return <Empty title={empty}>{hint}</Empty>;
  const keys = rows.map(rowKey);
  const all = select && keys.every((key) => select.has(key));
  const more = sorted.length - visible.length;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {select && (
                <th className="tick">
                  <input
                    type="checkbox"
                    aria-label="Listedekilerin hepsini seç"
                    checked={all}
                    onChange={() => onSelect(all ? new Set() : new Set(keys))}
                  />
                </th>
              )}
              {shown.map((column) => {
                const active = column.sort && state.sort === sortKey(column);
                const rising = state.dir === 'asc';
                return (
                  <th
                    key={column.key}
                    className={column.num ? 'num' : undefined}
                    aria-sort={active ? (rising ? 'ascending' : 'descending') : undefined}
                  >
                    {column.sort ? (
                      <button type="button" onClick={() => order(column)}>
                        {column.label}
                        {active && (rising ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const key = rowKey(row);
              return (
                <tr
                  key={key}
                  className={`${onRow ? 'link-row' : ''} ${select?.has(key) ? 'picked' : ''}`}
                  onClick={
                    onRow &&
                    ((event) => {
                      if (!event.target.closest('a, button, input, label, select')) onRow(row);
                    })
                  }
                >
                  {select && (
                    <td className="tick">
                      <input
                        type="checkbox"
                        aria-label={`${row.sku || row.name || key} seç`}
                        checked={select.has(key)}
                        onChange={() => {
                          const next = new Set(select);
                          if (!next.delete(key)) next.add(key);
                          onSelect(next);
                        }}
                      />
                    </td>
                  )}
                  {shown.map((column) => {
                    const value = column.cell ? column.cell(row) : (row[column.key] ?? '–');
                    return (
                      <td key={column.key} className={column.num ? 'num' : short(value)}>
                        {value}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          {foot && (
            <tfoot>
              <tr>
                {select && <td />}
                {shown.map((column) => (
                  <td key={column.key} className={column.num ? 'num' : undefined}>
                    {foot[column.key]}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {(name || more > 0) && (
        <div className="table-foot">
          {more > 0 ? (
            <Button small onClick={() => setExtra(extra + 200)}>
              {num(more)} satır daha var, devamını göster
            </Button>
          ) : (
            <span />
          )}
          {name && (
            <details className="menu right up">
              <summary>
                <Columns3 size={14} aria-hidden="true" /> Sütunlar
              </summary>
              <div>
                {columns.map((column) => (
                  <label key={column.key}>
                    <input
                      type="checkbox"
                      checked={!hidden.includes(column.key)}
                      disabled={shown.length === 1 && !hidden.includes(column.key)}
                      onChange={() =>
                        savePreferences({
                          columns: {
                            ...preferences.columns,
                            [name]: hidden.includes(column.key)
                              ? hidden.filter((k) => k !== column.key)
                              : [...hidden, column.key],
                          },
                        })
                      }
                    />
                    {column.label}
                  </label>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </>
  );
}
export function Pager({ total, query, set, size = 25 }) {
  const page = Number(query.page) || 1,
    step = Number(query.size) || size,
    last = Math.max(1, Math.ceil(total / step));
  if (!total) return null;
  return (
    <nav className="pager" aria-label="Sayfalar">
      <span>
        {num((page - 1) * step + 1)}–{num(Math.min(total, page * step))} / {num(total)}
      </span>
      <select
        aria-label="Sayfadaki satır"
        value={step}
        onChange={(event) => set({ size: event.target.value })}
      >
        {[25, 50, 100, 200].map((n) => (
          <option key={n} value={n}>
            {n} satır
          </option>
        ))}
      </select>
      <IconButton
        label="Önceki sayfa"
        icon={ChevronLeft}
        disabled={page <= 1}
        onClick={() => set({ page: page - 1 })}
      />
      <IconButton
        label="Sonraki sayfa"
        icon={ChevronRight}
        disabled={page >= last}
        onClick={() => set({ page: page + 1 })}
      />
    </nav>
  );
}

export function SearchBox({ value = '', onChange, placeholder = 'Ara' }) {
  const [own, setOwn] = useState(value);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => setOwn(value), [value]);
  useEffect(() => {
    if (own === value) return;
    const timer = setTimeout(() => latest.current(own), 350);
    return () => clearTimeout(timer);
  }, [own, value]);
  return (
    <label className="search-box">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={own}
        onChange={(event) => setOwn(event.target.value)}
      />
    </label>
  );
}
export const Pick = ({ label, value, options, onChange, all = 'Tümü' }) => (
  <label className={`pick ${value ? 'on' : ''}`}>
    <span>{label}</span>
    <select value={value || ''} onChange={(event) => onChange(event.target.value)}>
      {all !== null && <option value="">{all}</option>}
      {options.map((option) => {
        const [key, name] = Array.isArray(option) ? option : [option, option];
        return (
          <option key={key} value={key}>
            {name}
          </option>
        );
      })}
    </select>
  </label>
);

const presets = [
  ['1', 'Bugün', () => today()],
  ['7', 'Son 7 gün', () => today(-6)],
  ['30', 'Son 30 gün', () => today(-29)],
  ['90', 'Son 90 gün', () => today(-89)],
  ['month', 'Bu ay', () => today().slice(0, 8) + '01'],
  ['year', 'Bu yıl', () => today().slice(0, 5) + '01-01'],
  ['365', 'Son 12 ay', () => today(-364)],
];
export const rangeOf = (query) =>
  query.from && query.to
    ? { from: query.from, to: query.to }
    : {
        from: (presets.find(([key]) => key === query.range) || presets[2])[2](),
        to: today(),
      };
export function RangePicker({ query, set }) {
  const custom = !!(query.from && query.to);
  const { from, to } = rangeOf(query);
  const choose = (key) =>
    set(
      key === 'custom'
        ? { range: '', from, to }
        : { range: key === '30' ? '' : key, from: '', to: '' },
    );
  return (
    <div className="range">
      <label className="pick on">
        <span>Dönem</span>
        <select
          value={custom ? 'custom' : query.range || '30'}
          onChange={(event) => choose(event.target.value)}
        >
          {presets.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
          <option value="custom">Tarih seç</option>
        </select>
      </label>
      {custom && (
        <>
          <input
            type="date"
            aria-label="Başlangıç"
            value={from}
            max={to}
            onChange={(event) => event.target.value && set({ from: event.target.value, to })}
          />
          <input
            type="date"
            aria-label="Bitiş"
            value={to}
            min={from}
            max={today()}
            onChange={(event) => event.target.value && set({ from, to: event.target.value })}
          />
        </>
      )}
    </div>
  );
}

const exportArea = {
  moves: 'stock',
  shipments: 'shipping',
  sales: 'finance',
  payments: 'finance',
  expenses: 'finance',
  invoices: 'finance',
  profit: 'finance',
  suppliers: 'purchasing',
};
export function Export({ list, filters = {}, label = 'Dışa aktar' }) {
  const { can } = useApp();
  const [act, busy] = useAct();
  const menu = useRef(null);
  if (!can(`${exportArea[list] || list}.export`)) return null;
  const make = async (format) => {
    menu.current.open = false;
    const out = await act('export.make', { ...filters, list, format }, 'Dosya hazır');
    if (out) saveFile(out);
  };
  return (
    <details className="menu right" ref={menu}>
      <summary className="btn">
        <Download size={16} aria-hidden="true" /> {busy ? 'Hazırlanıyor…' : label}
      </summary>
      <div>
        <button type="button" onClick={() => make('xlsx')}>
          Excel (.xlsx)
        </button>
        <button type="button" onClick={() => make('csv')}>
          CSV (.csv)
        </button>
      </div>
    </details>
  );
}
export function Bulk({ count, onClear, children }) {
  if (!count) return null;
  return (
    <div className="bulk" role="toolbar" aria-label="Seçilenlerle yapılacaklar">
      <strong>{num(count)} seçili</strong>
      {children}
      <Button small onClick={onClear}>
        Seçimi kaldır
      </Button>
    </div>
  );
}
export const Photo = ({ src, size = 34 }) => (
  <span className="photo" style={{ width: size, height: Math.round(size * 1.25) }}>
    {src && <img src={src} alt="" loading="lazy" />}
  </span>
);
/* Codes, dates and amounts stay on one line, names may wrap. */
const short = (value) =>
  typeof value === 'string' && value.length < 19 && /\d/.test(value) ? 'short' : undefined;
export const Item = ({ image, title, note, to }) => (
  <span className="item">
    {image !== undefined && <Photo src={image} />}
    <span>
      {to ? (
        <a href={to} className={short(title)}>
          {title}
        </a>
      ) : (
        <b className={short(title)}>{title}</b>
      )}
      {note && <small>{note}</small>}
    </span>
  </span>
);
export const Change = ({ now, before, invert, bare }) => {
  if (!before) return <span className="change">Önceki dönemde kayıt yok</span>;
  const diff = Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
  const good = invert ? diff <= 0 : diff >= 0;
  return (
    <span className={`change ${diff === 0 ? '' : good ? 'up' : 'down'}`}>
      <b>
        {diff > 0 ? '+' : diff < 0 ? '−' : ''}
        {pct(Math.abs(diff))}
      </b>
      {!bare && ' önceki döneme göre'}
    </span>
  );
};
