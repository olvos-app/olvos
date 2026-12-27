// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bill added by hand is matched to the payment that paid it, and a wrong or missing match can be set right.
import { expect, test } from './clock';

const account = {
  id: 'bank',
  name: 'Everyday',
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '2500.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
};
// The date as the browser's locale writes it: "2 Oct" or "Oct 2".
const on = (prefix: string, day: number) => new RegExp(`${prefix} (${day} Oct|Oct ${day})\\b`, 'i');
const paid = (id: string, date: string, description: string, amount: string) => ({
  id,
  accountId: 'bank',
  date,
  description,
  amount,
  kind: 'Expense',
  category: 'Housing',
});

test('a hand-added bill shows as paid, and its payment can be taken back or chosen', async ({ page }) => {
  const workspace = {
    version: 1,
    demo: false,
    accounts: [account],
    transactions: [
      paid('rent', '2026-10-02', 'HARBOUR LETTINGS', '800.00'),
      // Two payments of the garage's exact amount and no name: matching won't guess between them.
      paid('so1', '2026-10-03', 'STANDING ORDER 18', '60.00'),
      paid('so2', '2026-10-04', 'STANDING ORDER 19', '60.00'),
    ],
  };
  const loaded = await page.request.post('/api/workspace/replace', { data: { confirm: 'REPLACE', workspace } });
  expect(loaded.ok()).toBeTruthy();
  for (const bill of [
    { name: 'Harbour Rent', amount: '800', start: '2026-10-01' },
    { name: 'Garage', amount: '60', start: '2026-10-03' },
  ]) {
    const added = await page.request.post('/api/recurring/add', {
      data: { ...bill, currency: 'EUR', cadence: 'monthly' },
    });
    expect(added.ok()).toBeTruthy();
  }

  await page.goto('/#/cash-flow');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
  const row = (name: string) => card.locator('li', { has: page.getByRole('button', { name: `Manage ${name}` }) });
  await expect(row('Harbour Rent')).toContainText(on('paid', 2));
  await expect(row('Garage')).not.toContainText(/paid/i);

  // The garage: two payments of its amount, neither likely, and one chosen in one press.
  await row('Garage').getByRole('button', { name: 'Manage Garage' }).click();
  let dialog = page.getByRole('dialog', { name: 'Garage' });
  let choices = dialog.getByRole('group', { name: 'Which payment paid it?' });
  await expect(choices.getByRole('button')).toHaveCount(2);
  await expect(choices.getByText('Likely')).toHaveCount(0);
  await choices.getByRole('button', { name: /Standing Order 18/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row('Garage')).toContainText(on('paid', 3));

  // Taken back: that payment is never offered again, and the one left is likely but waits to be chosen.
  await row('Garage').getByRole('button', { name: 'Manage Garage' }).click();
  dialog = page.getByRole('dialog', { name: 'Garage' });
  await expect(dialog.getByText(on('Paid', 3))).toBeVisible();
  await dialog.getByRole('button', { name: 'Not this payment' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row('Garage')).not.toContainText(/paid/i);
  await row('Garage').getByRole('button', { name: 'Manage Garage' }).click();
  dialog = page.getByRole('dialog', { name: 'Garage' });
  choices = dialog.getByRole('group', { name: 'Which payment paid it?' });
  await expect(choices.getByRole('button')).toHaveCount(1);
  await choices.getByRole('button', { name: /Standing Order 19.*Likely/ }).click();
  await expect(row('Garage')).toContainText(on('paid', 4));
  await expect(row('Harbour Rent')).toContainText(on('paid', 2));
});
