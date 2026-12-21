import { test, expect } from '@playwright/test';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

const collection = '/?kategori=T%C3%BCm%C3%BC';

test('opening the mobile menu does not push the page down', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const main = page.locator('#main');
  const before = await main.boundingBox();
  await page.getByRole('button', { name: 'Menüyü aç' }).click();
  const item = page.locator('#store-navigation button').nth(3);
  await expect(item).toBeVisible();
  expect((await main.boundingBox())!.y).toBe(before!.y);
  await item.click();
  await expect(page.locator('.collection')).toBeVisible();
});

test('opening the cart keeps the page content in place', async ({ page }) => {
  await page.goto(collection);
  const title = page.locator('.collection-title');
  const before = await title.boundingBox();
  await page.getByRole('button', { name: /^Sepetim \(/ }).click();
  await expect(page.locator('.cart-dialog')).toBeVisible();
  expect((await title.boundingBox())!.x).toBe(before!.x);
  await page.getByRole('button', { name: 'Sepeti kapat' }).click();
  await expect(page.locator('body')).not.toHaveAttribute('style', /padding/);
});

test('product cards finish fully visible, and do not move with reduced motion', async ({
  browser,
}) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(collection);
  const card = page.locator('.product-card').first();
  await expect(card).toHaveCSS('opacity', '1');
  const moved = await card.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).m42);
  expect(moved).toBe(0);
  await context.close();
});
