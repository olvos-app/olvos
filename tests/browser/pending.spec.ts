// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Pending money beside the figures, never in them: the month's spending, a budget and the month's pace, on a phone in
// the dark and on a wide screen.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { amounts, cashFlowAction, choose, chooseView, openFlow, openInputs } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

for (const { width, scheme } of [
  { width: 390, scheme: 'dark' as const },
  { width: 1440, scheme: 'light' as const },
]) {
  test(`pending spending is shown beside the month, a budget and the pace at ${width}px`, async ({ page }) => {
    const workspace = demoWorkspace();
    const today = new Date().toISOString().slice(0, 10);
    const pending = {
      id: 'pending-market',
      accountId: 'rev',
      date: today,
      description: 'Corner market',
      amount: '64.20',
      kind: 'Expense',
      category: 'Groceries',
      pending: true,
    };
    await loadWorkspace(page, { ...workspace, transactions: [...workspace.transactions, pending] });
    const limits = { currency: 'EUR', limits: { Groceries: '600' } };
    expect((await page.request.post('/api/budgets/save', { data: limits })).ok()).toBeTruthy();
    const month = await (
      await page.request.post('/api/cashflow', {
        data: { from: `${today.slice(0, 7)}-01`, to: today, currency: 'EUR' },
      })
    ).json();
    expect(month.pending.spending).toBe(64.2);

    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/cash-flow');
    const out = page.locator('.cash-summary .stat').filter({ hasText: 'Money out' });
    await expect(out.locator('small')).toHaveText('plus €64.20 pending');
    // The total is the settled spending only.
    // The figure itself, before what pressing it opens (said only to a screen reader).
    await expect(out.locator('strong .figure-explain > span').first()).toHaveText(
      new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(month.spending),
    );
    const budgets = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets', exact: true }) });
    await expect(budgets.getByRole('button', { name: /Groceries/ }).locator('.budget-pending')).toHaveText(
      'plus €64.20 pending',
    );
    const pace = page.locator('#cash-flow-pace');
    await expect(pace.locator('.pace-legend small')).toHaveText('plus €64.20 pending');
    // The list keeps its tag.
    await page.getByRole('textbox', { name: 'Search transactions' }).fill('Corner market');
    await expect(page.locator('.pending-tag').filter({ visible: true }).first()).toHaveText('Pending');
    expect(await fitsWidth(page)).toBeTruthy();

    // The Overview's money out tile says it too, under its settled total.
    await page.goto('/#/overview');
    await expect(page.locator('.kept-line')).toContainText('Some money is still pending');
    await openFlow(page);
    const tile = page.locator('.flow-tile.tone-out');
    await expect(tile.locator('.pending-note')).toHaveText('plus €64.20 pending');
    await expect(page.locator('.flow-tile.tone-in .pending-note')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(tile).toHaveCount(0);
    await page.goto('/#/cash-flow');
    await amounts(page, 'Hide');
    await expect(out.locator('small')).not.toHaveText(/\d/);
    await expect(pace.locator('.pace-legend small')).not.toHaveText(/\d/);
    await amounts(page, 'Show');
  });
}

test('a pending refund reads as less pending, and pending-only months fill nothing in on Planning', async ({
  page,
}) => {
  const today = new Date().toISOString().slice(0, 10);
  const month = (back: number) => {
    const d = new Date(`${today.slice(0, 7)}-10T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - back);
    return d.toISOString().slice(0, 10);
  };
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '900.00',
    asOf: today,
    fx: '1',
    fxDate: today,
  };
  const row = (id: string, date: string, amount: string, extra = {}) => ({
    id,
    accountId: 'bank',
    date,
    description: 'Synthetic shop',
    amount,
    kind: 'Expense',
    category: 'Groceries',
    pending: true,
    ...extra,
  });
  // Months of money in and out the bank hasn't booked, and one booked purchase with a pending refund this month.
  const transactions = [
    ...[1, 2, 3, 4, 5].flatMap(back => [
      row(`in${back}`, month(back), '2000.00', { kind: 'Income', category: 'Salary' }),
      row(`out${back}`, month(back), '300.00'),
    ]),
    row('meal', month(0), '100.00', { pending: false }),
    row('back', today, '40.00', { kind: 'Income', refundOf: 'meal' }),
  ];
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions });
  await page.goto('/#/cash-flow');
  const out = page.locator('.cash-summary .stat').filter({ hasText: 'Money out' });
  await expect(out.locator('small')).toHaveText('less €40.00 pending');
  // Last month's review, the money flow and the year say what is pending beside their figures.
  await chooseView(page, 'Review');
  const review = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await expect(review.locator('.pending-note')).toHaveText('Pending: €2,000.00 in, €300.00 out');
  await cashFlowAction(page, 'Reports');
  await choose(page, 'Report view', 'Money flow');
  await expect(page.locator('.pending-note')).toHaveText(/^Pending: .*40\.00 out$/);
  await choose(page, 'Report view', 'Year');
  await expect(page.locator('.pending-note')).toHaveText(/^Pending: €10,000\.00 in, .*out$/);
  // With pending rows only, there is no usual month: once the months are read, nothing says it starts from one.
  const pendingOnly = transactions.filter(t => t.pending !== false && !('refundOf' in t));
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: pendingOnly });
  const months = page.waitForResponse(response => response.url().includes('/api/cashflow/months'));
  await page.goto('/#/planning/growth');
  await months;
  await openInputs(page);
  const added = page.locator('label').filter({ hasText: 'Added each month' });
  await expect(added).toBeVisible();
  await expect(added).not.toContainText('Starts from what you keep on average');
  // Nothing booked to fill it from: the field stays empty, not 0.
  await expect(added.locator('input')).toHaveValue('');
});
