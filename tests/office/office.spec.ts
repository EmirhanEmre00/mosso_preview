import { test, expect, type Page } from '@playwright/test';

const password = 'Ornek-Panel-2026!';
async function signIn(page: Page, name = 'yonetici') {
  await page.goto('/admin/');
  await page.getByLabel('E-posta').fill(`${name}@example.com`);
  await page.getByLabel('Şifre').fill(password);
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByRole('navigation', { name: 'Yönetim menüsü' })).toBeVisible();
}
const ask = (page: Page, action: string, data: object = {}) =>
  page.evaluate(
    async ([name, body]) => {
      const response = await fetch('/office-api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(body as object), action: name }),
      });
      return { status: response.status, body: await response.json() };
    },
    [action, data] as const,
  );
async function open(page: Page, to: string) {
  await page.evaluate((hash) => (location.hash = '#/' + hash), to);
  await page.waitForTimeout(150);
  await expect(page.locator('.office .skeleton')).toHaveCount(0, { timeout: 25_000 });
}

test('a shop order travels through stock, packing, shipping and return', async ({ browser }) => {
  const shop = await (await browser.newContext()).newPage();
  const office = await (await browser.newContext()).newPage();
  await signIn(office);
  const stock = async () => {
    const { body } = await ask(office, 'stock.table');
    return body.rows.find(
      (row: { product_id: string; color: string; size: string }) =>
        row.product_id === 'lila-tunik' && row.color === 'Lila' && row.size === 'M',
    );
  };
  const before = await stock();

  await shop.goto('/hesabim/');
  await shop.getByRole('button', { name: 'Kayıt ol' }).first().click();
  await shop.locator('input[name=name]').fill('Deneme');
  await shop.locator('input[name=surname]').fill('Müşteri');
  await shop.getByRole('textbox', { name: 'Telefon' }).fill('5320000000');
  await shop.locator('input[name=email]').fill(`deneme${Date.now()}@example.com`);
  await shop.locator('input[name=password]').fill('Deneme-Parola-2026');
  await shop.locator('input[name=password2]').fill('Deneme-Parola-2026');
  await shop.locator('.account-page button[type=submit]').click();
  await expect(shop.getByRole('navigation', { name: 'Hesap bölümleri' })).toBeVisible();
  await shop.goto('/?urun=lila-tunik');
  await shop.getByRole('button', { name: 'Lila', exact: true }).first().click();
  await shop.getByRole('button', { name: 'M', exact: true }).click();
  await shop.getByRole('button', { name: 'Sepete ekle', exact: true }).click();
  await shop.getByRole('button', { name: 'Ödeme adımlarına geç' }).click();
  await shop.getByLabel('Adres başlığı', { exact: true }).fill('Ev');
  await shop.getByLabel('Ad soyad', { exact: true }).fill('Deneme Müşteri');
  await shop.getByLabel('Telefon', { exact: true }).fill('05320000000');
  await shop.getByRole('combobox', { name: 'İl', exact: true }).selectOption('Sakarya');
  await shop.getByRole('combobox', { name: 'İlçe', exact: true }).selectOption('Serdivan');
  await shop.getByRole('combobox', { name: 'Mahalle', exact: true }).selectOption('Kemalpaşa');
  await shop.getByRole('textbox', { name: 'Açık adres', exact: true }).fill('Deneme Sokak 1');
  await shop.getByRole('button', { name: 'Adresi kaydet ve seç' }).click();
  await shop.getByRole('radio', { name: 'iyzico', exact: true }).check();
  await shop.locator('#checkout-agreement').check();
  const placed = shop.waitForResponse(
    (response) => !!response.request().postData()?.includes('"checkout"') && response.ok(),
  );
  await shop.getByRole('button', { name: 'Ödeme yap', exact: true }).click();
  await placed;

  const newest = await ask(office, 'orders.list', { size: 1 });
  const order = newest.body.rows[0];
  expect(order.customer).toBe('Deneme Müşteri');
  expect((await stock()).reserved).toBe(before.reserved + 1);

  await open(office, `orders/${order.id}`);
  for (const step of ['Hazırlanacaklara al', 'Hazırlamaya başla', 'Kargoya hazır'])
    await office.getByRole('button', { name: step, exact: true }).click();
  await office.getByRole('button', { name: 'Kargoya ver', exact: true }).click();
  const ship = office.getByRole('dialog');
  await ship.getByLabel('Kargo firması').selectOption({ index: 1 });
  await ship.getByLabel(`${order.id} takip numarası`).fill(`DENEME${order.id}`);
  await ship.getByRole('button', { name: 'Kargoya ver' }).click();
  await expect(ship).toBeHidden();
  const shipped = await stock();
  expect([shipped.on_hand, shipped.reserved]).toEqual([before.on_hand - 1, before.reserved]);

  await office.getByRole('button', { name: 'Yazdır', exact: true }).click();
  const paper = office.getByRole('dialog');
  await paper.getByLabel('Baskı').selectOption('labels');
  await expect(paper.locator('.sheet.label')).toHaveCount(1);
  await expect(paper.locator('.sheet.label')).toContainText('Deneme Müşteri');
  await office.emulateMedia({ media: 'print' });
  await expect(office.locator('body > .paper .sheet.label')).toBeVisible();
  await expect(office.locator('.office')).toBeHidden();
  await office.emulateMedia({ media: 'screen' });
  await office.keyboard.press('Escape');
  await office.getByRole('button', { name: 'Teslim edildi', exact: true }).click();
  await expect(office.getByRole('button', { name: 'Teslim edildi', exact: true })).toHaveCount(0);

  await shop.goto('/siparislerim/');
  await shop.getByText('Sipariş detayı', { exact: false }).first().click();
  await shop.getByRole('button', { name: 'İade talebi oluştur', exact: true }).click();
  const form = shop.locator('#order-action-form');
  await form.getByRole('checkbox').first().check();
  await form.getByLabel('İade nedeni', { exact: true }).selectOption('size');
  await form.getByRole('button', { name: 'İade talebini gönder' }).click();
  await shop.getByRole('dialog').getByRole('button', { name: 'Evet, talebi gönder' }).click();
  await expect(shop.getByRole('dialog')).toBeHidden();

  await open(office, `returns?search=${order.id}`);
  const row = office.getByRole('row', { name: new RegExp(order.id) });
  await row.getByRole('button', { name: 'Teslim aldım' }).click();
  await row.getByRole('button', { name: 'Kabul et' }).click();
  await office.getByRole('dialog').getByRole('button', { name: 'Kabul et' }).click();
  await row.getByRole('button', { name: 'İade edildi' }).click();
  await office.getByLabel('İade işlem numarası').fill('DENEME-IADE');
  await office.getByRole('dialog').getByRole('button', { name: 'İade edildi' }).click();
  await expect(office.getByRole('dialog')).toBeHidden();
  const after = await stock();
  expect([after.on_hand, after.reserved]).toEqual([before.on_hand, before.reserved]);
  const closed = await ask(office, 'orders.get', { id: order.id });
  expect(closed.body.order.refunded_total).toBe(closed.body.order.total);
});

test('a color photo changed in the panel appears in the shop for that color only', async ({
  browser,
}) => {
  const office = await (await browser.newContext()).newPage();
  const shop = await (await browser.newContext()).newPage();
  await signIn(office);
  await open(office, 'products/lila-tunik');
  await office.getByRole('button', { name: 'Düzenle' }).first().click();
  const ekru = office.getByRole('region', { name: 'Ekru fotoğrafları' });
  await expect(ekru.locator('figure')).toHaveCount(1);
  await ekru
    .locator('input[type=file]')
    .setInputFiles('public/images/catalog/mor-sal/mor-front.webp');
  await expect(ekru.locator('figure')).toHaveCount(2);
  await ekru.getByRole('button', { name: 'Ana yap' }).click();
  await office.getByRole('button', { name: 'Ürünü kaydet' }).click();
  await expect(office.getByText('Ürün kaydedildi')).toBeVisible();

  await shop.goto('/?urun=lila-tunik');
  const photo = shop.locator('.detail-image img').first();
  await expect(photo).toHaveAttribute('src', /lila-front/);
  await shop.getByRole('button', { name: 'Ekru', exact: true }).first().click();
  await expect(photo).toHaveAttribute('src', /\/media\//);
  await shop.getByRole('button', { name: 'Siyah', exact: true }).first().click();
  await expect(photo).toHaveAttribute('src', /siyah-front/);
});

const screens = [
  'dashboard',
  'orders',
  'returns?tab=causes',
  'shipping?tab=carriers',
  'stock',
  'stock?tab=matrix',
  'stock?tab=moves',
  'stock?tab=counts',
  'stock?tab=warehouses',
  'purchasing',
  'purchasing?tab=suppliers',
  'purchasing/yeni',
  'products',
  'products?tab=groups',
  'products/lila-tunik',
  'products/lila-tunik?tab=edit',
  'customers',
  'customers?tab=groups',
  'campaigns',
  'campaigns/yeni',
  'messages',
  'messages?tab=templates',
  'analytics',
  'analytics?tab=people',
  'analytics?tab=ideas',
  'finance',
  'finance?tab=products',
  'finance?tab=expenses',
  'finance?tab=payments',
  'finance?tab=invoices',
  'compliance',
  'compliance?tab=obligations',
  'compliance?tab=texts',
  'compliance?tab=consents',
  'compliance?tab=company',
  'staff',
  'staff?tab=roles',
  'staff?tab=log',
  'staff?tab=system',
  'account',
];
for (const width of [390, 820, 1440])
  test(`every office screen opens without errors at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/');
    await page.getByLabel('E-posta').fill('yonetici@example.com');
    await page.getByLabel('Şifre').fill(password);
    await page.getByRole('button', { name: 'Giriş yap' }).click();
    await expect(page.locator('#icerik')).toBeVisible();
    for (const to of screens) {
      await open(page, to);
      await expect(page.locator('#icerik h1'), to).toBeVisible();
      await expect(page.locator('#icerik .notice.bad'), to).toHaveCount(0);
      const found = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth > innerWidth,
        odd: /undefined|NaN|\[object/.test(document.querySelector('#icerik')!.textContent || ''),
      }));
      expect(found, to).toEqual({ wide: false, odd: false });
    }
    expect(errors).toEqual([]);
  });

test('a role sees and does only what it was given', async ({ page }) => {
  await signIn(page, 'warehouse');
  const menu = page.getByRole('navigation', { name: 'Yönetim menüsü' });
  await expect(menu.getByRole('link', { name: 'Stok ve depo' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Finans' })).toHaveCount(0);
  expect((await ask(page, 'finance.summary')).status).toBe(403);
  expect((await ask(page, 'staff.list')).status).toBe(403);
});

test('stock, purchasing, campaigns, products and sign-in codes are saved from the screens', async ({
  page,
}) => {
  await signIn(page);
  const variant = async (sku: string) =>
    (await ask(page, 'stock.table')).body.rows.find((row: { sku: string }) => row.sku === sku);
  const { sku } = (await ask(page, 'stock.table')).body.rows[0];
  const before = await variant(sku);

  await open(page, 'stock');
  await page.getByRole('button', { name: 'Stok hareketi' }).click();
  const move = page.getByRole('dialog');
  await move.getByRole('searchbox').fill(sku);
  await move.getByRole('searchbox').press('Enter');
  await move.getByLabel(`${sku} adet`).fill('3');
  await move.getByLabel('Neden', { exact: true }).fill('Deneme girişi');
  await move.locator('form button.primary').click();
  await expect(move).toBeHidden();
  expect((await variant(sku)).on_hand).toBe(before.on_hand + 3);

  await open(page, 'purchasing/yeni');
  await page.getByLabel('Tedarikçi').selectOption({ index: 1 });
  await page.locator('#icerik').getByRole('searchbox').fill(sku);
  await page.locator('#icerik').getByRole('searchbox').press('Enter');
  await page.getByLabel(`${sku} adet`).fill('4');
  await page.getByLabel(`${sku} alış fiyatı`).fill('120,50');
  await page.getByRole('button', { name: 'Sipariş verildi' }).click();
  await page.getByRole('button', { name: 'Mal kabul', exact: true }).click();
  await page.getByLabel(`${sku} kabul`).fill('3');
  await page.getByRole('button', { name: 'Teslim al' }).click();
  await expect(page.getByRole('button', { name: 'Eksik kalanı kapat' })).toBeVisible();
  expect((await variant(sku)).on_hand).toBe(before.on_hand + 6);

  await open(page, 'campaigns/yeni');
  await page.getByLabel('Kampanya adı').fill('Deneme kampanyası');
  await page.getByLabel('Kupon kodu').fill('DENEME15');
  await page.getByLabel('İndirim (%)').fill('15');
  await page.locator('#icerik form button.primary').last().click();
  await expect(page.getByRole('heading', { name: 'Deneme kampanyası' })).toBeVisible();
  const saved = (await ask(page, 'campaigns.list')).body.rows;
  expect(saved.some((row: { code: string }) => row.code === 'DENEME15')).toBe(true);

  await open(page, 'products/lila-tunik?tab=edit');
  await page.getByLabel('Satış fiyatı (TL, KDV dahil)').fill('949,90');
  await page.locator('#icerik form button.primary').last().click();
  await expect
    .poll(async () => {
      const { body } = await ask(page, 'products.get', { id: 'lila-tunik' });
      return JSON.stringify(body).includes('94990');
    })
    .toBe(true);

  await open(page, 'account');
  await page.locator('#icerik').getByRole('button', { name: /^Aç/ }).click();
  await page.getByLabel('Şifren').fill(password);
  await page.getByRole('button', { name: 'Devam' }).click();
  const secret = (await page.locator('output.secret').innerText()).replace(/\s/g, '');
  await page
    .getByLabel(/6 haneli kod/)
    .fill((await import('../../office/security.mjs')).totp(secret));
  await page.getByRole('button', { name: 'Doğrula ve aç' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});
