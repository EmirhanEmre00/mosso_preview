import { products, type Product } from './products';
import type { DemoOrder } from './demo-orders';

export const office = process.env.NEXT_PUBLIC_OFFICE === '1';

const VISITOR_KEY = 'mosso-visitor-v1';
let temporary = '';
function visitor() {
  try {
    const known = localStorage.getItem(VISITOR_KEY);
    if (known) return known;
    const id = crypto.randomUUID();
    localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return (temporary ||= crypto.randomUUID());
  }
}

export async function storeAction(action: string, data: Record<string, unknown> = {}) {
  const response = await fetch('/office-api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...data, action, shop: true, visitor: visitor() }),
    keepalive: true,
  });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Mağaza sunucusuna ulaşılamadı.');
  const json = await response.json();
  if (!response.ok) throw new Error(json.error);
  return json;
}

/* The built-in catalogue is replaced in place, so every screen reads the same live products. */
export function applyCatalogue(next: Product[]) {
  if (next.length) products.splice(0, products.length, ...next);
}

/* Orders keep the name and price of the day they were placed, also for products no longer on sale. */
export function orderCatalogue(order: DemoOrder): Product[] {
  if (!order.snapshot) return products;
  const past = order.snapshot;
  return [
    ...products.filter((product) => !past.some((item) => item.id === product.id)),
    ...past.map((item) => {
      const now = products.find((product) => product.id === item.id);
      const colors = (now?.colors || []).filter(
        (color) => !item.colors.some((own) => own.name === color.name),
      );
      return {
        ...item,
        colors: [...colors, ...item.colors],
        sizes: [...new Set([...(now?.sizes || []), ...item.sizes])],
      };
    }),
  ];
}

/* Behaviour records. Nothing is collected or sent until the visitor allows analysis. */
type ShopEvent = {
  type: string;
  product?: string;
  from?: string;
  color?: string;
  size?: string;
  value?: string;
  results?: number;
  seconds?: number;
};
let allowed = false;
let queue: ShopEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const visit = () => {
  try {
    const known = sessionStorage.getItem('mosso-visit');
    if (known) return JSON.parse(known) as { session: string; source: string };
    const campaign = new URLSearchParams(location.search).get('utm_source');
    const referrer = document.referrer ? new URL(document.referrer).hostname : '';
    const source =
      campaign?.slice(0, 40) ||
      (referrer && referrer !== location.hostname ? referrer.replace(/^www\./, '') : 'Doğrudan');
    const made = { session: crypto.randomUUID(), source };
    sessionStorage.setItem('mosso-visit', JSON.stringify(made));
    return made;
  } catch {
    return { session: '', source: '' };
  }
};
export const trafficSource = () => (allowed ? visit().source : '');
export function flushEvents() {
  clearTimeout(timer);
  timer = undefined;
  if (!queue.length) return;
  const events = queue.splice(0, 40);
  void storeAction('events', { events, ...visit() }).catch(() => {});
  if (queue.length) timer = setTimeout(flushEvents, 1000);
}
export function allowEvents(value: boolean) {
  if (value && !allowed) {
    allowed = true;
    let first = true;
    try {
      first = !sessionStorage.getItem('mosso-visit');
    } catch {}
    if (first) recordEvent({ type: 'visit' });
  } else if (!value) {
    allowed = false;
    queue = [];
    try {
      sessionStorage.removeItem('mosso-visit');
    } catch {}
  }
}
export function recordEvent(event: ShopEvent) {
  if (!office || !allowed) return;
  queue.push(event);
  timer ??= setTimeout(flushEvents, 4000);
}
