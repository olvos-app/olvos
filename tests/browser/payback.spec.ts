// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money paid back for a purchase: linked from the money's details, it counts as less spending, and can be unlinked.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test('a friend’s share of a dinner pays it back: less spending, no income, and the link can be removed', async ({
  page,
}) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: '2026-10-19',
    fx: '1',
    fxDate: '2026-10-19',
  };
  const rows = [
    {
      id: 'dinner',
      accountId: 'bank',
      date: '2026-10-03',
      description: 'VELDA BISTRO',
      amount: '120.00',
      kind: 'Expense',
      category: 'Food & drink',
    },
    {
      id: 'anna',
      accountId: 'bank',
      date: '2026-10-05',
      description: 'TRANSFER FROM A. SAMPLE',
      amount: '40.00',
      kind: 'Income',
      category: 'Payments to people',
    },
  ];
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: rows });
  await page.goto('/#/cash-flow?q=sample');
  const moneyIn = page.locator('.stat').filter({ hasText: 'Money in' });
  const moneyOut = page.locator('.stat').filter({ hasText: 'Money out' });
  await expect(moneyIn).toContainText('40.00');

  await page.getByRole('button', { name: 'Transfer', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Purchase it pays back' }).click();
  await page.getByRole('option', { name: /VELDA BISTRO/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(moneyIn).toContainText('€0.00');
  await expect(moneyOut).toContainText('80.00');

  await page.getByRole('button', { name: 'Transfer', exact: true }).click();
  await expect(dialog).toContainText(/Pays back VELDA BISTRO/);
  await dialog.getByRole('button', { name: 'Remove the link' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(moneyIn).toContainText('40.00');
  await expect(moneyOut).toContainText('120.00');
});
