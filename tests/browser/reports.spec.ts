// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow's reports: shaped and saved, each view, and what each says while it loads.
import { expect, test } from './clock';
import { cashFlowAction, choose } from './controls';
import { fitsWidth } from './setup';

test('a report being read for the first time says so on its card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [view, path] of [
    ['year', 'reports/year'],
    ['months', 'reports/months'],
    ['flow', 'reports/flow'],
  ]) {
    let release: () => void = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route(`**/api/${path}`, async route => {
      await held;
      await route.fallback();
    });
    await page.goto(`/#/cash-flow/reports?view=${view}`);
    await expect(page.getByRole('status').filter({ hasText: 'Loading report…' })).toBeVisible();
    release();
    await expect(page.getByText('Loading report…')).toHaveCount(0);
  }
});

test('reports: shape a report, save it, see the money flow and the year', async ({ page }) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const rows = [
    {
      id: 'p1',
      accountId: 'bank',
      date: day,
      description: 'ACME PAY',
      amount: '2000.00',
      kind: 'Income',
      category: 'Salary',
    },
    {
      id: 'p2',
      accountId: 'bank',
      date: day,
      description: 'QORVEX MARKET',
      amount: '300.00',
      kind: 'Expense',
      category: 'Groceries',
    },
  ];
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Reports');
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Groceries' })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const list = page.getByRole('list', { name: 'Saved reports' });
  await expect(list.getByRole('button', { name: 'Spending by category', exact: true })).toBeVisible();
  await list.getByRole('button', { name: 'Delete Spending by category' }).click();
  await choose(page, 'Report view', 'Money flow');
  await expect(page.getByRole('img', { name: /In: Salary/ })).toBeVisible();
  await choose(page, 'Report view', 'Net worth');
  await expect(page.getByRole('heading', { name: 'Net worth by month' })).toBeVisible();
  // A table on a wide screen, a list of months on a phone.
  await expect(
    page
      .locator('td, .nw-months summary')
      .filter({ hasText: /so far/ })
      .first(),
  ).toBeVisible();
  await choose(page, 'Report view', 'Year');
  await expect(page.getByText('Where it went')).toBeVisible();
});

test('a report by category draws each bar in its category’s colour', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow/reports');
  const rows = page.locator('tbody tr:has(.report-bar)');
  await expect(rows.first()).toBeVisible();
  const colours = await rows.evaluateAll(trs =>
    trs.map(tr => ({
      dot: getComputedStyle(tr.querySelector('.category-name i')!).backgroundColor,
      bar: getComputedStyle(tr.querySelector('.report-bar > span')!).backgroundColor,
    })),
  );
  expect(colours.length).toBeGreaterThan(1);
  for (const { dot, bar } of colours) expect(bar).toBe(dot);
  expect(new Set(colours.map(c => c.bar)).size).toBeGreaterThan(1);
});

test('reports that choose their own months show no page period', async ({ page }) => {
  await page.goto('/#/cash-flow/reports');
  const trigger = page.locator('.date-range-trigger:visible');
  await expect(trigger.first()).toBeVisible();
  for (const view of ['Net worth', 'Year', 'Tax year']) {
    await choose(page, 'Report view', view);
    await expect(trigger).toHaveCount(0);
  }
  await choose(page, 'Report view', 'Money flow');
  await expect(trigger.first()).toBeVisible();
  // Leaving Reports brings the period back on Cash flow.
  await choose(page, 'Report view', 'Year');
  await page.goto('/#/cash-flow');
  await expect(trigger.first()).toBeVisible();
});

test('Net worth by month keeps its explanation in the info tip, not under the table', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Net worth');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Net worth by month' }) });
  await expect(card.locator('.nw-months li').first()).toBeVisible();
  await expect(card).not.toContainText('growth index');
  await expect(card).not.toContainText('Saved is money in');
  await card.locator('.info-tip').first().click();
  await expect(page.getByText(/Saved is money in minus money out/)).toBeVisible();
});

test('on a phone, a month of Net worth by month opens to every figure the wide table has', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Net worth');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Net worth by month' }) });
  const month = card.locator('.nw-months li').first();
  // The month's own change leads; what markets and the rest did is one of the figures it opens to.
  await expect(month.locator('summary')).toContainText('Change');
  await expect(card.locator('table')).toHaveCount(0);
  const summary = month.locator('summary');
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(month.getByText('Saved', { exact: true })).toBeHidden();
  await summary.click();
  for (const name of ['Markets and other', 'Saved', 'Return', 'From peak', 'Index']) {
    await expect(month.getByText(name, { exact: true })).toBeVisible();
  }
  expect(await fitsWidth(page)).toBeTruthy();
});
