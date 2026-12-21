import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export async function call(action, data = {}) {
  let response;
  try {
    response = await fetch('/office-api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...data, action }),
    });
  } catch {
    throw new Error('Sunucuya ulaşılamadı. Bağlantını kontrol et.');
  }
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Yönetim sunucusu çalışmıyor. Paneli "npm run office" ile başlat.');
  const json = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !['login', 'setup'].includes(action))
      window.dispatchEvent(new Event('mosso-signed-out'));
    throw new Error(json.error);
  }
  return json;
}

export const App = createContext(null);
export const useApp = () => useContext(App);

/* Loads a read action and keeps showing the previous rows while the next ones arrive. */
export function useLoad(action, params = {}, { every = 0, skip = false } = {}) {
  const key = JSON.stringify(params);
  const [state, setState] = useState({ data: null, error: '', busy: true });
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => {
    if (skip) return;
    let live = true;
    setState((old) => ({ ...old, busy: true }));
    call(action, JSON.parse(key)).then(
      (data) => live && setState({ data, error: '', busy: false }),
      (error) => live && setState((old) => ({ ...old, error: error.message, busy: false })),
    );
    return () => {
      live = false;
    };
  }, [key, round, action, skip]);
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, every);
    return () => clearInterval(timer);
  }, [every, reload]);
  return { ...state, reload };
}

/* Sends a change once, even when the button is pressed twice, and reports the outcome. */
export function useAct() {
  const { toast } = useApp();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const act = useCallback(
    async (action, data, done) => {
      if (running.current) return null;
      running.current = true;
      setBusy(true);
      try {
        const out = await call(action, { key: crypto.randomUUID(), ...data });
        if (out.failed?.length)
          toast(
            `${out.done.length} tamamlandı, ${out.failed.length} yapılamadı: ${out.failed
              .slice(0, 3)
              .map((f) => `${f.id} (${f.message})`)
              .join(', ')}`,
            'bad',
          );
        else if (done) toast(typeof done === 'function' ? done(out) : done);
        return out;
      } catch (error) {
        toast(error.message, 'bad');
        return null;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [toast],
  );
  return [act, busy];
}

/* Addresses inside the panel look like #/orders/MS-12653 or #/stock?level=out */
export function readRoute() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return {
    path: path.split('/').map(decodeURIComponent).filter(Boolean),
    query: Object.fromEntries(new URLSearchParams(query)),
  };
}
export const href = (to, query) => {
  const clean = Object.entries(query || {}).filter(([, value]) => value !== '' && value != null);
  return `#/${to}${clean.length ? '?' + new URLSearchParams(clean) : ''}`;
};
export const go = (to, query) => {
  location.hash = href(to, query);
};
export function useRoute() {
  const [route, setRoute] = useState({ path: [], query: {} });
  useEffect(() => {
    const sync = () => setRoute(readRoute());
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return route;
}
/* Filters live in the address, so a filtered list can be bookmarked and the back button works. */
export function useQuery(defaults = {}) {
  const { route } = useApp();
  const query = { ...defaults, ...route.query };
  const set = (patch) => {
    const now = readRoute();
    const next = { ...now.query, page: '', ...patch };
    for (const key of Object.keys(next)) if (next[key] === defaults[key]) next[key] = '';
    history.replaceState(null, '', href(now.path.map(encodeURIComponent).join('/'), next));
    window.dispatchEvent(new Event('hashchange'));
  };
  return [query, set];
}

const lira = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const loose = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
const short = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 });
export const tl = (kurus) => (kurus == null ? '–' : lira.format(kurus / 100) + ' ₺');
export const tl0 = (kurus) => (kurus == null ? '–' : whole.format(kurus / 100) + ' ₺');
export const tlShort = (kurus) => short.format(kurus / 100);
export const num = (value) => (value == null ? '–' : loose.format(value));
export const pct = (value) => (value == null ? '–' : '%' + loose.format(value));
export const toInput = (kurus) => (kurus == null ? '' : String(kurus / 100).replace('.', ','));
const zone = { timeZone: 'Europe/Istanbul' };
const asDate = (value) =>
  new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00+03:00' : value);
const shown = (value, options) =>
  value ? asDate(value).toLocaleString('tr-TR', { ...zone, ...options }) : '–';
export const date = (value) => shown(value, { day: 'numeric', month: 'short', year: 'numeric' });
export const dayMonth = (value) => shown(value, { day: 'numeric', month: 'short' });
export const monthName = (value) => shown(value + '-01', { month: 'short', year: '2-digit' });
export const dateTime = (value) =>
  shown(value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const today = (shift = 0) =>
  new Date(Date.now() + 3 * 3600_000 + shift * 86_400_000).toISOString().slice(0, 10);

export function saveFile({ file, type, data }) {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const readFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });

export const names = {
  order: {
    pending_payment: 'Ödeme bekliyor',
    paid: 'Ödendi',
    to_prepare: 'Hazırlanacak',
    preparing: 'Hazırlanıyor',
    ready_to_ship: 'Kargoya hazır',
    shipped: 'Kargoda',
    delivered: 'Teslim edildi',
    cancelled: 'İptal edildi',
    returning: 'İade sürecinde',
  },
  return: {
    requested: 'Talep alındı',
    in_transit: 'İade yolda',
    inspection: 'İncelemede',
    approved: 'Onaylandı',
    refund_pending: 'Ücret iadesi bekliyor',
    completed: 'Tamamlandı',
    rejected: 'Reddedildi',
  },
  shipment: {
    handed_over: 'Kargoya verildi',
    in_transit: 'Yolda',
    out_for_delivery: 'Dağıtımda',
    delivered: 'Teslim edildi',
    undelivered: 'Teslim edilemedi',
    returned: 'Geri dönüyor',
  },
  purchase: {
    draft: 'Taslak',
    sent: 'Sipariş verildi',
    partial: 'Kısmi geldi',
    received: 'Tamamı geldi',
    closed: 'Eksik kapatıldı',
    cancelled: 'İptal',
  },
  product: { draft: 'Taslak', active: 'Satışta', archived: 'Arşiv' },
  stock: {
    out: 'Tükendi',
    critical: 'Kritik',
    low: 'Azalıyor',
    ok: 'Yeterli',
    idle: 'Satmıyor',
  },
  campaign: {
    draft: 'Taslak',
    scheduled: 'Planlandı',
    active: 'Yayında',
    paused: 'Durduruldu',
    ended: 'Bitti',
  },
  message: {
    queued: 'Sırada',
    sending: 'Gönderiliyor',
    sent: 'Gönderildi',
    delivered: 'Ulaştı',
    failed: 'Başarısız',
    stopped: 'Durduruldu',
  },
  kind: { transactional: 'İşlem', marketing: 'Pazarlama', support: 'Destek' },
  channel: { email: 'E-posta', sms: 'SMS', none: 'Mesaj yok' },
  device: { mobile: 'Telefon', desktop: 'Bilgisayar', tablet: 'Tablet' },
  purpose: { analysis: 'Analiz', email: 'E-posta', sms: 'SMS' },
};
export const tones = {
  pending_payment: 'warn',
  to_prepare: 'info',
  paid: 'info',
  preparing: 'info',
  ready_to_ship: 'brand',
  shipped: 'brand',
  delivered: 'good',
  cancelled: 'mute',
  returning: 'warn',
  requested: 'warn',
  in_transit: 'info',
  inspection: 'info',
  approved: 'info',
  refund_pending: 'warn',
  completed: 'good',
  rejected: 'mute',
  handed_over: 'info',
  out_for_delivery: 'brand',
  undelivered: 'bad',
  returned: 'bad',
  draft: 'mute',
  sent: 'good',
  partial: 'warn',
  received: 'good',
  closed: 'mute',
  active: 'good',
  archived: 'mute',
  scheduled: 'info',
  paused: 'warn',
  ended: 'mute',
  out: 'bad',
  critical: 'bad',
  low: 'warn',
  idle: 'mute',
  ok: 'good',
  queued: 'info',
  failed: 'bad',
  stopped: 'mute',
};
