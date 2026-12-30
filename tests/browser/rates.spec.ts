// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tools → Exchange rates shows the source, its date and each account currency against the reporting one; the currency
// converter uses the same rates. The Settings address still leads there.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('the exchange rates tool lists each account currency against the reporting currency', async ({ page }) => {
  await page.goto('/#/settings/rates');
  await expect(page).toHaveURL(/#\/tools\/rates$/);
  const section = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Exchange rates' }) });
  await expect(section).toContainText('Totals are shown in EUR');
  const usd = section.getByRole('row').filter({ hasText: 'USD' });
  await expect(usd).toContainText(/EUR/);
  await expect(usd).toContainText('Long-term portfolio');
  await page.goto('/#/settings');
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Exchange rates' }),
  ).toHaveCount(0);
});

test('an amount converts between currencies at the same rates, both ways, and the palette opens it', async ({
  page,
}) => {
  // Two dollars to the euro, so each way has a figure of its own.
  await page.route('**/api/fx', async route => {
    const answer = await (await route.fetch()).json();
    answer.rates.USD = 2;
    await route.fulfill({ json: answer });
  });
  await page.goto('/#/overview');
  await page
    .getByRole('button', { name: /Search/ })
    .first()
    .click();
  const palette = page.getByRole('dialog', { name: 'Search and commands', exact: true });
  await palette.getByLabel('Search pages, accounts and settings').fill('convert');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/tools$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Tools' })).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'Tools', exact: true }).getByRole('button', { name: /Currency converter/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  const converter = page.locator('.converter');
  const result = converter.getByRole('status');
  await expect(result).toHaveText('100.00 USD = 50.00 EUR');
  await converter.getByRole('textbox', { name: 'Amount' }).fill('250');
  await expect(result).toHaveText('250.00 USD = 125.00 EUR');
  await converter.getByRole('button', { name: 'Swap the currencies' }).click();
  await expect(result).toHaveText('250.00 EUR = 500.00 USD');
  await expect(converter).toContainText(/daily reference rate of/);
  await page
    .getByRole('group', { name: 'Tools', exact: true })
    .getByRole('button', { name: /Exchange rates/ })
    .click();
  await expect(page).toHaveURL(/#\/tools\/rates$/);
});

for (const width of [1280, 390]) {
  test(`each currency shows its past year as a small line with the change, at ${width}px`, async ({ page }) => {
    const asked: string[] = [];
    await page.route('**/api/fx/series', route => {
      const body = route.request().postDataJSON() ?? Object.fromEntries(new URL(route.request().url()).searchParams);
      asked.push(`${body.from}>${body.to}:${body.months}`);
      // USD rises 10% over the year in this made-up history; the others stay level.
      const rise = body.from === 'USD' ? 0.1 : 0;
      const points = Array.from({ length: 12 }, (_, i) => ({
        date: new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 10),
        rate: 0.8 * (1 + (rise * i) / 11),
      }));
      return route.fulfill({ json: { points } });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/tools/rates');
    const section = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Exchange rates' }) });
    const usd = section.getByRole('row').filter({ hasText: 'USD' }).first();
    await expect(usd.getByRole('img', { name: 'USD in EUR over the past year: +10.0%' })).toBeVisible();
    await expect(usd).toContainText('+10.0%');
    await expect(section.getByRole('row').filter({ hasText: 'GBP' }).first()).toContainText('+0.0%');
    expect(asked).toContain('USD>EUR:12');
    expect(await fitsWidth(page)).toBeTruthy();
    const wrap = section.locator('.table-wrap');
    expect(await wrap.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    await expect(section.getByRole('button', { name: /Show all/ })).toHaveCount(0);
    const lastCurrency = section.locator('tbody tr').last();
    await lastCurrency.scrollIntoViewIfNeeded();
    await expect(lastCurrency).toBeVisible();
  });
}

for (const width of [390, 1280]) {
  test(`Tools dark view controls remain distinct and preserve Back at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.goto('/#/tools');
    const controls = page.getByRole('group', { name: 'Tools', exact: true });
    const converter = controls.getByRole('button', { name: /Currency converter/ });
    const rates = controls.getByRole('button', { name: /Exchange rates/ });
    await expect(converter).toHaveAttribute('aria-pressed', 'true');
    expect(await converter.evaluate(element => getComputedStyle(element).color)).not.toBe(
      await rates.evaluate(element => getComputedStyle(element).color),
    );
    await rates.click();
    await expect(rates).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/#\/tools\/rates$/);
    await page.goBack();
    await expect(converter).toHaveAttribute('aria-pressed', 'true');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('an emptied amount converts nothing, where a typed zero converts to zero', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/tools');
  const converter = page.locator('.converter');
  const amount = converter.getByRole('textbox', { name: 'Amount' });
  const result = converter.getByRole('status');
  await expect(result).toContainText(/^100\.00 USD = /);
  const height = (await result.boundingBox())!.height;
  for (const empty of ['', '   ', '-', '.']) {
    await amount.fill(empty);
    await expect(result).toHaveText('— Enter an amount to convert.');
  }
  // The line keeps its room, so nothing below it moves while the amount is retyped.
  expect((await result.boundingBox())!.height).toBe(height);
  await amount.fill('0');
  await expect(result).toHaveText('0.00 USD = 0.00 EUR');
  await amount.fill('12,5');
  await expect(result).toContainText(/^12\.50 USD = /);
  await converter.getByRole('button', { name: 'Swap the currencies' }).click();
  await expect(result).toContainText(/^12\.50 EUR = /);
});

test('on a phone a currency opens its other way round and the accounts that use it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/tools/rates');
  const table = page.locator('.rates-table');
  const usd = table.getByRole('button', { name: /^USD/ });
  await expect(usd).toHaveAttribute('aria-expanded', 'false');
  await expect(table.locator('.rates-more')).toHaveCount(0);
  expect((await usd.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await usd.focus();
  await page.keyboard.press('Enter');
  await expect(usd).toHaveAttribute('aria-expanded', 'true');
  const more = table.locator('.rates-more');
  await expect(more).toContainText('Per 1 EUR');
  await expect(more).toContainText(/[\d.]+ USD/);
  await expect(more).toContainText('Long-term portfolio');
  const wrap = page.locator('.table-wrap', { has: table });
  expect(await wrap.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  // One at a time, and a second press closes it.
  await table.getByRole('button', { name: /^GBP/ }).click();
  await expect(more).toHaveCount(1);
  await expect(more).toContainText('GBP');
  await table.getByRole('button', { name: /^GBP/ }).click();
  await expect(more).toHaveCount(0);
});

test('exchange rates list the currencies accounts use, then the others the rates cover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/tools/rates');
  const table = page.locator('.rates-table');
  await expect(table.getByRole('rowheader', { name: 'Other currencies' })).toBeVisible();
  // The sample's accounts use dollars; pounds come from the rates alone, the common ones first.
  const codes = await table.locator('tbody tr:not(.rates-group) td:first-child strong').allTextContents();
  expect(codes[0]).toBe('USD');
  expect(codes).toContain('GBP');
  expect(codes).not.toContain('EUR');
  expect(codes.indexOf('GBP')).toBeLessThan(codes.indexOf('JPY'));
});
