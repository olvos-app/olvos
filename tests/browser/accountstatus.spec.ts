// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hidden and archived accounts: out of today's totals and lists, kept, and one click from coming back.
import { localDate } from '../../shared/core/period.mjs';
import { expect, test } from './clock';
import { accountAction } from './controls';
import { loadWorkspace } from './setup';

const manual = (id: string, name: string, kind: string, amount: string) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: localDate(),
  fxDate: localDate(),
});

test('hide an account, bring it back, and archive a closed one', async ({ page }) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      manual('everyday', 'Everyday', 'Cash', '1000.00'),
      manual('old', 'Old savings', 'Cash', '500.00'),
      manual('card', 'Travel card', 'Debt', '200.00'),
    ],
    transactions: [],
  });
  await page.goto('/#/assets');
  const netWorth = page.locator('.stat').filter({ hasText: 'Net worth' });
  await expect(netWorth).toContainText('1,300');
  await expect(page.getByRole('group', { name: 'Show', exact: true })).toHaveCount(0);

  await accountAction(page, 'Old savings', 'Edit');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'In totals', exact: true }).click();
  await page.getByRole('option', { name: /^Hidden/ }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(netWorth).toContainText('800');
  await expect(page.getByRole('button', { name: /^Old savings/ })).toHaveCount(0);
  const show = page.getByRole('group', { name: 'Show', exact: true });
  await expect(show.getByRole('button', { name: 'Hidden (1)', exact: true })).toBeVisible();

  await show.getByRole('button', { name: 'Hidden (1)', exact: true }).click();
  await expect(page.getByText('Hidden accounts keep syncing')).toBeVisible();
  await page.getByRole('button', { name: 'Show Old savings again', exact: true }).click();
  await expect(netWorth).toContainText('1,300');
  await expect(page.getByRole('button', { name: /^Old savings/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Show', exact: true })).toHaveCount(0);

  // The card was closed today: archived, it leaves today's totals.
  await accountAction(page, 'Travel card', 'Edit');
  await dialog.getByRole('combobox', { name: 'In totals', exact: true }).click();
  await page.getByRole('option', { name: /^Archived/ }).click();
  await expect(dialog.getByLabel('Closed on')).toHaveValue(localDate());
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(netWorth).toContainText('1,500');
  await show.getByRole('button', { name: 'Archived (1)', exact: true }).click();
  await expect(page.getByText(/^Closed /)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen Travel card', exact: true })).toBeVisible();

  const saved = await (await page.request.get('/api/workspace')).json();
  const card = saved.accounts.find((a: { id: string }) => a.id === 'card');
  expect([card.status, card.archivedOn]).toEqual(['archived', localDate()]);
});
