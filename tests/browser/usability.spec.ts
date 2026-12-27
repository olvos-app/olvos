// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exercises discovery, customization recovery and mobile navigation on synthetic accounts only.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { violations } from './axe';
import { expect, test } from './clock';
import { amounts, choose, chooseView, openInputs } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('page views are discoverable and preserve a custom arrangement while trying presets', async ({ page }) => {
  await page.goto('/#/investments');
  const views = page.locator('.page-views').getByRole('combobox', { name: 'Page view' });
  await expect(views).toHaveText('Essentials');
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toHaveCount(0);
  await chooseView(page, 'Returns');
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Customise this page' });
  await dialog.getByRole('checkbox', { name: 'Value over time', exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await chooseView(page, 'Everything');
  await chooseView(page, 'Custom');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Value over time', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Performance', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Customise', exact: true }).focus();
  await page.keyboard.press('Enter');
  for (const checkbox of await dialog.getByRole('checkbox').all()) await checkbox.uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Customise', exact: true })).toBeFocused();
  await expect(page.getByText('No sections to show in this view')).toBeVisible();
  await page.getByRole('button', { name: 'Choose sections', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`mobile navigation, source drill-down and dialogs work in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/investments');
    const quick = page.getByRole('navigation', { name: 'Quick navigation' });
    await expect(quick.getByRole('button', { name: 'Investments', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
    const table = page.locator('.holdings-table');
    await expect(table).toBeVisible();
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    // On a phone a row is two lines (name; value and change): its source is on the holding's page, under its tab.
    await table
      .getByRole('button', { name: /^AAPL,? Apple\b/ })
      .first()
      .click();
    await choose(page, 'Holding sections', 'Held in 1 source');
    await page.getByRole('button', { name: 'Open Long-term portfolio', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Long-term portfolio', level: 1 })).toBeVisible();
    await quick.getByRole('button', { name: 'Cash flow', exact: true }).click();
    await expect(page).toHaveURL(/#\/cash-flow$/);
    await expect(quick.getByRole('button', { name: 'Cash flow', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Cash flow', level: 1 })).toBeVisible({ timeout: 10_000 });
    const more = quick.getByRole('button', { name: 'More pages' });
    // By keyboard: Safari doesn't focus a button on click, so there would be nothing to return to.
    await more.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('dialog', { name: 'More', exact: true });
    await expect(menu).toBeVisible();
    expect(await violations(page, menu)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
    await more.click();
    await menu.getByRole('button', { name: 'Settings', exact: true }).click();
    const settings = page.getByRole('navigation', { name: 'Settings sections' });
    expect(await settings.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await settings.getByRole('button', { name: 'Data & backups', exact: true }).click();
    await expect(page).toHaveURL(/settings\/data$/);
    await expect(page.getByRole('heading', { name: 'Backups & recovery', exact: true })).toBeVisible();
    await more.click();
    await menu.getByRole('button', { name: /^Accounts & assets/ }).click();
    // Real data from here: the sample takes no new account.
    await loadWorkspace(page, { ...demoWorkspace(), demo: false });
    await page.reload();
    await page.getByRole('button', { name: 'Add account or asset', exact: true }).click();
    await page.getByRole('button', { name: 'Property Home, land, a car', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Add property' });
    await form.getByRole('combobox', { name: 'Currency', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Search currency' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Add', exact: true }).scrollIntoViewIfNeeded();
    expect(await form.locator('.dialog-heading').evaluate(el => el.getBoundingClientRect().top >= 0)).toBeTruthy();
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('large projections retain meaningful precision and respect hidden amounts', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await page.getByRole('textbox', { name: /Starting amount/ }).fill('1600000');
  // Until the cash-flow average loads, this field shows 0: typing the same 0 isn't a change and wouldn't stick.
  await page.getByRole('textbox', { name: /Added each month/ }).fill('1');
  await page.getByRole('textbox', { name: /Added each month/ }).fill('0');
  await page.getByRole('textbox', { name: /Yearly return/ }).fill('0');
  const result = page.locator('.stat').filter({ hasText: 'End balance' }).locator('strong');
  // Each field keeps what was typed (a failure here names the field that was put back, not just the total).
  for (const [name, value] of [
    [/Starting amount/, '1600000'],
    [/Added each month/, '0'],
    [/Yearly return/, '0'],
  ] as const) {
    await expect(page.getByRole('textbox', { name })).toHaveValue(value);
  }
  await expect(result).toHaveText('€1.6M');
  await amounts(page, 'Hide');
  await expect(result).not.toContainText(/\d/);
  const security = (name: RegExp) =>
    page.getByRole('textbox', { name }).evaluate(el => getComputedStyle(el).getPropertyValue('-webkit-text-security'));
  expect(await security(/Starting amount/)).toBe('disc');
  expect(await security(/Yearly return/)).not.toBe('disc');
  expect(await security(/^Years/)).not.toBe('disc');
});

test('portfolio gains are scoped to their source even when both portfolios are named Direct', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Reads a table column hidden on phones');
  await page.goto('/#/investments');
  const table = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Portfolios', exact: true }) });
  const direct = table.getByRole('row').filter({ hasText: 'Direct' });
  await expect(direct).toHaveCount(2);
  await expect(direct.filter({ hasText: 'Long-term portfolio' }).getByRole('cell').last()).toContainText('+');
  await expect(direct.filter({ hasText: 'Crypto wallet' }).getByRole('cell').last()).toHaveText('—');
});
