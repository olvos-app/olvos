// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The transaction list shows a readable merchant name; the bank's own text stays in the details and in search.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test('a bank description reads as a merchant name, and the original is one click away', async ({ page }) => {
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
  const row = {
    id: 'shop',
    accountId: 'bank',
    date: '2026-10-05',
    description: 'CARD POS QORVEX MARKET 1234 HARBOUR',
    amount: '42.00',
    kind: 'Expense',
    category: 'Groceries',
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [row] });
  await page.goto('/#/cash-flow');
  const name = page.getByRole('button', { name: 'Qorvex Market', exact: true });
  await expect(name).toBeVisible();
  await expect(name).toHaveAttribute('title', 'CARD POS QORVEX MARKET 1234 HARBOUR');
  await name.click();
  const dialog = page.getByRole('dialog', { name: 'Qorvex Market', exact: true });
  await expect(dialog.getByText('Original description: CARD POS QORVEX MARKET 1234 HARBOUR')).toBeVisible();
  await page.keyboard.press('Escape');
  // Search still finds the bank's own words.
  await page.getByRole('textbox', { name: 'Search transactions' }).fill('HARBOUR');
  await expect(name).toBeVisible();
});
