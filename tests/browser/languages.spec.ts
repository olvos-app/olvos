// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A preview language (chosen in browser storage) loads before the first render, sets the page's language, falls
// back to English for untranslated text, and offers a way back to English in Settings.
import { PAGES } from '../../shared/app/pages.mjs';
import { LANGUAGES } from '../../src/i18n/languages';
import { expect, test } from './clock';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

test('a previewed language shows at once, and Settings switches back to English', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('language-set')) {
      localStorage.setItem('olvos-language', 'de');
      sessionStorage.setItem('language-set', '1');
    }
  });
  await page.goto('/#/settings/display');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  // The sample-data banner shows on every screen size.
  await expect(page.getByText('Du siehst dir Beispieldaten an.')).toBeVisible();
  await expect(page.getByText('Die Sprache der Oberfläche.', { exact: false })).toBeVisible();
  const choice = page.getByRole('combobox', { name: 'Sprache' });
  await expect(choice).toContainText('Deutsch');
  await choice.click();
  await page.getByRole('option', { name: 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText('You’re exploring sample data.')).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('combobox', { name: 'Language' })).toContainText('English');
});

test('built-in categories read in the chosen language and still filter their payments', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.goto('/#/cash-flow?category=Utilities');
  await expect(page.getByRole('button', { name: /Nebenkosten/ }).filter({ hasText: '×' })).toBeVisible();
  const rows = page.locator('.cash-transactions tbody tr');
  await expect(rows.first()).toContainText('Nebenkosten');
  await expect(rows.filter({ hasNotText: 'Nebenkosten' })).toHaveCount(0);
  await expect(page.getByText('Utilities', { exact: true }).locator('visible=true')).toHaveCount(0);
});

test('two categories that read the same in a language each open their own payments', async ({ page }) => {
  const date = new Date().toISOString().slice(0, 10);
  const spent = (id: string, category: string, amount: string) => ({
    id,
    accountId: 'bank',
    date,
    description: `SYNTHETIC ${id}`,
    amount,
    kind: 'Expense',
    category,
  });
  const account = { id: 'bank', name: 'Everyday', institution: 'Example Bank', kind: 'Cash', currency: 'EUR' };
  await loadWorkspace(page, {
    ...EMPTY,
    accounts: [{ ...account, amount: '500.00', asOf: date, fx: '1', fxDate: date }],
    transactions: [spent('POWER', 'Utilities', '200.00'), spent('OWN', 'Nebenkosten', '100.00')],
  });
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.goto('/#/cash-flow');
  const rows = page.locator('.category-list .legend-row').filter({ hasText: 'Nebenkosten' });
  await expect(rows).toHaveCount(2);
  await rows.nth(1).click();
  const payments = page.locator('.cash-transactions tbody tr');
  await expect(payments).toHaveCount(1);
  await expect(payments).toContainText('100');
});

test('a right-to-left language turns the page around, and time still runs left to right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'ar'));
  await page.goto('/#/overview');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const left = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate(e => e.getBoundingClientRect().left);
  const cards = page.locator('.react-grid-item');
  await expect(cards.first()).toBeVisible();
  expect(await left('.sidebar')).toBeGreaterThan(await left('main'));
  // The card that starts the row in English starts it here too, on the right.
  const row = await cards.evaluateAll(all => {
    const boxes = all.map(e => e.getBoundingClientRect());
    return boxes.filter(box => Math.abs(box.top - boxes[0]!.top) < 4).map(box => box.left);
  });
  expect(row.length).toBeGreaterThan(1);
  expect(row[0]).toBe(Math.max(...row));
  await expect(page.locator('.plot-grid').first()).toHaveCSS('direction', 'ltr');
  await page.setViewportSize({ width: 390, height: 844 });
  const brand = page.locator('.bar-brand');
  await expect(brand).toBeVisible();
  expect((await brand.boundingBox())!.x).toBeGreaterThan(300);
  expect(await fitsWidth(page)).toBe(true);
});

for (const { code, name } of LANGUAGES.filter(language => language.code !== 'en')) {
  test(`every page fits a phone in ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(language => localStorage.setItem('olvos-language', language), code);
    for (const { slug } of PAGES) {
      await page.goto(`/#/${slug}`);
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect.poll(() => fitsWidth(page), { message: slug }).toBe(true);
    }
  });
}
