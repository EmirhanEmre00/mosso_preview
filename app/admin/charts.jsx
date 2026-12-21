import { useEffect, useId, useRef, useState } from 'react';
import { num } from './api';
import provinces from './provinces.json';

export const series = ['#6b3fb0', '#d9742b', '#0b8fa8'];
const ramp = ['#efe9f7', '#d9cbee', '#bba3de', '#9674ca', '#6b3fb0', '#421177'];
const shade = (value, top) =>
  value > 0 ? ramp[Math.min(5, Math.ceil((value / top) * 6) - 1)] : '#f6f5f7';

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
/* Four round steps that cover the highest value. */
function scale(low, high) {
  const rough = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((n) => n * power >= rough) * power;
  const from = Math.floor(low / step) * step;
  const ticks = [];
  for (let value = from; ticks.length < 12; value += step) {
    ticks.push(value);
    if (value >= high) break;
  }
  return ticks;
}

/* lines: [{ name, color, dashed, values }] share one axis and the same labels. */
export function Trend({ labels, lines, format = num, short = num, height = 230, title }) {
  const [ref, width] = useWidth();
  const [at, setAt] = useState(null);
  const id = useId();
  const all = lines.flatMap((line) => line.values);
  const ticks = scale(Math.min(0, ...all), Math.max(1, ...all));
  const left = 52,
    bottom = 24,
    top = 10;
  const inner = Math.max(width - left - 8, 10),
    low = ticks[0],
    high = ticks.at(-1);
  const x = (i) => left + (labels.length < 2 ? inner / 2 : (inner * i) / (labels.length - 1));
  const y = (value) => top + (height - top - bottom) * (1 - (value - low) / (high - low));
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner / 78))));
  const move = (event) => {
    const box = ref.current.getBoundingClientRect();
    const i = Math.round(((event.clientX - box.left - left) / inner) * (labels.length - 1));
    setAt(Math.min(labels.length - 1, Math.max(0, i || 0)));
  };
  return (
    <figure className="chart">
      {lines.length > 1 && (
        <figcaption>
          {lines.map((line) => (
            <span key={line.name}>
              <i className={line.dashed ? 'dashed' : ''} style={{ color: line.color }} />
              {line.name}
            </span>
          ))}
        </figcaption>
      )}
      <div
        ref={ref}
        className="plot"
        style={{ height }}
        tabIndex={0}
        role="group"
        aria-label={`${title}. Değerleri gezmek için ok tuşlarını kullan.`}
        onPointerMove={move}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (!step) return;
          event.preventDefault();
          setAt((old) =>
            Math.min(labels.length - 1, Math.max(0, (old ?? labels.length - 1 - step) + step)),
          );
        }}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={lines[0].color} stopOpacity="0.13" />
                <stop offset="1" stopColor={lines[0].color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={width - 8} y1={y(tick)} y2={y(tick)} className="grid" />
                <text x={left - 8} y={y(tick) + 4} textAnchor="end">
                  {short(tick)}
                </text>
              </g>
            ))}
            {labels.map(
              (label, i) =>
                i % every === 0 && (
                  <text
                    key={i}
                    x={x(i)}
                    y={height - 6}
                    textAnchor={i === 0 ? 'start' : i > labels.length - 2 ? 'end' : 'middle'}
                  >
                    {label}
                  </text>
                ),
            )}
            {lines.length < 3 && labels.length > 1 && (
              <path
                fill={`url(#${id})`}
                d={`M${x(0)},${y(0)} ${lines[0].values.map((v, i) => `L${x(i)},${y(v)}`).join(' ')} L${x(labels.length - 1)},${y(0)}Z`}
              />
            )}
            {at !== null && <line x1={x(at)} x2={x(at)} y1={top} y2={y(low)} className="cross" />}
            {[...lines].reverse().map((line) => (
              <g key={line.name}>
                <polyline
                  points={line.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
                  fill="none"
                  stroke={line.color}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeDasharray={line.dashed ? '4 4' : undefined}
                />
                {(at !== null || labels.length === 1) && line.values[at ?? 0] != null && (
                  <circle
                    cx={x(at ?? 0)}
                    cy={y(line.values[at ?? 0])}
                    r="4.5"
                    fill={line.color}
                    stroke="#fff"
                    strokeWidth="2"
                  />
                )}
              </g>
            ))}
          </svg>
        )}
        {at !== null && (
          <div
            className="tip"
            role="status"
            style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }}
          >
            <strong>{labels[at]}</strong>
            {lines.map((line) => (
              <span key={line.name}>
                <i className={line.dashed ? 'dashed' : ''} style={{ color: line.color }} />
                {line.name}
                <b>{format(line.values[at] ?? 0)}</b>
              </span>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

/* Ranked rows with the value written out, so the list is its own table. */
export function Bars({ rows, format = num, note, color = series[0], onPick, picked, label }) {
  const top = Math.max(...rows.map((row) => Math.abs(row.value)), 1);
  return (
    <ol className="bars" aria-label={label}>
      {rows.map((row) => {
        const inside = (
          <>
            <span className="bar-name">
              {row.name}
              {note && <small>{note(row)}</small>}
            </span>
            <b>{format(row.value)}</b>
            <span className="bar">
              <i
                style={{
                  width: `${(Math.abs(row.value) / top) * 100}%`,
                  background: row.value < 0 ? '#b3261e' : color,
                }}
              />
            </span>
          </>
        );
        return (
          <li key={row.key || row.name}>
            {onPick ? (
              <button
                type="button"
                aria-pressed={picked === row.name}
                onClick={() => onPick(picked === row.name ? '' : row.name)}
              >
                {inside}
              </button>
            ) : row.to ? (
              <a href={row.to}>{inside}</a>
            ) : (
              <div>{inside}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* Steps from the first visit to the sale. Each step is compared with the first one. */
export function Funnel({ steps }) {
  const top = Math.max(steps[0].value, 1);
  return (
    <ol className="funnel">
      {steps.map((step, i) => (
        <li key={step.name}>
          <span>{step.name}</span>
          <b>{num(step.value)}</b>
          <span className="bar">
            <i style={{ width: `${(step.value / top) * 100}%` }} />
          </span>
          <small>
            {i === 0
              ? 'başlangıç'
              : `önceki adımdan %${num(Math.round((step.value / Math.max(steps[i - 1].value, 1)) * 1000) / 10)} geçti`}
          </small>
        </li>
      ))}
    </ol>
  );
}

/* A table whose cells are shaded by value. cell(row, column) returns a number or null. */
export function Heat({ rows, columns, cell, format = num, corner = '', label, onPick }) {
  const values = rows.flatMap((row) => columns.map((column) => cell(row, column) || 0));
  const top = Math.max(...values, 1);
  return (
    <div className="table-wrap heat">
      <table aria-label={label}>
        <thead>
          <tr>
            <th>{corner}</th>
            {columns.map((column) => (
              <th key={column.key}>{column.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.name}</th>
              {columns.map((column) => {
                const value = cell(row, column);
                const dark = value / top > 0.5;
                const text = value ? format(value) : '';
                return (
                  <td
                    key={column.key}
                    style={{ background: shade(value || 0, top), color: dark ? '#fff' : undefined }}
                    title={`${row.name}, ${column.name}: ${format(value || 0)}`}
                  >
                    {onPick && value ? (
                      <button type="button" onClick={() => onPick(row, column)}>
                        {text}
                      </button>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Every province is one equal tile near its real place, so small provinces stay readable. */
export function TurkeyMap({ values, format, label, picked, onPick }) {
  const [over, setOver] = useState('');
  const top = Math.max(...Object.values(values), 1);
  const shown = over || picked;
  return (
    <figure className="turkey">
      <div role="group" aria-label={label}>
        {Object.entries(provinces).map(([name, [x, y]]) => {
          const value = values[name] || 0;
          return (
            <button
              type="button"
              key={name}
              style={{
                gridColumn: x + 1,
                gridRow: y + 1,
                background: shade(value, top),
                color: value / top > 0.5 ? '#fff' : undefined,
              }}
              aria-pressed={picked === name}
              aria-label={`${name}: ${format(value)}`}
              onClick={() => onPick(picked === name ? '' : name)}
              onPointerEnter={() => setOver(name)}
              onPointerLeave={() => setOver('')}
              onFocus={() => setOver(name)}
              onBlur={() => setOver('')}
            >
              {name.slice(0, 3)}
            </button>
          );
        })}
      </div>
      <figcaption>
        <span>
          {shown
            ? `${shown}: ${format(values[shown] || 0)}`
            : 'Bir ile dokun, liste o ile göre süzülsün.'}
        </span>
        <span className="scale">
          az
          {ramp.map((color) => (
            <i key={color} style={{ background: color }} />
          ))}
          çok
        </span>
      </figcaption>
    </figure>
  );
}
