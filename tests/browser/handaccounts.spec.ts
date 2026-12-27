// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash and debts added by hand open a page of their own, with their values and the way to their payments.
import { expect, test } from './clock';
import { pageAction } from './controls';
import { loadWorkspace } from './setup';

const manual = (id: string, name: string, kind: string, amount: string) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
});

test('a cash account and a debt added by hand each open their own page, the debt shown as owed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [manual('wallet', 'Wallet', 'Cash', '80.00'), manual('loan', 'Car loan', 'Debt', '4000.00')],
    transactions: [],
  });
  await page.goto('/#/assets');
  await page.getByRole('button', { name: /^Wallet/ }).click();
  await expect(page).toHaveURL(/#\/assets\/wallet$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Wallet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update value' })).toBeVisible();
  await pageAction(page, 'Transactions');
  await expect(page).toHaveURL(/#\/cash-flow\/wallet$/);

  await page.goto('/#/assets');
  await page.getByRole('button', { name: /^Car loan/ }).click();
  await expect(page).toHaveURL(/#\/assets\/loan$/);
  await expect(page.locator('.stat').first()).toContainText('Owed now€4,000.00');
  // A debt's page speaks of what is owed, and its terms are added from here.
  await expect(page.getByRole('list', { name: 'Balances recorded' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Values you entered' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit terms' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
