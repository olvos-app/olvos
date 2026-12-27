// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Holdings, transactions and source lists share one table toolbar; on a phone every control stays within the screen.
import { expect, type Locator, type Page, test } from './clock';
import { cashFlowAction, choose } from './controls';
import { fitsWidth } from './setup';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

/** On a phone the filters and page size fold behind one button; it opens them. With no filters it is named Rows. */
async function showFilters(toolbar: Locator, name = 'Filters') {
  const button = toolbar.getByRole('button', { name, exact: true });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
}

/** Search, page size, comboboxes and pager buttons shown are all on screen, and the page never scrolls sideways. */
async function fitsThePhone(page: Page, toolbar: Locator) {
  await expect(toolbar).toBeVisible();
  const outside = await toolbar.evaluate(el =>
    [el, ...el.querySelectorAll('input, [role="combobox"], nav button')]
      // Folded away or turned under the list on a phone: not shown, so nothing to fit.
      .filter(
        control => getComputedStyle(control).display !== 'none' && !control.closest('.table-tools-more:not(.open)'),
      )
      .map(control => ({ control, box: control.getBoundingClientRect() }))
      .filter(({ box }) => !box.width || !box.height || box.left < 0 || box.right > innerWidth)
      .map(({ control }) => control.getAttribute('aria-label') || control.className),
  );
  expect(outside).toEqual([]);
  expect(await fitsWidth(page)).toBeTruthy();
}

test('the holdings toolbar fits a phone and its count follows the search', async ({ page }) => {
  await page.goto('/#/investments');
  const toolbar = page.locator('.table-tools', { has: page.getByRole('heading', { name: 'Holdings', exact: true }) });
  await expect(toolbar.getByRole('textbox', { name: 'Search holdings', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('combobox', { name: 'Holdings per page', exact: true })).toBeHidden();
  await showFilters(toolbar);
  await expect(toolbar.getByRole('combobox', { name: 'Holdings per page', exact: true })).toBeVisible();
  await toolbar.getByRole('button', { name: 'Closed', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: /^Filters/ })).toContainText('Some filters are on');
  await toolbar.getByRole('button', { name: 'Open', exact: true }).click();
  const pager = toolbar.getByRole('navigation', { name: 'Holdings pages', exact: true });
  await expect(pager.getByRole('button', { name: 'Previous holdings page', exact: true })).toBeDisabled();
  await expect(pager).toContainText(/^1–\d+ of \d+/);
  await fitsThePhone(page, toolbar);
  await toolbar.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('no-such-holding');
  await expect(pager).toContainText('0 results');
  await fitsThePhone(page, toolbar);
});

test('the transactions toolbar fits a phone, stays sticky and its count follows the search', async ({ page }) => {
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Find a transaction');
  const toolbar = page.locator('.cash-transactions > .table-tools');
  const search = toolbar.getByRole('textbox', { name: 'Search transactions', exact: true });
  await expect(search).toBeVisible();
  await showFilters(toolbar, 'Rows');
  await expect(toolbar.getByRole('combobox', { name: 'Transactions per page', exact: true })).toBeVisible();
  const pager = toolbar.getByRole('navigation', { name: 'Transactions pages', exact: true });
  await expect(pager).toContainText(/^1–\d+ of \d+/);
  // Ten a page, for a short look; the list and its count follow.
  await toolbar.getByRole('combobox', { name: 'Transactions per page', exact: true }).click();
  await page.getByRole('option', { name: '10 per page', exact: true }).click();
  await expect(pager).toContainText(/^1–10 of \d+/);
  await expect(page.locator('.cash-transactions tbody tr').filter({ visible: true })).toHaveCount(10);
  // Chosen, the rows panel folds away, and the bar that stays at the top is the search and its count: the pages are
  // turned under the list.
  await expect(toolbar.getByRole('combobox', { name: 'Transactions per page', exact: true })).toBeHidden();
  await expect(pager.getByRole('button', { name: 'Next transactions page', exact: true })).toBeHidden();
  expect((await toolbar.boundingBox())!.height).toBeLessThan(150);
  expect(await toolbar.evaluate(el => getComputedStyle(el).position)).toBe('sticky');
  await fitsThePhone(page, toolbar);
  await search.fill('no-such-transaction');
  await expect(pager).toContainText('0 results');
  await fitsThePhone(page, toolbar);
});

test('a source table toolbar fits a phone and its count follows the search', async ({ page }) => {
  await page.goto('/#/investments/ibkr');
  await choose(page, 'Source sections', 'Open positions');
  const toolbar = page.locator('.table-tools', {
    has: page.getByRole('heading', { name: 'Open positions', exact: true }),
  });
  const search = toolbar.getByRole('textbox', { name: 'Search name, symbol or portfolio', exact: true });
  await expect(search).toBeVisible();
  await showFilters(toolbar);
  await expect(toolbar.getByRole('combobox', { name: 'Sort open positions', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('combobox', { name: 'Open positions per page', exact: true })).toBeVisible();
  const pager = toolbar.getByRole('navigation', { name: 'Open positions pages', exact: true });
  await expect(pager).toContainText(/^1–\d+ of \d+/);
  await fitsThePhone(page, toolbar);
  await search.fill('no-such-position');
  await expect(pager).toContainText('0 results');
  await fitsThePhone(page, toolbar);
});

test('the holdings order and rows per page stay over a reload of the tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  const table = page.locator('.holdings-table');
  const holding = table.getByRole('columnheader', { name: 'Holding' });
  await holding.getByRole('button').click();
  await expect(holding).toHaveAttribute('aria-sort', /ending/);
  const order = await holding.getAttribute('aria-sort');
  await page.getByRole('combobox', { name: 'Holdings per page', exact: true }).click();
  await page.getByRole('option', { name: '50 per page', exact: true }).click();
  await page.reload();
  await expect(table.getByRole('columnheader', { name: 'Holding' })).toHaveAttribute('aria-sort', order!);
  await expect(page.getByRole('combobox', { name: 'Holdings per page', exact: true })).toContainText('50');
});

test('rows per page for transactions, and the order of a source table, stay over a reload of the tab', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Find a transaction');
  const transactions = page.locator('.cash-transactions > .table-tools');
  await showFilters(transactions, 'Rows');
  await transactions.getByRole('combobox', { name: 'Transactions per page', exact: true }).click();
  await page.getByRole('option', { name: '50 per page', exact: true }).click();
  await page.reload();
  await cashFlowAction(page, 'Find a transaction');
  await showFilters(transactions, 'Rows');
  await expect(transactions.getByRole('combobox', { name: 'Transactions per page', exact: true })).toContainText('50');

  await page.goto('/#/investments/ibkr');
  const openPositions = async () => {
    await choose(page, 'Source sections', 'Open positions');
    const toolbar = page.locator('.table-tools', {
      has: page.getByRole('heading', { name: 'Open positions', exact: true }),
    });
    await showFilters(toolbar);
    return toolbar;
  };
  let toolbar = await openPositions();
  await toolbar.getByRole('combobox', { name: 'Sort open positions', exact: true }).click();
  await page.getByRole('option', { name: 'Name A–Z' }).click();
  await page.reload();
  toolbar = await openPositions();
  await expect(toolbar.getByRole('combobox', { name: 'Sort open positions', exact: true })).toContainText('Name A–Z');
});
