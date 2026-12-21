'use client';
import {
  allowEvents,
  applyCatalogue,
  flushEvents,
  office,
  recordEvent,
  storeAction,
  trafficSource,
} from '@/lib/office-client';
import { sitePath } from '@/lib/site-path';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  ChevronDown,
  ChevronRight,
  Heart,
  Menu,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { categories, money, products, type Product } from '@/lib/products';
import { colorPhoto, colorPhotos, colorSizes } from '@/lib/photos.mjs';
import { cartTotal, validateCart, cartRowKey } from '@/lib/cart.mjs';
import { previewTotals, paymentMethods } from '@/lib/checkout-pricing.mjs';
import { categoryPath, categoryNavigation, navigationCategories } from '@/lib/categories.mjs';
import { filterCatalog } from '@/lib/catalog.mjs';
import CatalogFilters, { emptyFilters, type Filters } from './catalog-filters';
import { lockPageScroll, unlockPageScroll } from '@/lib/scroll-lock';
import { useCalmTransition } from '@/lib/use-calm-transition';
import ProductCard from './product-card';
import StoreFooter from './store-footer';
import PrivacyPreferences from './privacy-preferences';
import ProfileMenu from './profile-menu';
import SupportWidget, { type SupportContact } from './support-widget';
import CheckoutPage from './checkout-page';
import ColorSelector from './color-selector';
import {
  readDemoOrders,
  ORDERS_KEY,
  snapshotAddress,
  exampleOrders,
  type CheckoutSelection,
  type DemoOrder,
} from '@/lib/demo-orders';
import { cancelOrder, requestOrderReturn } from '@/lib/order-lifecycle.mjs';
import AccountPanel, { type AccountSection, type Address } from './account-panel';
import {
  ADDRESSES_KEY,
  ACCOUNT_KEY,
  validateAddresses,
  validateAccount,
  readSessionValue,
  writeSessionValue,
} from '@/lib/session-account.mjs';
const accountRoutes: Record<AccountSection, string> = {
  'Giriş yap / Kayıt ol': '/giris/',
  Hesabım: '/hesabim/',
  Siparişlerim: '/siparislerim/',
  Adreslerim: '/adreslerim/',
};
const SESSION_KEY = 'mosso-demo-session';
const REMEMBER_KEY = 'mosso-demo-remember-until';

type CartRow = { id: string; size: string; color?: string; quantity: number };
type View = 'home' | 'collection' | 'favorites' | 'product' | 'account' | 'checkout';
const STORE_KEY = 'mosso-preview-v1';
const hero = '/images/mosso-street-desktop.webp';
/* The home page shows the latest piece of each of these, so the row is never one kind of product. */
const arrivalCategories = [
  'Davet Elbisesi',
  'Tunik',
  'Gömlek',
  'Pantolon',
  'Triko & Hırka',
  'Günlük Takım',
  'Blazer',
  'Deri Ceket',
];
const readFavoriteColors = (value: unknown): Record<string, string> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(([id, name]) =>
          products.some((p) => p.id === id && p.colors.some((c) => c.name === name)),
        ),
      )
    : {};

export default function Storefront({
  initialAccount,
  initialCheckout = false,
}: {
  initialAccount?: AccountSection;
  initialCheckout?: boolean;
}) {
  const calm = useCalmTransition();
  const [signedIn, setSignedIn] = useState(false);
  const [accountSection, setAccountSection] = useState<AccountSection>(
    initialAccount || 'Giriş yap / Kayıt ol',
  );
  const [view, setView] = useState<View>(
    initialCheckout ? 'checkout' : initialAccount ? 'account' : 'home',
  );
  const [checkoutFinished, setCheckoutFinished] = useState(false);
  useEffect(() => {
    if (view !== 'checkout') setCheckoutFinished(false);
  }, [view]);
  const [category, setCategory] = useState('Tümü');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('featured');
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [visibleCount, setVisibleCount] = useState(12);
  const [relatedCount, setRelatedCount] = useState(12);
  const relatedEnd = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [active, setActive] = useState<Product>(products[0]);
  const [size, setSize] = useState('');
  const [color, setColor] = useState(products[0].colors[0].name);
  const [sizeError, setSizeError] = useState(false);
  const [sizeNote, setSizeNote] = useState('');
  const [photo, setPhoto] = useState(0);
  const [cart, setCart] = useState<CartRow[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [favoriteColors, setFavoriteColors] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeProblem, setNoticeProblem] = useState(false);
  const say = (text: string) => {
    setNoticeProblem(false);
    setNotice(text);
  };
  /* Something did not happen: shown with a warning mark instead of a tick. */
  const warn = (text: string) => {
    setNoticeProblem(true);
    setNotice(text);
  };
  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [accountReady, setAccountReady] = useState(false);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [account, setAccount] = useState(() => validateAccount(null));
  const [prefs, setPrefs] = useState({ analysis: false, emailOpt: false, smsOpt: false });
  const [limits, setLimits] = useState<Record<string, number>>({});
  const available = (variantSize: string, shade = color) =>
    colorSizes(active, shade).includes(variantSize)
      ? (limits[cartRowKey({ id: active.id, color: shade, size: variantSize })] ?? 10)
      : 0;
  const [privacy, setPrivacy] = useState(false);
  const [sample, setSample] = useState(true);
  const [catalogue, setCatalogue] = useState('');
  const version = useRef('');
  const stockVersion = useRef('');
  const accountLoaded = useRef(false);
  const signedRef = useRef(false);
  signedRef.current = signedIn;
  const receiveAccount = (result: {
    profile: unknown;
    addresses: unknown;
    favorites: string[];
    favoriteColors?: unknown;
    prefs: typeof prefs;
  }) => {
    setAccount((old) =>
      validateAccount({
        profile: result.profile,
        preferences: {
          ...old.preferences,
          email: result.prefs.emailOpt,
          sms: result.prefs.smsOpt,
          analysis: result.prefs.analysis,
        },
      }),
    );
    setAddresses(validateAddresses(result.addresses));
    setFavorites((old) => [
      ...new Set([...old, ...result.favorites].filter((id) => products.some((p) => p.id === id))),
    ]);
    setFavoriteColors((old) => ({ ...readFavoriteColors(result.favoriteColors), ...old }));
    accountLoaded.current = true;
  };
  const receiveAccountRef = useRef(receiveAccount);
  receiveAccountRef.current = receiveAccount;
  const syncOffice = useRef(async () => {
    const result = await storeAction('mine', {
      version: version.current,
      stock: stockVersion.current,
    });
    if (result.products) {
      applyCatalogue(result.products);
      setCatalogue(result.version);
      /* An open product page follows price, photo and color changes made in the panel. */
      const now = products.find((p) => p.id === latest.current.active.id);
      if (now) {
        setActive(now);
        setColor((old) => (now.colors.some((c) => c.name === old) ? old : now.colors[0].name));
        setPhoto(0);
      }
    }
    version.current = result.version;
    allowEvents(result.prefs.analysis);
    setSample(result.sample);
    setPrefs(result.prefs);
    if (result.limits) {
      stockVersion.current = result.stock;
      setLimits(
        Object.fromEntries(
          result.limits.map((row: CartRow & { free: number }) => [cartRowKey(row), row.free]),
        ),
      );
    }
    if (result.signed) {
      setOrders((old) => [...result.orders, ...old.filter((x) => x.example)]);
      setAccountReady(true);
      if (!accountLoaded.current) receiveAccountRef.current(result);
      if (!signedRef.current) setSignedIn(true);
    } else if (signedRef.current) {
      closeLocalSession.current();
    }
    if (!result.signed) setAccountReady(true);
  });
  useEffect(() => {
    if (!office || !loaded) return;
    const sync = () => {
      if (document.visibilityState === 'visible') syncOffice.current().catch(() => {});
    };
    sync();
    const interval = setInterval(sync, 6000);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', flushEvents);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', flushEvents);
    };
  }, [loaded, signedIn]);
  useEffect(() => {
    if (!office || !loaded || !signedIn || !accountLoaded.current) return;
    const timer = setTimeout(() => {
      void storeAction('keep', { favorites, favoriteColors }).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [favorites, favoriteColors, loaded, signedIn]);
  useEffect(() => {
    if (!office || !loaded || !prefs.analysis) return;
    const timer = setTimeout(() => {
      void storeAction('cart', {
        rows: cart,
        step: view === 'checkout' ? 'checkout' : 'cart',
      }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [cart, view, loaded, prefs.analysis]);
  useEffect(() => {
    if (view !== 'product' || !prefs.analysis) return;
    const product = active.id;
    let seconds = 0;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') seconds += 1;
    }, 1000);
    return () => {
      clearInterval(timer);
      if (seconds) recordEvent({ type: 'dwell', product, seconds });
    };
  }, [view, active.id, prefs.analysis]);
  useEffect(() => {
    if (view === 'checkout' && prefs.analysis) recordEvent({ type: 'checkout' });
  }, [view, prefs.analysis]);
  const track = (type: string, product: string, more: { color?: string; size?: string } = {}) =>
    recordEvent({ type, product, ...more });
  const supportContact: SupportContact = {
    name: `${account.profile.name} ${account.profile.surname}`.trim(),
    email: account.profile.email,
    phone: account.profile.phone,
  };
  const pendingCheckout = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (
      view !== 'product' ||
      relatedCount >= products.length - 1 ||
      !relatedEnd.current ||
      !('IntersectionObserver' in window)
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting)
          setRelatedCount((count) => Math.min(count + 8, products.length - 1));
      },
      { rootMargin: '300px' },
    );
    observer.observe(relatedEnd.current);
    return () => observer.disconnect();
  }, [view, active.id, relatedCount]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      setCart(validateCart(stored.cart, products));
      if (Array.isArray(stored.favorites))
        setFavorites(
          stored.favorites.filter(
            (id: unknown) => typeof id === 'string' && products.some((p) => p.id === id),
          ),
        );
      setFavoriteColors(readFavoriteColors(stored.favoriteColors));
    } catch {
      /* Broken or blocked browser storage must not prevent browsing. */
    }
    setOrders(office ? [] : readDemoOrders());
    setAddresses(readSessionValue(ADDRESSES_KEY, validateAddresses));
    setAccount(readSessionValue(ACCOUNT_KEY, validateAccount));
    setLoaded(true);
    const sync = () => {
      let authenticated = false;
      try {
        authenticated = sessionStorage.getItem(SESSION_KEY) === 'preview';
        const until = Number(localStorage.getItem(REMEMBER_KEY));
        if (Number.isFinite(until) && until > Date.now() && until <= Date.now() + 30 * 86400000)
          authenticated = true;
        else localStorage.removeItem(REMEMBER_KEY);
      } catch {}
      setSignedIn(authenticated);
      if (location.pathname.replace(/\/$/, '') === sitePath('/odeme')) {
        setView('checkout');
        return;
      }
      const route = (Object.keys(accountRoutes) as AccountSection[]).find(
        (key) =>
          location.pathname.replace(/\/$/, '') === sitePath(accountRoutes[key]).replace(/\/$/, ''),
      );
      if (route) {
        const allowed = authenticated
          ? route === 'Giriş yap / Kayıt ol'
            ? 'Hesabım'
            : route
          : 'Giriş yap / Kayıt ol';
        setAccountSection(allowed);
        setView('account');
        if (allowed !== route) history.replaceState({}, '', sitePath(accountRoutes[allowed]));
        return;
      }
      const params = new URLSearchParams(location.search);
      setQuery(params.get('q') || '');
      setFilters(emptyFilters);
      setVisibleCount(12);
      setSizeError(false);
      const item = products.find((p) => p.id === params.get('urun'));
      if (item) {
        setRelatedCount(12);
        setActive(item);
        const shade = params.get('renk');
        setColor(item.colors.find((c) => c.name === shade)?.name || item.colors[0].name);
        setPhoto(0);
        setView('product');
        setSize('');
        setSizeNote('');
      } else if (params.has('favoriler')) setView('favorites');
      else if (params.has('kategori')) {
        setCategory(
          categories.includes(params.get('kategori') || '') ? params.get('kategori')! : 'Tümü',
        );
        setView('collection');
      } else setView('home');
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  useEffect(() => {
    if (loaded) {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ cart, favorites, favoriteColors }));
      } catch {
        /* private browsing remains usable */
      }
    }
  }, [cart, favorites, favoriteColors, loaded]);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(''), 3200);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  useEffect(() => {
    if (cartOpen) {
      dialogRef.current?.showModal();
      lockPageScroll();
      closeRef.current?.focus();
    } else {
      dialogRef.current?.close();
    }
    return unlockPageScroll;
  }, [cartOpen]);

  const navigateAccount = (section: AccountSection, authenticated = signedIn) => {
    const target = authenticated
      ? section === 'Giriş yap / Kayıt ol'
        ? 'Hesabım'
        : section
      : 'Giriş yap / Kayıt ol';
    setAccountSection(target);
    setView('account');
    setMenuOpen(false);
    setSearchOpen(false);
    history.pushState({}, '', sitePath(accountRoutes[target]));
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const loginPreview = (remember = false) => {
    try {
      sessionStorage.setItem(SESSION_KEY, 'preview');
    } catch {}
    try {
      if (remember) localStorage.setItem(REMEMBER_KEY, String(Date.now() + 30 * 86400000));
      else localStorage.removeItem(REMEMBER_KEY);
    } catch {}
    setSignedIn(true);
    if (pendingCheckout.current) {
      pendingCheckout.current = false;
      startCheckout();
    } else navigateAccount('Hesabım', true);
  };
  const authenticate = async (mode: 'login' | 'register', values: Record<string, unknown>) => {
    const result = await storeAction(mode, { ...values, source: trafficSource() });
    accountLoaded.current = false;
    setAccount(validateAccount({ profile: result.profile, preferences: account.preferences }));
    setAddresses(validateAddresses(result.addresses));
    loginPreview(values.remember === true);
    /* Orders arrive with the next sync; ask for it now instead of waiting for the timer. */
    setAccountReady(false);
    syncOffice.current().catch(() => setAccountReady(true));
  };
  const closeLocalSession = useRef(() => {});
  const logoutPreview = () => {
    if (office) {
      void storeAction('logout').catch(() => warn('Çıkış tamamlanamadı. Tekrar dene.'));
      setFavorites([]);
      setFavoriteColors({});
    }
    closeSession();
  };
  const closeSession = () => {
    accountLoaded.current = false;
    if (office) setOrders([]);
    try {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(ADDRESSES_KEY);
      sessionStorage.removeItem(ACCOUNT_KEY);
    } catch {}
    try {
      localStorage.removeItem(REMEMBER_KEY);
    } catch {}
    setSignedIn(false);
    setAccount(validateAccount(null));
    setAddresses([]);
    if (view !== 'checkout') navigateAccount('Giriş yap / Kayıt ol', false);
  };
  closeLocalSession.current = () => {
    if (view === 'account' || view === 'checkout') closeSession();
    else {
      accountLoaded.current = false;
      setOrders([]);
      setSignedIn(false);
      try {
        sessionStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(REMEMBER_KEY);
      } catch {}
    }
  };
  const saveAddresses = (next: Address[]) => {
    const saved = validateAddresses(next);
    setAddresses(saved);
    if (!office) return writeSessionValue(ADDRESSES_KEY, saved);
    void storeAction('keep', { addresses: saved }).catch(() =>
      warn('Adres sunucuya kaydedilemedi. Tekrar dene.'),
    );
  };
  /* Resolves once the server accepted the change; on refusal the old choices come back and it rejects. */
  const saveAccount = async (next: typeof account) => {
    const saved = validateAccount(next);
    setAccount(saved);
    if (!office) return writeSessionValue(ACCOUNT_KEY, saved);
    if (!signedIn) return;
    const wanted = {
      analysis: saved.preferences.analysis,
      emailOpt: saved.preferences.email,
      smsOpt: saved.preferences.sms,
    };
    let refused = '';
    try {
      await storeAction('profile', { profile: saved.profile });
      /* The server ends SMS permission when the number changes or is removed; show the same. */
      if (wanted.smsOpt && saved.profile.phone !== account.profile.phone && prefs.smsOpt) {
        wanted.smsOpt = false;
        setAccount((old) => ({ ...old, preferences: { ...old.preferences, sms: false } }));
      }
      /* Without a phone number only the SMS choice is refused; the other choices are still saved. */
      const smsRefused = wanted.smsOpt && !saved.profile.phone;
      if (smsRefused) wanted.smsOpt = false;
      const changed =
        wanted.analysis !== prefs.analysis ||
        wanted.emailOpt !== prefs.emailOpt ||
        wanted.smsOpt !== prefs.smsOpt;
      if (changed) await storeAction('prefs', wanted);
      setPrefs(wanted);
      allowEvents(wanted.analysis);
      if (smsRefused) {
        setAccount((old) => ({ ...old, preferences: { ...old.preferences, sms: false } }));
        refused = `SMS izni için önce telefon numaranı kaydet.${changed ? ' Diğer tercihlerin kaydedildi.' : ''}`;
      }
    } catch (problem) {
      setAccount((old) => ({
        ...old,
        preferences: {
          ...old.preferences,
          email: prefs.emailOpt,
          sms: prefs.smsOpt,
          analysis: prefs.analysis,
        },
      }));
      throw problem;
    }
    if (refused) throw new Error(refused);
  };
  const saveContact = (contact: SupportContact) => {
    const [name, ...surname] = contact.name.trim().split(/\s+/);
    saveAccount({
      ...account,
      profile: {
        ...account.profile,
        name,
        surname: surname.join(' '),
        email: contact.email,
        phone: contact.phone,
      },
    }).catch((problem) => warn(problem.message));
  };
  const startCheckout = () => {
    setCheckoutFinished(false);
    setCartOpen(false);
    setMenuOpen(false);
    setSearchOpen(false);
    setView('checkout');
    history.pushState({}, '', sitePath('/odeme/'));
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const saveOrders = (next: DemoOrder[], successNotice?: string) => {
    setOrders(next);
    try {
      sessionStorage.setItem(ORDERS_KEY, JSON.stringify(next));
      if (successNotice) say(successNotice);
    } catch {
      warn('Tarayıcı kaydı kapalı; siparişin yalnızca bu sayfa açıkken korunur.');
    }
  };
  const checkoutAttempt = useRef({ id: '', signature: '' });
  const completeOrder = async (selection: CheckoutSelection) => {
    const rows = validateCart(cart, products);
    if (!rows.length) return '';
    const order: DemoOrder = {
      id: 'DEMO-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      date: new Date().toISOString(),
      rows,
      status: 'received',
      deliveryAddress: snapshotAddress(selection.deliveryAddress),
      billingAddress: selection.billingAddress.slice(0, 800),
      rate: selection.rate,
      coupon: office
        ? selection.coupon
        : previewTotals(rows, products, selection.coupon, selection.rate).coupon,
      paymentMethod: paymentMethods.includes(selection.paymentMethod)
        ? selection.paymentMethod
        : 'Kredi Kartı',
    };
    if (office) {
      const signature = JSON.stringify([rows, selection]);
      if (checkoutAttempt.current.signature === signature) order.id = checkoutAttempt.current.id;
      else checkoutAttempt.current = { signature, id: order.id };
      const placed = (await storeAction('checkout', {
        key: order.id,
        rows,
        coupon: selection.coupon,
        total: selection.total,
        delivery: order.deliveryAddress,
        billing: order.billingAddress,
        note: selection.note,
        paymentMethod: order.paymentMethod,
        source: trafficSource(),
      })) as DemoOrder;
      checkoutAttempt.current = { id: '', signature: '' };
      setOrders((old) => [placed, ...old.filter((item) => item.id !== placed.id)]);
      setCart([]);
      return placed.id;
    }
    saveOrders([order, ...orders].slice(0, 50));
    setCart([]);
    return order.id;
  };
  /* Cards keep the same handlers between renders, so these read the current values from here. */
  const latest = useRef({ view, active, favorites });
  latest.current = { view, active, favorites };
  const navigate = useCallback((next: View, cat = 'Tümü', product?: Product, shade?: string) => {
    setView(next);
    setCategory(cat);
    setMenuOpen(false);
    setQuery('');
    setSearchOpen(false);
    setSize('');
    setSizeError(false);
    setSizeNote('');
    setFilters(emptyFilters);
    setVisibleCount(12);
    setRelatedCount(12);
    setFiltersOpen(false);
    const first = product?.colors[0].name;
    const chosen = product?.colors.find((c) => c.name === shade)?.name || first;
    if (product) {
      const { view, active } = latest.current;
      recordEvent({
        type: 'view',
        product: product.id,
        ...(view === 'product' && active.id !== product.id ? { from: active.id } : {}),
      });
      setActive(product);
      setColor(chosen!);
      setPhoto(0);
    }
    if (next === 'collection') recordEvent({ type: 'category', value: cat });
    const params = new URLSearchParams();
    if (next === 'collection') params.set('kategori', cat);
    if (next === 'product' && product) {
      params.set('urun', product.id);
      if (chosen && chosen !== first) params.set('renk', chosen);
    }
    if (next === 'favorites') params.set('favoriler', '1');
    history.pushState({}, '', sitePath(params.size ? `/?${params}` : '/'));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  const openProduct = useCallback(
    (product: Product, shade?: string) => navigate('product', 'Tümü', product, shade),
    [navigate],
  );
  const chooseColor = (name: string) => {
    setColor(name);
    setPhoto(0);
    /* The size stays chosen. It is cleared only when this color is not made in it. */
    const made = colorSizes(active, name).includes(size);
    if (size && !made) setSize('');
    setSizeNote(
      !size || available(size, name)
        ? ''
        : made
          ? `${size} beden ${name} renginde tükendi. Başka bir beden veya renk seçebilirsin.`
          : `${size} beden ${name} renginde yok. Başka bir beden seç.`,
    );
    setSizeError(false);
    const params = new URLSearchParams({ urun: active.id });
    if (name !== active.colors[0].name) params.set('renk', name);
    history.replaceState({}, '', sitePath(`/?${params}`));
  };
  const toggleFavorite = useCallback((id: string, shade?: string) => {
    const { favorites } = latest.current;
    const added = !favorites.includes(id);
    recordEvent({ type: added ? 'favorite' : 'unfavorite', product: id, color: shade });
    setFavoriteColors(({ [id]: _, ...rest }) => (added && shade ? { ...rest, [id]: shade } : rest));
    setFavorites((previous) =>
      previous.includes(id) ? previous.filter((x) => x !== id) : [...previous, id],
    );
  }, []);
  const searchProducts = (value: string) => {
    setQuery(value);
    setView('collection');
    setCategory('Tümü');
    setFilters(emptyFilters);
    setVisibleCount(12);
    const params = new URLSearchParams({ kategori: 'Tümü' });
    if (value) params.set('q', value);
    history.replaceState({}, '', sitePath(`/?${params}`));
  };
  const addToCart = () => {
    if (!size) {
      setSizeError(true);
      return;
    }
    const variant = { id: active.id, size, color };
    const existing = cart.find((row) => cartRowKey(row) === cartRowKey(variant));
    if (office && (existing?.quantity || 0) >= available(size)) {
      warn('Seçilen beden ve renk için yeterli stok yok.');
      return;
    }
    if (existing && existing.quantity >= 10) {
      warn('Bir üründen en fazla 10 adet ekleyebilirsin.');
      return;
    }
    track('cart', active.id, { color, size });
    setCart((previous) =>
      existing
        ? previous.map((row) =>
            cartRowKey(row) === cartRowKey(variant) ? { ...row, quantity: row.quantity + 1 } : row,
          )
        : [...previous, { ...variant, quantity: 1 }],
    );

    setCartOpen(true);
  };
  let shown: Product[] = filterCatalog(
    products.filter((p) => view !== 'favorites' || favorites.includes(p.id)),
    { category, query, ...filters },
  );
  const filterCount =
    Number(filters.size !== 'Tümü') +
    Number(filters.color !== 'Tümü') +
    Number(!!filters.min || !!filters.max) +
    Number(filters.sale);
  if (sort === 'low') shown = [...shown].sort((a, b) => a.price - b.price);
  if (sort === 'high') shown = [...shown].sort((a, b) => b.price - a.price);
  if (sort === 'new')
    shown = [...shown].sort((a, b) => Number(b.tag === 'YENİ') - Number(a.tag === 'YENİ'));
  const resultCount = shown.length;
  useEffect(() => {
    if (view !== 'collection' || query.trim().length < 2) return;
    const timer = setTimeout(
      () => recordEvent({ type: 'search', value: query.trim(), results: resultCount }),
      1200,
    );
    return () => clearTimeout(timer);
  }, [query, view, resultCount]);
  const filterText = [
    filters.size !== 'Tümü' && `Beden: ${filters.size}`,
    filters.color !== 'Tümü' && `Renk: ${filters.color}`,
    (filters.min || filters.max) && `Fiyat: ${filters.min || 0}-${filters.max || ''}`,
    filters.sale && 'İndirimli',
  ]
    .filter(Boolean)
    .join(' | ');
  useEffect(() => {
    if (!filterText) return;
    const timer = setTimeout(() => {
      for (const value of filterText.split(' | ')) recordEvent({ type: 'filter', value });
    }, 1200);
    return () => clearTimeout(timer);
  }, [filterText]);
  const total = cartTotal(cart, products);
  const count = cart.reduce((sum, row) => sum + row.quantity, 0);

  const related = useMemo(
    () =>
      products
        .filter((p) => p.id !== active.id)
        .sort(
          (a, b) => Number(b.category === active.category) - Number(a.category === active.category),
        ),
    // The product list is replaced in place, so its version marks a change.
    [active, catalogue],
  );

  const arrivals = useMemo(
    () =>
      arrivalCategories.flatMap((name) => products.filter((p) => p.category === name).slice(-1)),
    [catalogue],
  );
  const photos: string[] = colorPhotos(active, color);

  const card = (product: Product, index: number) => (
    <ProductCard
      key={product.id}
      product={product}
      index={index}
      favorite={favorites.includes(product.id)}
      color={
        view === 'favorites'
          ? favoriteColors[product.id]
          : view === 'collection' && filters.color !== 'Tümü'
            ? filters.color
            : undefined
      }
      onOpen={openProduct}
      onToggleFavorite={toggleFavorite}
    />
  );

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main">
        İçeriğe geç
      </a>
      <div className="announcement">
        <span>Modern Original Style ' Stand Out</span>
        <a
          href={sitePath(`/?kategori=${encodeURIComponent('Yeni Gelenler')}`)}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigate('collection', 'Yeni Gelenler');
          }}
        >
          Yeni sezonu keşfet <ArrowRight size={13} />
        </a>
      </div>
      <header className="header">
        <div className="header-main wrap">
          <button
            className="icon-button mobile-menu"
            aria-label={menuOpen ? 'Menüyü kapat' : 'Menüyü aç'}
            aria-expanded={menuOpen}
            aria-controls="store-navigation"
            onClick={() => {
              setMenuOpen(!menuOpen);
              setSearchOpen(false);
            }}
          >
            {menuOpen ? <X /> : <Menu />}
          </button>
          <a
            className="brand"
            href={sitePath('/')}
            onClick={(e) => {
              e.preventDefault();
              navigate('home');
            }}
            aria-label="mos’so ana sayfa"
          >
            <span className="brand-wordmark">mos’so</span>
            <span className="brand-tagline">Modern Original Style ' Stand Out</span>
          </a>
          <form
            className="search desktop-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              searchProducts(query);
            }}
          >
            <Search size={18} />
            <input
              aria-label="Ürün ara"
              placeholder="Bugün ne giymek istersin?"
              value={query}
              onChange={(e) => searchProducts(e.target.value)}
            />
            <span>Keşfet</span>
          </form>
          <div className="header-actions">
            <button
              className="icon-button mobile-search"
              aria-label={searchOpen ? 'Aramayı kapat' : 'Aramayı aç'}
              aria-expanded={searchOpen}
              aria-controls="mobile-product-search"
              onClick={() => {
                setSearchOpen(!searchOpen);
                setMenuOpen(false);
              }}
            >
              <Search />
            </button>
            <ProfileMenu
              signedIn={signedIn}
              onNavigate={navigateAccount}
              onLogout={logoutPreview}
            />
            <button
              className="icon-button"
              aria-label={`Favorilerim (${favorites.length})`}
              onClick={() => navigate('favorites')}
            >
              <Heart />
              <span className="action-label">Favorilerim</span>
              {favorites.length > 0 && <b className="count">{favorites.length}</b>}
            </button>
            <button
              className="icon-button"
              aria-label={`Sepetim (${count})`}
              onClick={() => {
                setCartOpen(true);
              }}
            >
              <ShoppingBag />
              <span className="action-label">Sepetim</span>
              <b className="count">{count}</b>
            </button>
          </div>
        </div>
        {searchOpen && (
          <form
            id="mobile-product-search"
            className="search mobile-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              searchProducts(query);
              setSearchOpen(false);
            }}
          >
            <Search size={18} />
            <input
              autoFocus
              aria-label="Mobil ürün ara"
              placeholder="Ürün ara…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit">Ara</button>
          </form>
        )}
        {(view !== 'checkout' || checkoutFinished) && (
          <nav
            id="store-navigation"
            className={`navigation ${menuOpen ? 'open' : ''}`}
            aria-label="Ana menü"
          >
            <div className="wrap nav-inner">
              {navigationCategories.map((cat) => (
                <button
                  key={cat}
                  className={
                    (view === 'collection' && categoryPath(category).includes(cat)) ||
                    (view === 'product' && categoryPath(active.category).includes(cat))
                      ? 'active'
                      : ''
                  }
                  onClick={() => navigate('collection', cat)}
                >
                  {cat}
                  {cat === 'Yeni Gelenler' && <span className="nav-dot" />}
                </button>
              ))}
              <button onClick={() => navigate('collection')}>Tüm Koleksiyon</button>
              <span className="nav-note">Senin stilin. Senin mos’so’n.</span>
            </div>
          </nav>
        )}
      </header>
      <main id="main">
        {view === 'checkout' && loaded && (
          <CheckoutPage
            onCompletionChange={setCheckoutFinished}
            onCartChange={(rows) => {
              const next = validateCart(rows, products);
              for (const r of next)
                if (r.quantity > (cart.find((x) => cartRowKey(x) === cartRowKey(r))?.quantity || 0))
                  track('cart', r.id, { color: r.color, size: r.size });
              for (const r of cart)
                if (!next.some((x) => cartRowKey(x) === cartRowKey(r)))
                  track('uncart', r.id, { color: r.color, size: r.size });
              setCart(next);
            }}
            addresses={addresses}
            setAddresses={saveAddresses}
            cart={cart}
            signedIn={signedIn}
            onLogin={() => {
              pendingCheckout.current = true;
              navigateAccount('Giriş yap / Kayıt ol');
            }}
            onBack={() => navigate('collection')}
            onComplete={completeOrder}
            onOrders={() => navigateAccount('Siparişlerim')}
          />
        )}
        {view === 'account' && loaded && (
          <AccountPanel
            onSaveContact={saveContact}
            profile={account.profile}
            preferences={account.preferences}
            onSaveProfile={(profile) => saveAccount({ ...account, profile })}
            onSavePreferences={(preferences) => saveAccount({ ...account, preferences })}
            addresses={addresses}
            setAddresses={saveAddresses}
            key={signedIn ? 'signed-in' : 'guest'}
            orders={orders}
            loading={office && signedIn && !accountReady}
            onCancelOrder={async (id, items) => {
              const order = orders.find((order) => order.id === id);
              if (!order) return;
              let updated;
              try {
                updated =
                  office && !order.example
                    ? await storeAction('cancel', { id, items })
                    : (cancelOrder(order, items) as DemoOrder);
              } catch (problem) {
                warn(problem instanceof Error ? problem.message : 'İptal kaydedilemedi.');
                return;
              }
              if (updated === order) return;
              saveOrders(
                orders.map((order) => (order.id === id ? updated : order)),
                'Seçtiğin ürünler iptal edildi.',
              );
            }}
            onReturnOrder={async (id, selection) => {
              const order = orders.find((order) => order.id === id);
              if (!order) return;
              let updated;
              try {
                updated =
                  office && !order.example
                    ? await storeAction('return', { id, selection })
                    : (requestOrderReturn(order, selection) as DemoOrder);
              } catch (problem) {
                warn(problem instanceof Error ? problem.message : 'Talep kaydedilemedi.');
                return;
              }
              if (updated === order) return;
              saveOrders(
                orders.map((order) => (order.id === id ? updated : order)),
                'İade talebin alındı.',
              );
            }}
            onExampleOrders={() =>
              saveOrders(
                [
                  ...orders,
                  ...exampleOrders().filter(
                    (sample) => !orders.some((order) => order.id === sample.id),
                  ),
                ].slice(0, 50),
              )
            }
            section={accountSection}
            signedIn={signedIn}
            onLogin={loginPreview}
            onAuth={office ? authenticate : undefined}
            onSection={navigateAccount}
            onClose={() => navigate('home')}
          />
        )}
        {view === 'home' && (
          <>
            <section className="hero hero-street-campaign">
              <picture>
                <source
                  media="(max-width: 760px)"
                  srcSet={sitePath('/images/mosso-street-mobile.webp')}
                />
                <img
                  className="hero-photo"
                  src={sitePath(hero)}
                  alt="Kafe sokağında krem trenç ve kırmızı ceketle yürüyen iki arkadaş"
                  fetchPriority="high"
                />
              </picture>
              <div className="hero-copy">
                <motion.div
                  initial={{ opacity: 0, transform: 'translateY(18px)' }}
                  animate={{ opacity: 1, transform: 'translateY(0px)' }}
                  transition={calm({ duration: 0.65 })}
                >
                  <p className="eyebrow">YENİ SEZON / MOS’SO</p>
                  <h1>
                    Hayatın içinde.
                    <br />
                    Kendin gibi.
                  </h1>
                  <button className="primary" onClick={() => navigate('collection')}>
                    Koleksiyonu keşfet <ArrowRight size={19} />
                  </button>
                </motion.div>
              </div>
            </section>
            <div className="brand-strip wrap">
              <span>
                <Sparkles size={17} /> Yeni sezon, yeni favoriler
              </span>
              <span>Günlükten özel günlere</span>
              <span>Her tarza bir yer var</span>
            </div>
            <section className="street-editorials wrap" aria-label="Mos’so stil hikâyeleri">
              {[
                {
                  image: '/images/mosso-stone-knit.webp',
                  name: 'Yumuşak bir başlangıç.',
                  label: 'ŞEHRİN SAKİN TARAFI',
                  category: 'Üst Giyim',
                  alt: 'Taş sokakta krem ajurlu triko ve ekru jean ile kadın',
                },
                {
                  image: '/images/mosso-coast-shirt.webp',
                  name: 'Biraz özgürlük.',
                  label: 'GÜNÜN RİTMİNDE',
                  category: 'Gömlek',
                  alt: 'Sahil yolunda pembe gömlek ve beyaz şort ile kadın',
                },
              ].map((story, index) => (
                <motion.button
                  key={story.image}
                  className="street-editorial"
                  onClick={() => navigate('collection', story.category)}
                  initial={{ opacity: 0, transform: 'translateY(12px)' }}
                  whileInView={{ opacity: 1, transform: 'translateY(0px)' }}
                  viewport={{ once: true, amount: 0.15 }}
                  transition={calm({
                    type: 'tween',
                    duration: 0.8,
                    delay: index * 0.08,
                    ease: [0.22, 1, 0.36, 1],
                  })}
                >
                  <div className="street-editorial-photo">
                    <img
                      src={sitePath(story.image)}
                      alt={story.alt}
                      width={1122}
                      height={1402}
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <span className="street-editorial-copy">
                    <span>
                      <small>{story.label}</small>
                      <strong>{story.name}</strong>
                    </span>
                    <span className="editorial-link">
                      Keşfet <ArrowUpRight size={18} />
                    </span>
                  </span>
                </motion.button>
              ))}
            </section>
            <section className="section wrap">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">KENDİ TARZINI BUL</p>
                  <h2>Bugün senin stilin hangisi?</h2>
                </div>
                <button className="text-link" onClick={() => navigate('collection')}>
                  Tümünü keşfet <ArrowUpRight size={18} />
                </button>
              </div>
              <div className="category-grid">
                {[
                  {
                    name: 'Tesettür',
                    image: '/images/catalog/lila-tunik/lila-front.webp',
                    sub: 'Rahat, zarif, sen.',
                  },
                  {
                    name: 'Üst Giyim',
                    image: '/images/catalog/basic-crop/ekru-front.webp',
                    sub: 'Günün ritmine uy.',
                  },
                  {
                    name: 'Elbise',
                    image: '/images/catalog/bordo-elbise/bordo-front.webp',
                    sub: 'Tek parça, çok sen.',
                  },
                  {
                    name: 'Alt Giyim',
                    image: '/images/catalog/wide-leg-jean/indigo-front.webp',
                    sub: 'Her kombinin favorisi.',
                  },
                ].map((c) => (
                  <button
                    className="category-card"
                    key={c.name}
                    onClick={() => navigate('collection', c.name)}
                  >
                    <img src={sitePath(c.image)} alt={c.name} loading="lazy" decoding="async" />
                    <span className="category-copy">
                      <span>
                        <strong>{c.name}</strong>
                        <small>{c.sub}</small>
                      </span>
                      <span className="round-arrow">
                        <ArrowUpRight size={21} />
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <div className="extra-categories wrap" aria-label="Diğer kategoriler">
              {[
                'Crop',
                'Askılı Üst',
                'Bluz',
                'Şort',
                'Kot Ceket',
                'Kaban',
                'Deri Ceket',
                'Şal & Eşarp',
              ].map((cat) => (
                <button key={cat} onClick={() => navigate('collection', cat)}>
                  {cat}
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
            <section className="section wrap arrivals">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">GARDIROBUNA TAZE BİR DOKUNUŞ</p>
                  <h2>Yeni favorilerin burada.</h2>
                </div>
                <button className="text-link" onClick={() => navigate('collection')}>
                  Koleksiyonu gör <ArrowRight size={18} />
                </button>
              </div>
              <div className="product-grid">{arrivals.map(card)}</div>
              <div className="arrivals-collection-link">
                <button onClick={() => navigate('collection', 'Tümü')}>
                  Tüm koleksiyonu keşfet <ArrowRight size={18} />
                </button>
              </div>
            </section>
            <section className="brand-story wrap">
              <span className="story-label">MOS’SO’NUN DÜNYASI</span>
              <h2>
                Bir kalıba değil,
                <br />
                <em>kendine sığ.</em>
              </h2>
              <div>
                <p>
                  İster en sevdiğin jean, ister uçuşan bir elbise.
                  <br />
                  Seni iyi hissettiren neyse, stilin o.
                </p>
                <button className="text-link" onClick={() => navigate('collection')}>
                  Kendi kombinini keşfet <ArrowUpRight size={18} />
                </button>
              </div>
            </section>
          </>
        )}
        {(view === 'collection' || view === 'favorites') && (
          <section className="collection wrap">
            <div className="breadcrumb">
              <button onClick={() => navigate('home')}>Ana sayfa</button>
              {(view === 'favorites' ? ['Favorilerim'] : categoryPath(category)).map(
                (cat, index, path) => (
                  <Fragment key={cat}>
                    <ChevronRight size={13} />
                    {index < path.length - 1 ? (
                      <button onClick={() => navigate('collection', cat)}>{cat}</button>
                    ) : (
                      <span>{cat === 'Tümü' ? 'Koleksiyon' : cat}</span>
                    )}
                  </Fragment>
                ),
              )}
            </div>
            <div className="collection-title">
              <div>
                <p className="eyebrow">SENİN SEÇİMLERİN, SENİN TARZIN</p>
                <h1>
                  {view === 'favorites'
                    ? 'Favorilerim'
                    : query
                      ? 'Arama sonuçları'
                      : category === 'Tümü'
                        ? 'Tüm koleksiyon'
                        : category}
                </h1>
              </div>
              <span>{shown.length} ürün</span>
            </div>
            {view === 'collection' && !query && categoryNavigation(category).length > 0 && (
              <nav className="category-tabs" aria-label="Kategori seçenekleri">
                {categoryNavigation(category).map((cat) => (
                  <button
                    className={category === cat ? 'active' : ''}
                    key={cat}
                    onClick={() => navigate('collection', cat)}
                  >
                    {cat === categoryPath(category)[0] &&
                    category !== 'Tümü' &&
                    category !== 'Yeni Gelenler'
                      ? `Tüm ${cat}`
                      : cat}
                  </button>
                ))}
              </nav>
            )}
            <div className="collection-toolbar">
              <button
                className={filtersOpen ? 'filter-button active' : 'filter-button'}
                onClick={() => setFiltersOpen(!filtersOpen)}
                aria-expanded={filtersOpen}
              >
                <SlidersHorizontal size={16} /> Filtrele {filterCount > 0 && `(${filterCount})`}
              </button>
              <span className="query-label">{query && `“${query}” için`}</span>
              <label className="sort-label">
                Sırala:{' '}
                <select
                  value={sort}
                  aria-label="Ürünleri sırala"
                  onChange={(e) => setSort(e.target.value)}
                >
                  <option value="featured">Önerilen</option>
                  <option value="new">En yeniler</option>
                  <option value="low">Fiyat: artan</option>
                  <option value="high">Fiyat: azalan</option>
                </select>
              </label>
            </div>
            {filterCount > 0 && (
              <div className="active-filters" aria-label="Seçili filtreler">
                {filters.size !== 'Tümü' && (
                  <button onClick={() => setFilters({ ...filters, size: 'Tümü' })}>
                    Beden: {filters.size} <X size={13} />
                  </button>
                )}
                {filters.color !== 'Tümü' && (
                  <button onClick={() => setFilters({ ...filters, color: 'Tümü' })}>
                    Renk: {filters.color} <X size={13} />
                  </button>
                )}
                {(filters.min || filters.max) && (
                  <button onClick={() => setFilters({ ...filters, min: '', max: '' })}>
                    {filters.min || '0'}–{filters.max || '∞'} ₺ <X size={13} />
                  </button>
                )}
                {filters.sale && (
                  <button onClick={() => setFilters({ ...filters, sale: false })}>
                    İndirimli <X size={13} />
                  </button>
                )}
                <button className="clear-filters" onClick={() => setFilters(emptyFilters)}>
                  Tümünü temizle
                </button>
              </div>
            )}
            {shown.length ? (
              <>
                <div className="product-grid">{shown.slice(0, visibleCount).map(card)}</div>
                {shown.length > visibleCount && (
                  <div className="load-more">
                    <p>
                      {shown.length} ürünün {visibleCount} tanesini görüyorsun.
                    </p>
                    <button
                      className="secondary"
                      onClick={() => setVisibleCount(visibleCount + 12)}
                    >
                      Daha fazla ürün göster <Plus size={17} />
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="empty-state">
                <Heart size={36} />
                <h2>
                  {view === 'favorites'
                    ? 'Favorilerin seni bekliyor.'
                    : 'Aradığın ürünü bulamadık.'}
                </h2>
                <p>
                  {view === 'favorites'
                    ? 'Beğendiğin ürünlerin kalbine dokun, burada bir araya gelsinler.'
                    : 'Başka bir kelime dene veya filtreleri temizle.'}
                </p>
                <button className="primary" onClick={() => navigate('collection')}>
                  Koleksiyonu keşfet <ArrowRight size={17} />
                </button>
              </div>
            )}
          </section>
        )}
        {view === 'product' && (
          <section className="detail wrap">
            <div className="breadcrumb">
              <button onClick={() => navigate('home')}>Ana sayfa</button>
              {categoryPath(active.category).map((cat) => (
                <Fragment key={cat}>
                  <ChevronRight size={13} />
                  <button onClick={() => navigate('collection', cat)}>{cat}</button>
                </Fragment>
              ))}
              <ChevronRight size={13} />
              <span>{active.name}</span>
            </div>
            <div className="detail-grid">
              <div className="detail-image">
                <img
                  key={photos[photo] || photos[0]}
                  src={sitePath(photos[photo] || photos[0])}
                  alt={`${active.name}, ${color}`}
                />
                {photos.length > 1 && (
                  <div className="detail-gallery" role="group" aria-label="Ürün fotoğrafları">
                    <button
                      type="button"
                      aria-label="Önceki fotoğraf"
                      onClick={() => setPhoto((photo + photos.length - 1) % photos.length)}
                    >
                      <ArrowLeft size={18} />
                    </button>
                    <span aria-live="polite">
                      {photo + 1} / {photos.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Sonraki fotoğraf"
                      onClick={() => setPhoto((photo + 1) % photos.length)}
                    >
                      <ArrowRight size={18} />
                    </button>
                  </div>
                )}
                {active.tag && <span className="tag">{active.tag}</span>}
              </div>
              <div className="detail-info">
                <p className="eyebrow">MOS’SO / {active.category.toLocaleUpperCase('tr')}</p>
                <h1>{active.name}</h1>
                <div className="detail-price">
                  {money(active.price)} {active.oldPrice && <del>{money(active.oldPrice)}</del>}
                </div>
                <p className="detail-description">{active.description}</p>
                <ColorSelector colors={active.colors} value={color} onChange={chooseColor} />
                <div className="size-heading">
                  <strong>Beden seç</strong>
                  <span>{size || 'Henüz seçilmedi'}</span>
                </div>
                <div className="sizes">
                  {active.sizes.map((s) => (
                    <button
                      className={size === s ? 'selected' : ''}
                      aria-pressed={size === s}
                      disabled={!available(s)}
                      style={
                        !available(s) ? { opacity: 0.4, textDecoration: 'line-through' } : undefined
                      }
                      title={
                        !colorSizes(active, color).includes(s)
                          ? 'Bu renkte yok'
                          : !available(s)
                            ? 'Tükendi'
                            : undefined
                      }
                      key={s}
                      onClick={() => {
                        setSize(s);
                        setSizeError(false);
                        setSizeNote('');
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {sizeNote && (
                  <p className="field-error" role="status">
                    {sizeNote}
                  </p>
                )}
                {sizeError && (
                  <p className="field-error" role="alert">
                    Sepete eklemek için bir beden seçmelisin.
                  </p>
                )}
                <div className="buy-actions">
                  <button
                    className="primary"
                    disabled={!!size && !available(size)}
                    onClick={addToCart}
                  >
                    {size && !available(size) ? 'Tükendi' : 'Sepete ekle'} <ShoppingBag size={19} />
                  </button>
                  <button
                    className={`favorite-detail ${favorites.includes(active.id) ? 'selected' : ''}`}
                    aria-label="Ürünü favorilere ekle veya çıkar"
                    aria-pressed={favorites.includes(active.id)}
                    onClick={() => toggleFavorite(active.id, color)}
                  >
                    <Heart
                      fill={favorites.includes(active.id) ? 'currentColor' : 'none'}
                      size={21}
                    />
                  </button>
                </div>
                <details>
                  <summary>
                    Ürün hakkında <Plus size={17} />
                  </summary>
                  <p>{active.description}</p>
                </details>
                <details>
                  <summary>
                    Teslimat ve iade <Plus size={17} />
                  </summary>
                  <p>
                    Sipariş durumunu hesabından takip edebilir, iade talebini Siparişlerim
                    bölümünden oluşturabilirsin. Soruların için mağazamızla iletişime geç.
                  </p>
                </details>
              </div>
            </div>
            <div className="section-heading related-heading">
              <h2>Bunları da sevebilirsin.</h2>
              <button className="text-link" onClick={() => navigate('collection')}>
                Tüm ürünler <ArrowRight size={18} />
              </button>
            </div>
            <div className="product-grid related">{related.slice(0, relatedCount).map(card)}</div>
            <div className="related-more" ref={relatedEnd}>
              <p role="status">
                {Math.min(relatedCount, products.length - 1)} / {products.length - 1} ürün
                gösteriliyor
              </p>
              {relatedCount < products.length - 1 ? (
                <button
                  className="text-link"
                  onClick={() =>
                    setRelatedCount((count) => Math.min(count + 8, products.length - 1))
                  }
                >
                  Daha fazla ürün keşfet <Plus size={17} />
                </button>
              ) : (
                <span>Koleksiyondaki tüm parçaları gördün.</span>
              )}
            </div>
          </section>
        )}
      </main>
      {(view !== 'checkout' || checkoutFinished) && (
        <>
          <StoreFooter
            category={(cat) => navigate('collection', cat)}
            home={() => navigate('home')}
            favorites={() => navigate('favorites')}
            cart={() => {
              setCartOpen(true);
            }}
            privacy={office ? () => setPrivacy(true) : undefined}
          />
        </>
      )}
      {privacy && (
        <PrivacyPreferences
          prefs={prefs}
          sample={sample}
          onClose={() => setPrivacy(false)}
          onSave={async (p) => {
            await storeAction('prefs', p);
            setPrefs(p);
            setAccount((old) => ({
              ...old,
              preferences: {
                ...old.preferences,
                analysis: p.analysis,
                email: p.emailOpt,
                sms: p.smsOpt,
              },
            }));
            allowEvents(p.analysis);
            setPrivacy(false);
            say('İzinler kaydedildi.');
          }}
        />
      )}
      {view !== 'checkout' && !cartOpen && !menuOpen && !filtersOpen && !searchOpen && (
        <SupportWidget contact={signedIn ? supportContact : null} />
      )}
      <CatalogFilters
        open={filtersOpen}
        close={() => setFiltersOpen(false)}
        filters={filters}
        update={(next) => {
          setFilters(next);
          setVisibleCount(12);
        }}
        count={shown.length}
      />
      <dialog
        ref={dialogRef}
        className="cart-dialog"
        onCancel={() => setCartOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setCartOpen(false);
        }}
        aria-labelledby="cart-title"
      >
        <div className="cart-inner">
          <div className="cart-heading">
            <h2 id="cart-title">
              Sepetim <span>({count})</span>
            </h2>
            <button
              ref={closeRef}
              className="icon-button"
              aria-label="Sepeti kapat"
              onClick={() => setCartOpen(false)}
            >
              <X />
            </button>
          </div>
          {cart.length === 0 ? (
            <div className="empty-state">
              <ShoppingBag size={42} />
              <h3>Güzel seçimlere yer var.</h3>
              <p>Beğendiğin parçaları sepetine ekle.</p>
              <button
                className="primary"
                onClick={() => {
                  setCartOpen(false);
                  navigate('collection');
                }}
              >
                Alışverişe başla <ArrowRight size={17} />
              </button>
            </div>
          ) : (
            <>
              <div className="cart-items">
                {cart.map((row) => {
                  const product = products.find((p) => p.id === row.id)!;
                  return (
                    <article className="cart-item" key={cartRowKey(row)}>
                      <img src={sitePath(colorPhoto(product, row.color))} alt={product.name} />
                      <div>
                        <h3>{product.name}</h3>
                        <p>
                          {row.color || product.colors[0].name} / {row.size}
                        </p>
                        <strong>{money(product.price)}</strong>
                        <div className="quantity">
                          <button
                            aria-label={`${product.name} adedini azalt`}
                            disabled={row.quantity === 1}
                            onClick={() =>
                              setCart(
                                cart.map((r) =>
                                  r === row ? { ...r, quantity: r.quantity - 1 } : r,
                                ),
                              )
                            }
                          >
                            <Minus size={14} />
                          </button>
                          <span>{row.quantity}</span>
                          <button
                            aria-label={`${product.name} adedini artır`}
                            disabled={row.quantity >= 10}
                            onClick={() =>
                              setCart(
                                cart.map((r) =>
                                  r === row ? { ...r, quantity: r.quantity + 1 } : r,
                                ),
                              )
                            }
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                      <button
                        className="remove-item"
                        aria-label={`${product.name} sepetten kaldır`}
                        onClick={() => setCart(cart.filter((r) => r !== row))}
                      >
                        <Trash2 size={17} />
                      </button>
                    </article>
                  );
                })}
              </div>
              <div className="cart-summary">
                <div>
                  <span>Ara toplam</span>
                  <strong>{money(total)}</strong>
                </div>
                <p>KDV dahil</p>
                <button className="primary" onClick={startCheckout}>
                  Ödeme adımlarına geç <ArrowRight size={18} />
                </button>
                <button className="text-link continue-shopping" onClick={() => setCartOpen(false)}>
                  Alışverişe devam et
                </button>
              </div>
            </>
          )}
        </div>
      </dialog>
      <AnimatePresence>
        {notice && (
          <motion.div
            className={`toast${noticeProblem ? ' toast-problem' : ''}`}
            role={noticeProblem ? 'alert' : 'status'}
            initial={{ opacity: 0, transform: 'translateY(20px)' }}
            animate={{ opacity: 1, transform: 'translateY(0px)' }}
            exit={{ opacity: 0 }}
            transition={calm({})}
          >
            {noticeProblem ? <CircleAlert size={18} /> : <Check size={18} />}
            {notice}
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
