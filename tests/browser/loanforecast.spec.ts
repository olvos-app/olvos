// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Loan repayments are transfers, not spending, but they take cash: the forecast lists them and the runway counts them.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

test('a loan repaid each month shows in the forecast and shortens the runway', async ({ page }) => {
  const today = new Date();
  const day = (offset: number, d: number) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, d)).toISOString().slice(0, 10);
  const date = today.toISOString().slice(0, 10);
  const account = (id: string, name: string, kind: string, amount: string, extra = {}) => ({
    id,
    name,
    institution: 'Manual',
    kind,
    currency: 'EUR',
    amount,
    fx: '1',
    asOf: date,
    fxDate: date,
    ...extra,
  });
  const transactions = [1, 2, 3, 4].flatMap(offset => [
    {
      id: `s${offset}`,
      accountId: 'bank',
      date: day(offset, 6),
      description: 'Corner shop',
      amount: '1000.00',
      kind: 'Expense',
      category: 'Groceries',
    },
    {
      id: `o${offset}`,
      accountId: 'bank',
      date: day(offset, 12),
      description: 'To home loan',
      amount: '800.00',
      kind: 'Transfer',
      category: 'Internal transfer',
    },
    {
      id: `l${offset}`,
      accountId: 'loan',
      date: day(offset, 12),
      description: 'From current account',
      amount: '800.00',
      kind: 'Transfer',
      category: 'Internal transfer',
    },
  ]);
  const workspace = {
    version: 1,
    demo: false,
    accounts: [
      account('bank', 'Current account', 'Cash', '6000.00'),
      account('loan', 'Home loan', 'Debt', '90000.00', { loan: { annualRate: 3 } }),
    ],
    transactions,
  };
  await loadWorkspace(page, workspace);
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const forecast = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await forecast.getByText('Loan repayments it counts').click();
  await expect(forecast).toContainText('Home loan, learned from past repayments');
  await expect(forecast).toContainText('Paid from Current account');
  const runway = page.locator('section', { has: page.getByRole('heading', { name: 'Cash runway' }) });
  await expect(runway).toContainText('That includes €800.00 of loan repayments a month.');
  // €6,000 of cash against €1,000 spent and €800 repaid a month.
  await expect(runway).toContainText('€1,800.00');
  await expect(runway.locator('.stat-answer')).toContainText('3.3');
});
