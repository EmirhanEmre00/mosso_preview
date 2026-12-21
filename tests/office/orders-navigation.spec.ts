import { test, expect } from '@playwright/test';
test('orders list and detail do not blink', async ({ page }) => {
  await page.goto('/hesabim/');
  await page.getByRole('button', { name: 'Kayıt ol' }).first().click();
  await page.locator('input[name=name]').fill('Deneme');
  await page.locator('input[name=surname]').fill('Müşteri');
  await page.getByRole('textbox', { name: 'Telefon' }).fill('5320000000');
  await page.locator('input[name=email]').fill(`deneme${Date.now()}@example.com`);
  await page.locator('input[name=password]').fill('Deneme-Parola-2026');
  await page.locator('input[name=password2]').fill('Deneme-Parola-2026');
  await page.locator('.account-page button[type=submit]').click();
  await expect(page.getByRole('navigation', { name: 'Hesap bölümleri' })).toBeVisible();
  await page.goto('/?urun=lila-tunik');
  await page.getByRole('button', { name: 'Lila', exact: true }).first().click();
  await page.getByRole('button', { name: 'M', exact: true }).click();
  await page.getByRole('button', { name: 'Sepete ekle', exact: true }).click();
  await page.getByRole('button', { name: 'Ödeme adımlarına geç' }).click();
  await page.getByLabel('Adres başlığı', { exact: true }).fill('Ev');
  await page.getByLabel('Ad soyad', { exact: true }).fill('Deneme Müşteri');
  await page.getByLabel('Telefon', { exact: true }).fill('05320000000');
  await page.getByRole('combobox', { name: 'İl', exact: true }).selectOption('Sakarya');
  await page.getByRole('combobox', { name: 'İlçe', exact: true }).selectOption('Serdivan');
  await page.getByRole('combobox', { name: 'Mahalle', exact: true }).selectOption('Kemalpaşa');
  await page.getByRole('textbox', { name: 'Açık adres', exact: true }).fill('Deneme Sokak 1');
  await page.getByRole('button', { name: 'Adresi kaydet ve seç' }).click();
  await page.getByRole('radio', { name: 'iyzico', exact: true }).check();
  await page.locator('#checkout-agreement').check();
  await page.getByRole('button', { name: 'Ödeme yap', exact: true }).click();
  await expect(page.getByText('Siparişiniz alındı.')).toBeVisible();
  /* A slow database (Supabase abroad) is what made empty states blink, so slow every call down. */
  await page.route('**/office-api', async (route) => {
    await new Promise((done) => setTimeout(done, 400));
    await route.continue();
  });
  const seen: string[] = [];
  await page.exposeFunction('seen', (t: string) => seen.push(t));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const t = document.body?.innerText || '';
      for (const w of [
        'Sipariş bulunamadı.',
        'İlk seçiminle başlayacak.',
        'Henüz adres eklemedin.',
      ])
        if (t.includes(w)) (window as any).seen(w);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/siparislerim/');
  for (let i = 0; i < 3; i++) {
    await page.locator('.order-entry-link').first().click();
    await expect(page.getByText('SİPARİŞ DETAYI', { exact: false })).toBeVisible();
    await page.getByRole('link', { name: 'Tüm siparişler' }).click();
    await expect(page.locator('.order-entry-link').first()).toBeVisible();
  }
  await page.goBack();
  await expect(page.locator('.order-detail')).toBeVisible();
  await page.reload();
  await expect(page.locator('.order-detail')).toBeVisible();
  await page.goto('/adreslerim/');
  await expect(page.getByText('Deneme Sokak 1')).toBeVisible();
  expect(seen).toEqual([]);
});
