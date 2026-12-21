import { test, expect } from '@playwright/test';
test('a refused SMS choice does not undo the other choices', async ({ page }) => {
  await page.goto('/hesabim/');
  await page.getByRole('button', { name: 'Kayıt ol' }).first().click();
  await page.locator('input[name=name]').fill('Deneme');
  await page.locator('input[name=surname]').fill('Müşteri');
  await page.getByRole('textbox', { name: 'Telefon' }).fill('5320000000');
  await page.locator('input[name=email]').fill(`tercih${Date.now()}@example.com`);
  await page.locator('input[name=password]').fill('Deneme-Parola-2026');
  await page.locator('input[name=password2]').fill('Deneme-Parola-2026');
  await page.locator('.account-page button[type=submit]').click();
  /* The sign-up form has a phone field too, so wait until the account page has replaced it. */
  await expect(page.getByRole('heading', { name: 'İletişim tercihleri' })).toBeVisible();
  const sms = page.getByRole('switch', { name: 'SMS bildirimleri' });
  const suggestions = page.getByRole('switch', { name: 'Kişiselleştirilmiş öneriler' });
  const email = page.getByRole('switch', { name: 'E-posta kampanyaları' });
  const save = page.getByRole('button', { name: 'Tercihleri kaydet' });
  await page.getByRole('textbox', { name: 'Telefon' }).fill('');
  await page.getByRole('button', { name: 'Bilgileri kaydet' }).click();
  await expect(page.getByText('Bilgilerin güncellendi.')).toBeVisible();

  await sms.click();
  await suggestions.click();
  await email.click();
  await save.click();
  await expect(
    page.getByText(/önce telefon numaranı kaydet.*Diğer tercihlerin kaydedildi/),
  ).toBeVisible();
  await expect(sms).not.toBeChecked();
  await expect(suggestions).toBeChecked();
  await expect(email).toBeChecked();
  await page.reload();
  await expect(suggestions).toBeChecked();
  await expect(email).toBeChecked();
  await expect(sms).not.toBeChecked();

  await sms.click();
  await save.click();
  await expect(
    page.getByText('SMS izni için önce telefon numaranı kaydet.', { exact: true }),
  ).toBeVisible();
  await expect(sms).not.toBeChecked();
  await expect(suggestions).toBeChecked();
});
