'use client';

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Bell,
  Boxes,
  ChartLine,
  ClipboardList,
  House,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Settings,
  Shirt,
  ShoppingBag,
  Truck,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { App, call, go, href, num, useLoad, useRoute } from './api';
import { Badge, Button, Dialog, Empty, IconButton } from './ui';
import { PrintView } from './print';

const screens = {
  dashboard: lazy(() => import('./screens/dashboard')),
  orders: lazy(() => import('./screens/orders')),
  returns: lazy(() => import('./screens/returns')),
  shipping: lazy(() => import('./screens/shipping')),
  stock: lazy(() => import('./screens/stock')),
  purchasing: lazy(() => import('./screens/purchasing')),
  products: lazy(() => import('./screens/products')),
  customers: lazy(() => import('./screens/customers')),
  campaigns: lazy(() => import('./screens/campaigns')),
  messages: lazy(() => import('./screens/messages')),
  analytics: lazy(() => import('./screens/analytics')),
  finance: lazy(() => import('./screens/finance')),
  compliance: lazy(() => import('./screens/compliance')),
  staff: lazy(() => import('./screens/staff')),
  account: lazy(() => import('./screens/account')),
};
const menu = [
  ['', [['dashboard', 'Genel bakış', House]]],
  [
    'Satış',
    [
      ['orders', 'Siparişler', ShoppingBag],
      ['shipping', 'Kargo', Truck],
      ['returns', 'İadeler', RotateCcw],
    ],
  ],
  [
    'Ürün',
    [
      ['stock', 'Stok ve depo', Boxes],
      ['products', 'Ürünler', Shirt],
      ['purchasing', 'Satın alma', ClipboardList],
    ],
  ],
  [
    'Müşteri',
    [
      ['customers', 'Müşteriler', Users],
      ['campaigns', 'Kampanyalar', Megaphone],
      ['messages', 'İletişim', MessageSquare],
      ['analytics', 'Analiz', ChartLine],
    ],
  ],
  [
    'Şirket',
    [
      ['finance', 'Finans', Banknote],
      ['compliance', 'KVKK ve şirket', Scale],
      ['staff', 'Ekip ve ayarlar', Settings],
    ],
  ],
];
const quick = [
  ['stock.edit', 'Stok girişi veya çıkışı', 'stock?new=1'],
  ['products.edit', 'Yeni ürün', 'products/yeni'],
  ['purchasing.edit', 'Satın alma siparişi', 'purchasing/yeni'],
  ['campaigns.edit', 'Yeni kampanya', 'campaigns/yeni'],
  ['finance.edit', 'Gider ekle', 'finance?tab=expenses&new=1'],
];

const Brand = () => (
  <span className="wordmark">
    mos’so <span>Yönetim</span>
  </span>
);

function Gate({ setup, onDone }) {
  const [values, setValues] = useState({});
  const [code, setCode] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (name, label, type, autoComplete) => (
    <label className="field" key={name}>
      <span>{label}</span>
      <input
        type={type}
        required
        autoComplete={autoComplete}
        inputMode={name === 'code' ? 'numeric' : undefined}
        autoFocus={name === 'code'}
        value={values[name] || ''}
        onChange={(event) => setValues({ ...values, [name]: event.target.value })}
      />
    </label>
  );
  return (
    <main className="gate">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          try {
            const out = await call(setup ? 'setup' : 'login', values);
            if (out.totp) setCode(true);
            else onDone();
          } catch (problem) {
            setError(problem.message);
          }
          setBusy(false);
        }}
      >
        <Brand />
        <h1>{setup ? 'İlk yöneticiyi oluştur' : 'Giriş yap'}</h1>
        {setup && (
          <p>
            Kurulum anahtarı, sunucunun çalıştığı klasördeki <code>.mosso-local/setup-key.txt</code>{' '}
            dosyasında.
          </p>
        )}
        {setup && field('setup_key', 'Kurulum anahtarı', 'password', 'off')}
        {setup && field('name', 'Ad soyad', 'text', 'name')}
        {!code && field('email', 'E-posta', 'email', 'username')}
        {!code &&
          field('password', 'Şifre', 'password', setup ? 'new-password' : 'current-password')}
        {code && field('code', 'Doğrulama uygulamasındaki 6 haneli kod', 'text', 'one-time-code')}
        {error && (
          <p className="notice bad" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          {setup ? 'Hesabı oluştur' : 'Giriş yap'}
        </button>
      </form>
    </main>
  );
}

function Finder({ onClose }) {
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState([]);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      if (query.trim().length < 2) return setGroups([]);
      call('system.search', { search: query }).then(
        (out) => live && setGroups(out.groups),
        () => live && setGroups([]),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  const rows = groups.flatMap((group) => group.rows);
  return (
    <Dialog title="Ara" onClose={onClose}>
      <form
        className="finder"
        onSubmit={(event) => {
          event.preventDefault();
          if (!rows[0]) return;
          go(rows[0].to);
          onClose();
        }}
      >
        <input
          type="search"
          autoFocus
          aria-label="Her yerde ara"
          placeholder="Sipariş no, müşteri, ürün, SKU, takip no"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {groups.map((group) => (
          <section key={group.label}>
            <h3>{group.label}</h3>
            {group.rows.map((row) => (
              <a key={row.to + row.id} href={href(row.to)} onClick={onClose}>
                <b>{row.title}</b>
                <small>{row.detail}</small>
              </a>
            ))}
          </section>
        ))}
        {query.trim().length >= 2 && !rows.length && (
          <Empty title="Sonuç yok">Sipariş numarası, ad, telefon veya SKU ile dene.</Empty>
        )}
      </form>
    </Dialog>
  );
}

function Shell({ me, onSignOut, reloadMe }) {
  const route = useRoute();
  const [preferences, setPreferences] = useState(me.staff.preferences || {});
  const [toasts, setToasts] = useState([]);
  const [printing, setPrinting] = useState(null);
  const [finding, setFinding] = useState(false);
  const [open, setOpen] = useState(false);
  const alerts = useLoad('system.alerts', {}, { every: 20_000 });
  const newest = useRef(null);
  const counter = useRef(0);
  const can = useCallback(
    (need) => {
      const [area, right] = need.split('.');
      return !!me.staff.permissions[area]?.includes(right);
    },
    [me],
  );
  const toast = useCallback((text, tone = 'good') => {
    const id = ++counter.current;
    setToasts((old) => [...old.slice(-3), { id, text, tone }]);
    setTimeout(
      () => setToasts((old) => old.filter((item) => item.id !== id)),
      tone === 'bad' ? 9000 : 4000,
    );
  }, []);
  const savePreferences = useCallback(
    (patch) =>
      setPreferences((old) => {
        const next = { ...old, ...patch };
        call('me.preferences', { preferences: next }).catch((error) => toast(error.message, 'bad'));
        return next;
      }),
    [toast],
  );
  const at = alerts.data?.latest?.at;
  useEffect(() => {
    if (at && newest.current && at > newest.current) toast('Yeni sipariş geldi');
    if (at) newest.current = at;
  }, [at, toast]);
  useEffect(() => {
    setOpen(false);
    document.querySelectorAll('.office details.menu[open]').forEach((item) => (item.open = false));
  }, [route]);
  useEffect(() => {
    const key = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setFinding(true);
      }
    };
    const click = (event) =>
      document.querySelectorAll('.office details.menu[open]').forEach((item) => {
        if (!item.contains(event.target)) item.open = false;
      });
    document.addEventListener('keydown', key);
    document.addEventListener('click', click);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('click', click);
    };
  }, []);

  const allowedMenu = menu
    .map(([label, items]) => [label, items.filter(([key]) => can(`${key}.view`))])
    .filter(([, items]) => items.length);
  const first = allowedMenu[0]?.[1][0]?.[0] || 'account';
  const current = route.path[0] || first;
  const Screen = screens[current];
  const visible = Screen && (current === 'account' || can(`${current}.view`));
  const value = useMemo(
    () => ({
      me,
      reloadMe,
      mode: me.mode,
      route,
      can,
      toast,
      preferences,
      savePreferences,
      print: setPrinting,
    }),
    [me, reloadMe, route, can, toast, preferences, savePreferences],
  );
  const list = alerts.data?.alerts || [];
  const urgent = list.filter((alert) => alert.level === 'high').length;
  const actions = quick.filter(([need]) => can(need));
  const title = menu.flatMap(([, items]) => items).find(([key]) => key === current)?.[1];
  useEffect(() => {
    document.title = `${title || 'Hesabım'} | mos’so Yönetim`;
  }, [title]);

  return (
    <App.Provider value={value}>
      <div className="shell">
        <a
          className="skip"
          href="#icerik"
          onClick={(event) => {
            event.preventDefault();
            document.getElementById('icerik').focus();
          }}
        >
          İçeriğe geç
        </a>
        <aside className={open ? 'open' : ''}>
          <a href={href(first)} className="home">
            <Brand />
          </a>
          <nav aria-label="Yönetim menüsü">
            {allowedMenu.map(([label, items]) => (
              <div key={label}>
                {label && <h2>{label}</h2>}
                {items.map(([key, name, Icon]) => (
                  <a
                    key={key}
                    href={href(key)}
                    aria-current={current === key ? 'page' : undefined}
                    onClick={() => setOpen(false)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    {name}
                  </a>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        {open && (
          <button
            type="button"
            className="veil"
            aria-label="Menüyü kapat"
            onClick={() => setOpen(false)}
          />
        )}
        <div className="stage">
          <div className="topbar">
            <span className="only-small">
              <IconButton label="Menü" icon={open ? X : Menu} onClick={() => setOpen(!open)} />
            </span>
            <button type="button" className="find" onClick={() => setFinding(true)}>
              <Search size={15} aria-hidden="true" />
              <span>Sipariş, müşteri, ürün ara</span>
              <kbd>Ctrl K</kbd>
            </button>
            {me.mode !== 'live' && (
              <span
                className="sample"
                title="Bu ekrandaki kayıtlar örnektir, gerçek müşteri ve satış içermez."
              >
                Örnek veri
              </span>
            )}
            <div className="push" />
            {actions.length > 0 && (
              <details className="menu right">
                <summary className="btn" aria-label="Hızlı işlem">
                  <Plus size={16} aria-hidden="true" />
                  <span className="only-wide">Ekle</span>
                </summary>
                <div>
                  {actions.map(([, name, to]) => (
                    <a key={to} href={href(to)}>
                      {name}
                    </a>
                  ))}
                </div>
              </details>
            )}
            <details className="menu right bell">
              <summary className="icon-btn" aria-label={`Bildirimler, ${list.length} kayıt`}>
                <Bell size={18} aria-hidden="true" />
                {list.length > 0 && <i className={urgent ? 'urgent' : ''}>{list.length}</i>}
              </summary>
              <div>
                {list.length ? (
                  list.map((alert) => (
                    <a key={alert.to + alert.label} href={href(alert.to)}>
                      <Badge tone={{ high: 'bad', mid: 'warn', low: 'info' }[alert.level]}>
                        {num(alert.count)}
                      </Badge>
                      {alert.label}
                    </a>
                  ))
                ) : (
                  <p>Bekleyen iş yok.</p>
                )}
              </div>
            </details>
            <details className="menu right">
              <summary className="icon-btn" aria-label="Hesap menüsü">
                <UserRound size={18} aria-hidden="true" />
              </summary>
              <div>
                <p>
                  <b>{me.staff.name}</b>
                  <small>{me.staff.role}</small>
                </p>
                <a href={href('account')}>Hesabım ve güvenlik</a>
                <a href="/" target="_blank" rel="noreferrer">
                  Mağazayı aç
                </a>
                <button type="button" onClick={onSignOut}>
                  <LogOut size={15} aria-hidden="true" /> Çıkış yap
                </button>
              </div>
            </details>
          </div>
          <main id="icerik" tabIndex={-1}>
            <Suspense
              fallback={
                <div className="skeleton" role="status" aria-label="Yükleniyor">
                  <i />
                  <i />
                </div>
              }
            >
              {visible ? (
                <Screen key={current} />
              ) : (
                <Empty title="Bu sayfa yok veya yetkin dışında">
                  Soldaki menüden devam edebilirsin.
                </Empty>
              )}
            </Suspense>
          </main>
        </div>
      </div>
      {finding && <Finder onClose={() => setFinding(false)} />}
      {printing && <PrintView job={printing} onClose={() => setPrinting(null)} />}
      <div
        className="toasts"
        role="status"
        aria-live="polite"
        popover="manual"
        ref={(node) => {
          /* Re-opened on every message so it stays above an open dialog. */
          if (!node) return;
          if (node.matches(':popover-open')) node.hidePopover();
          if (toasts.length) node.showPopover();
        }}
      >
        {toasts.map((item) => (
          <p key={item.id} className={item.tone}>
            {item.text}
            <button
              type="button"
              aria-label="Bildirimi kapat"
              onClick={() => setToasts((old) => old.filter((x) => x.id !== item.id))}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </p>
        ))}
      </div>
    </App.Provider>
  );
}

export default function Office() {
  const [state, setState] = useState({ step: 'wait', error: '' });
  const start = useCallback(async () => {
    try {
      const { setup } = await call('state');
      if (setup) return setState({ step: 'setup' });
      try {
        setState({ step: 'in', me: await call('me.get') });
      } catch {
        setState({ step: 'login' });
      }
    } catch (error) {
      setState({ step: 'down', error: error.message });
    }
  }, []);
  useEffect(() => {
    start();
    const out = () => setState({ step: 'login' });
    window.addEventListener('mosso-signed-out', out);
    return () => window.removeEventListener('mosso-signed-out', out);
  }, [start]);
  return (
    <div className="office">
      {state.step === 'in' ? (
        <Shell
          key={state.me.staff.id}
          me={state.me}
          reloadMe={start}
          onSignOut={async () => {
            await call('logout').catch(() => {});
            setState({ step: 'login' });
          }}
        />
      ) : state.step === 'down' ? (
        <main className="gate">
          <Empty title="Panel açılamadı">{state.error}</Empty>
          <Button onClick={start}>Tekrar dene</Button>
        </main>
      ) : state.step === 'wait' ? (
        <main className="gate" aria-busy="true" />
      ) : (
        <Gate key={state.step} setup={state.step === 'setup'} onDone={start} />
      )}
    </div>
  );
}
