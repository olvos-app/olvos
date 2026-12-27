// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow's Trends: the savings rate, categories over time and this month's estimate against usual.
import { expect, test } from './clock';
import { chooseView } from './controls';

test('cash flow: the Trends view shows the savings rate month by month, with the year and the streak', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.card.by-month');
  await expect(card.getByRole('group', { name: 'Monthly values', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Kept', exact: true }).click();
  await expect(card.getByText(/Saved \d+% of income over \d+ months/)).toBeVisible();
  await expect(card.getByText(/\d+ of \d+ months saved/)).toBeVisible();
  const bars = card.getByRole('group', { name: 'Savings rate by month', exact: true });
  await expect(bars.getByRole('button').first()).toBeVisible();
  await bars.getByRole('button').first().focus();
  await expect(card.locator('.month-readout')).toContainText(/kept/);
});

test('cash flow: categories over time show twelve months as a line, last month against usual, and open their transactions', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.card').filter({ hasText: 'Categories over time' });
  await expect(card.getByRole('img', { name: /^Housing, last 12 months:/ })).toBeVisible();
  // Mid-month it compares the last whole month, and says so.
  await expect(card).toContainText(/against a usual month; \w+ isn’t over yet/);
  const groceries = card.getByRole('button', { name: /Groceries/ });
  await expect(groceries).toContainText('€');
  await groceries.click();
  // An exact category filter, shown as a chip, not a search for the word.
  await expect(page.getByRole('button', { name: 'Show all categories, not only Groceries' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Search transactions' })).toHaveValue('');
});

test('cash flow: this month’s estimate adds bills still due and day-to-day spending to what’s spent, against usual', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Spending');
  const card = page.locator('#cash-flow-pace');
  await expect(card.locator('.pace-total')).toContainText(/^Estimated month total ≈ .+/);
  await expect(card.getByRole('img', { name: /^Spent .*a usual month is/ })).toBeVisible();
  await expect(card).toContainText('Usual month');
  await expect(card).toContainText(/Day-to-day, \d+ days? left/);
  // The difference is the estimate's: it's said beside the estimate, above the bar, never among what was spent.
  for (const [spending, words] of [
    [2000, /^.+ above usual$/],
    [10, /^.+ below usual$/],
  ] as const) {
    await page.route('**/api/cashflow/months', route =>
      route.fulfill({
        json: ['2026-09', '2026-10'].map((month, i) => {
          const figures = { income: 0, spending: i ? spending : 1000, usualIncome: 0 };
          return { month, ...figures, usualSpending: figures.spending };
        }),
      }),
    );
    await page.goto('/#/cash-flow');
    await page.reload();
    const total = card.locator('.pace-total');
    await expect(total.locator('small')).toHaveText(words);
    await expect(card.locator('.chip')).toHaveCount(0);
    await expect(card.getByText(/usual$/)).toHaveCount(1);
    expect((await total.boundingBox())!.y).toBeLessThan((await card.locator('.pace-bar').boundingBox())!.y);
    await expect(card.locator('.pace-legend')).not.toContainText(/above|below/);
  }
});

test('categories over time say only what changed, and dividends name the months their yield covers', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.card').filter({ hasText: 'Categories over time' });
  const row = (name: string) => card.locator('.trend-row').filter({ hasText: name });
  await expect(row('Subscriptions').locator('small')).toHaveAttribute('aria-label', /more than usual$/);
  // Housing didn't move: said to a screen reader, not printed.
  await expect(row('Housing').locator('small')).toHaveClass('sr-only');
  await expect(row('Housing').locator('.sparkline-baseline')).toHaveCount(1);
  // The amounts keep one right edge whether or not a change stands beside them.
  const right = (name: string) =>
    row(name)
      .locator('strong')
      .evaluate(e =>
        Math.round(e.closest('.trend-row')!.getBoundingClientRect().right - e.getBoundingClientRect().right),
      );
  expect(await right('Housing')).toBe(await right('Travel'));
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const income = page.locator('section', { has: page.getByRole('heading', { name: 'Dividends', exact: true }) });
  await expect(income).toContainText(/% yield on cost, last 12 months/);
});

test('cash flow: a month that spent more than came in falls below the savings rate’s zero line', async ({ page }) => {
  await page.route('**/api/cashflow/months', route =>
    route.fulfill({
      json: [1200, 800, 900, 500].map((spending, i) => ({
        month: `2026-0${i + 6}`,
        income: 1000,
        spending,
        usualIncome: 1000,
        usualSpending: spending,
      })),
    }),
  );
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Trends');
  const card = page.locator('.card.by-month');
  await card.getByRole('button', { name: 'Kept', exact: true }).click();
  const bars = card.getByRole('group', { name: 'Savings rate by month', exact: true }).getByRole('button');
  await expect(bars).toHaveCount(4);
  const loss = (await bars.nth(0).locator('.signed-slot > span').boundingBox())!;
  const gain = (await bars.nth(1).locator('.signed-slot > span').boundingBox())!;
  // Saved 20% less than nothing, then 20%: as tall as each other, on either side of zero.
  expect(Math.abs(loss.height - gain.height)).toBeLessThan(1.5);
  expect(loss.y).toBeGreaterThanOrEqual(gain.y + gain.height - 1.5);
});

test('cash flow: this month’s estimate says when the bills couldn’t be read, and tries again', async ({ page }) => {
  let broken = true;
  await page.route('**/api/recurring', route =>
    broken ? route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }) : route.continue(),
  );
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Spending');
  const card = page.locator('#cash-flow-pace');
  await expect(card).toContainText('this month’s estimate');
  await expect(card.locator('[aria-busy="true"]')).toHaveCount(0);
  broken = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.locator('.pace-total')).toContainText(/≈ .+/);
});
