// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Income from investments: who paid, when, and the year it adds up to.
import { expect, test } from './clock';
import { chartStyles, chooseView } from './controls';

test('picking a month on the income chart names who paid in it', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const income = page.locator('section', { has: page.getByRole('heading', { name: 'Dividends', exact: true }) });
  await expect(income.getByRole('heading', { name: 'Biggest payers', exact: true })).toBeVisible();
  // One scale for all payers: the first, the biggest, fills its track.
  const payerBars = income.locator('.income-payers .bar-row');
  expect(await payerBars.count()).toBeGreaterThan(1);
  // Each payer as holdings show it: its logo, its ticker and its name beneath, from the holdings already saved.
  await expect(payerBars.first().locator('.identity strong')).toHaveText(/^[A-Z]{2,5}$/);
  await expect(payerBars.first().locator('.identity small').first()).not.toBeEmpty();
  const widths = await payerBars.evaluateAll(rows =>
    rows.map(row => (row.lastElementChild as HTMLElement).firstElementChild!.getBoundingClientRect().width),
  );
  expect(widths[0]).toBeGreaterThan(widths.at(-1)!);
  await expect(income.locator('.performance').filter({ hasText: 'Yield on cost' })).toContainText(/\d+\.\d%/);
  const bars = income.getByRole('group', { name: 'Monthly values', exact: true }).getByRole('button');
  // The demo pays every third month; each bar's full month and figures are in its hidden description.
  const labels = await bars.evaluateAll(els => els.map(el => el.querySelector('.sr-only')?.textContent ?? ''));
  const paid = labels.findIndex(l => !/dividends €0\.00$/.test(l));
  const unpaid = labels.findIndex(l => /dividends €0\.00$/.test(l));
  expect(paid).toBeGreaterThanOrEqual(0);
  expect(unpaid).toBeGreaterThanOrEqual(0);
  const month = labels[paid].split(':')[0];
  await bars.nth(paid).click();
  await expect(income.getByRole('heading', { name: `Paid in ${month}` })).toBeVisible();
  await expect(income.locator('.fee-list li').first()).toContainText(/dividend|[A-Z]{2,}/i);
  await bars.nth(unpaid).click();
  await expect(income.getByText('Nothing was paid that month.')).toBeVisible();
  await income.getByRole('button', { name: 'Unpin month' }).click();
  await expect(income.getByRole('heading', { name: 'Biggest payers', exact: true })).toBeVisible();
});

test('a month with a payment no exchange rate converts never says nothing was paid', async ({ page }) => {
  await page.route('**/api/dividends', async route => {
    const answer = await (await route.fetch()).json();
    const past = answer.past.map((m: { payers: unknown[] }) => (m.payers.length ? m : { ...m, incomplete: true }));
    await route.fulfill({ json: { ...answer, past } });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const income = page.locator('section', { has: page.getByRole('heading', { name: 'Dividends', exact: true }) });
  const bars = income.getByRole('group', { name: 'Monthly values', exact: true }).getByRole('button');
  await expect(bars.first()).toBeVisible();
  const labels = await bars.evaluateAll(els => els.map(el => el.querySelector('.sr-only')?.textContent ?? ''));
  await bars.nth(labels.findIndex(l => /dividends €0\.00$/.test(l))).click();
  await expect(income.getByText('A payment that month has no exchange rate, so it’s left out.')).toBeVisible();
  await expect(income.getByText('Nothing was paid that month.')).toHaveCount(0);
});

test('Income is one band on a wide card: figures and payers beside the year, drawn only as columns or a table', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await chooseView(page, 'Income and costs');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Dividends', exact: true }) })
    .first();
  await expect(card.locator('.income-months')).toBeVisible();
  const summary = (await card.locator('.income-summary').boundingBox())!;
  const months = (await card.locator('.income-months').boundingBox())!;
  expect(months.x).toBeGreaterThan(summary.x + summary.width - 1);
  expect(Math.abs(months.y - summary.y)).toBeLessThan(2);
  const styles = card.getByRole('group', { name: /chart type/ });
  const offered = await chartStyles(styles);
  expect(offered).toEqual(expect.arrayContaining(['Columns', 'Table']));
  expect(offered).not.toContain('Line');
  expect(offered).not.toContain('Area');
  await page.setViewportSize({ width: 390, height: 844 });
  const stacked = (await card.locator('.income-months').boundingBox())!;
  const above = (await card.locator('.income-summary').boundingBox())!;
  expect(stacked.y).toBeGreaterThan(above.y + above.height - 1);
});
