// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A synced card whose bank sends purchases as money in: one switch on the card reads its rows the other way round.
import { expect, test } from './clock';
import { accountAction } from './controls';
import { loadWorkspace } from './setup';

test('a synced card’s purchases that arrived as repayments become spending with one switch', async ({ page }) => {
  const card = {
    id: 'card',
    name: 'Sample Card',
    institution: 'Sample Bank',
    kind: 'Debt',
    currency: 'EUR',
    amount: '400.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
    source: {
      providerId: 'enablebanking',
      connectionId: 'conn',
      externalAccountId: 'ext',
      asOf: '2026-10-20T08:00:00.000Z',
    },
  };
  const purchase = {
    id: 'p1',
    accountId: 'card',
    date: '2026-10-10',
    description: 'SAMPLE BOOKSHOP',
    amount: '24.00',
    kind: 'Transfer',
    category: 'Card repayment',
    externalId: 'p1',
    sourceEvidence: { externalId: 'p1', date: '2026-10-10', dateBasis: 'booking', amount: '24.00', currency: 'EUR' },
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [card], transactions: [purchase] });
  const row = async () =>
    (await (await page.request.post('/api/transactions', { data: { accountId: 'card' } })).json()).rows[0];
  expect((await row()).kind).toBe('Transfer');
  await page.goto('/#/assets');
  await accountAction(page, 'Sample Card', 'Edit');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('More options', { exact: true }).click();
  const box = dialog.getByRole('switch', { name: 'Purchases arrive as money in' });
  await expect(box).not.toBeChecked();
  // Drawn whole: its thumb travels inside the track.
  const { width, height } = (await box.boundingBox())!;
  expect([Math.round(width), Math.round(height)]).toEqual([42, 24]);
  await box.check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await row()).kind).toBe('Expense');
  // Opened again, the More options holding the switch open by themselves.
  await accountAction(page, 'Sample Card', 'Edit');
  await expect(page.getByRole('dialog').getByRole('switch', { name: 'Purchases arrive as money in' })).toBeChecked();
});

test('a card kept after its connection went keeps its switch when edited', async ({ page }) => {
  const card = {
    id: 'card',
    name: 'Old Card',
    institution: 'Sample Bank',
    kind: 'Debt',
    currency: 'EUR',
    amount: '400.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
    purchasesAsCredits: true,
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [card], transactions: [] });
  await page.goto('/#/assets');
  await accountAction(page, 'Old Card', 'Edit');
  const dialog = page.getByRole('dialog');
  // Not synced any more: the switch isn't offered, and saving another change doesn't drop it.
  await expect(dialog.getByRole('switch', { name: 'Purchases arrive as money in' })).toHaveCount(0);
  await dialog.getByLabel('Name', { exact: true }).fill('Old Card, kept');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await (await page.request.get('/api/workspace')).json()).accounts.find(
    (a: { id: string }) => a.id === 'card',
  );
  expect(saved.name).toBe('Old Card, kept');
  expect(saved.purchasesAsCredits).toBe(true);
});
