// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Large portfolios remain navigable; selecting one source recomputes values instead of keeping combined amounts.
import { expect, type Page, test } from './clock';
import { choose, chooseView } from './controls';
import { fitsWidth } from './setup';

/** On a phone the table's filters fold behind a Filters button: open them first. */
async function showFilters(page: Page) {
  const button = page.getByRole('button', { name: 'Filters', exact: true });
  if ((await button.isVisible()) && (await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

test('source filtering, bounded pages and copied-asset labels work together', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const accounts = Object.values(data.accounts) as {
      holdings: {
        key: string;
        symbol: string;
        name: string;
        assetClass: string;
        value: string;
        invested: string;
        pnl: string;
        positions: number;
        portfolios: string[];
        strategies: string[];
      }[];
    }[];
    for (const account of accounts) {
      account.holdings = Array.from({ length: 80 }, (_, i) => ({
        key: `ASSET${i + 1}`,
        symbol: `ASSET${i + 1}`,
        name: `Example asset ${i + 1}`,
        assetClass: 'Stock',
        value: '120.00',
        invested: '100.00',
        pnl: '20.00',
        positions: 1,
        portfolios: ['Example strategy'],
        strategies: ['copied'],
      }));
    }
    await route.fulfill({ json: data });
  });
  await page.goto('/#/investments');
  const table = page.locator('.holdings-table');
  await expect(table.locator('tbody tr')).toHaveCount(25);
  const pager = page.getByRole('navigation', { name: 'Holdings pages', exact: true });
  await expect(pager).toContainText('1–25 of 80');
  await expect(table.locator('tbody tr').first()).toContainText('Copied');
  await expect(table.locator('tbody tr').first()).toContainText('€200.00');
  await pager.getByRole('button', { name: 'Next holdings page', exact: true }).click();
  await expect(pager).toContainText('26–50 of 80');
  await showFilters(page);
  await page.getByRole('combobox', { name: 'Holdings per page', exact: true }).click();
  await page.getByRole('option', { name: '50 per page', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(50);
  await expect(pager).toContainText('Page 1 of 2');
  await expect(page.getByRole('combobox', { name: 'Holdings source', exact: true })).toHaveText('Every source');
  await page.getByRole('combobox', { name: 'Holdings source', exact: true }).click();
  await page.getByRole('option', { name: 'Long-term portfolio', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(50);
  await table.getByRole('button', { name: /^ASSET1,? Example asset 1\b/ }).click();
  const details = page.locator('main');
  await expect(details.getByRole('heading', { name: 'Example asset 1', level: 1 })).toBeVisible();
  await choose(details, 'Holding sections', 'Held in 2 sources');
  const source = details.locator('.holding-source-row').filter({ hasText: 'Long-term portfolio' });
  await expect(source).toContainText('€100.00');
  await expect(source.getByRole('button', { name: 'Open Long-term portfolio', exact: true })).toBeVisible();
  await page.goBack();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fitsWidth(page)).toBeTruthy();
  // On a phone the heading row scrolls away with the page; on a wide screen it sticks to the top.
  expect(await table.locator('thead').evaluate(el => getComputedStyle(el).position)).toBe('static');
  await page.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('Example asset 80');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(pager).toContainText('1–1 of 1');
});

test('portfolios sort by a column, with the choice shown', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Portfolios', exact: true }) });
  const heading = section.getByRole('columnheader', { name: 'Portfolio' });
  await expect(section.getByRole('columnheader', { name: 'Value' })).toHaveAttribute('aria-sort', 'descending');
  // The name alone: two accounts may each have a portfolio called the same, in either order.
  const names = async () =>
    (await section.locator('tbody tr td:first-child').allInnerTexts()).map(text => text.split(/[,\n]/)[0]);
  const ascending = (await names()).sort((a, b) => a.localeCompare(b));
  expect(new Set(ascending).size).toBeGreaterThan(1);
  await heading.getByRole('button').click();
  await expect(heading).toHaveAttribute('aria-sort', 'descending');
  expect(await names()).toEqual([...ascending].reverse());
  await heading.getByRole('button').click();
  await expect(heading).toHaveAttribute('aria-sort', 'ascending');
  expect(await names()).toEqual(ascending);
});

test('a phone scrolls the page, not a box inside it, and tables never push it sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const table = page.locator('.holdings-table');
  await expect(table.locator('tbody tr').first()).toBeVisible();
  const box = await page
    .locator('.holdings-scroll')
    .evaluate(el => ({ inner: el.scrollHeight, outer: el.clientHeight }));
  expect(box.inner).toBeLessThanOrEqual(box.outer);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a thousand holdings open, page, search and sort, drawing one page of rows at a time', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[] }[];
    // One account holds them all, with values spread out so sorting has work to do.
    first.holdings = Array.from({ length: 1000 }, (_, i) => {
      const value = ((i * 7919) % 1000) + 1;
      return {
        key: `ASSET${i + 1}`,
        symbol: `ASSET${i + 1}`,
        name: `Example asset ${i + 1}`,
        assetClass: i % 3 ? 'Stock' : 'ETF',
        value: `${value}.00`,
        invested: '500.00',
        pnl: `${value - 500}.00`,
        positions: 1,
        portfolios: ['Long-term portfolio'],
        strategies: [],
      };
    });
    for (const account of rest) account.holdings = [];
    await route.fulfill({ json: data });
  });
  const table = page.locator('.holdings-table');
  const pager = page.getByRole('navigation', { name: 'Holdings pages', exact: true });
  await page.goto('/#/investments');
  await expect(pager).toContainText(/1–25 of 100\d/);
  await expect(table.locator('tbody tr')).toHaveCount(25);

  await showFilters(page);
  await page.getByRole('combobox', { name: 'Holdings per page', exact: true }).click();
  await page.getByRole('option', { name: '100 per page', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(100);
  await expect(pager).toContainText(/Page 1 of 1[01]/);
  for (let i = 0; i < 9; i++) await pager.getByRole('button', { name: 'Next holdings page', exact: true }).click();
  await expect(pager).toContainText(/901–1000 of 100\d/);

  const holding = table.getByRole('columnheader', { name: 'Holding' });
  const ascending = Array.from({ length: 1000 }, (_, i) => `ASSET${i + 1}`).sort((a, b) => a.localeCompare(b));
  for (const [direction, order] of [
    ['descending', [...ascending].reverse()],
    ['ascending', ascending],
  ] as const) {
    await holding.getByRole('button').click();
    await expect(holding).toHaveAttribute('aria-sort', direction);
    await expect(pager).toContainText(/1–100 of 100\d/);
    await expect(table.locator('tbody tr')).toHaveCount(100);
    // The sample's few hand-kept holdings may stand between them.
    const drawn = await table
      .locator('[data-holding^="ASSET"]')
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-holding')));
    expect(drawn.length).toBeGreaterThan(90);
    expect(drawn).toEqual(order.slice(0, drawn.length));
  }
  await page.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('Example asset 999');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('');
  await expect(pager).toContainText(/of 100\d/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('the portfolios table fits its half-width card on a wide window, and empty change rows are left out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Portfolios', exact: true }) });
  await expect(card.getByRole('columnheader', { name: 'Realised' })).toBeVisible();
  expect(await card.locator('.table-wrap').evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  // The sample month had no fees and no adjustments: those rows say nothing, so they aren't there.
  const change = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'What changed', exact: true }) });
  await expect(change.getByText('Market movement')).toBeVisible();
  await expect(change.getByText('Fees & taxes')).toHaveCount(0);
  await expect(change.getByText('Refunds & adjustments')).toHaveCount(0);
});

test('Performance draws both returns by the same colour rule', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Returns');
  const figures = page.locator('.performance > div > strong');
  await expect(figures.first()).toBeVisible();
  const both = await figures.evaluateAll(els =>
    els.slice(0, 2).map(e => ({
      text: e.textContent ?? '',
      tone: e.classList.contains('negative') ? 'negative' : e.classList.contains('positive') ? 'positive' : 'none',
    })),
  );
  expect(both).toHaveLength(2);
  for (const { text, tone } of both) expect(tone).toBe(/^[-−]/.test(text.trim()) ? 'negative' : 'positive');
});

test('Investments’ Everything splits the portfolios once, in the Portfolios table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  await expect(
    page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Portfolios', exact: true }) }),
  ).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'By portfolio', exact: true })).toHaveCount(0);
});
