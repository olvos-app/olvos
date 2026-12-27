// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bill can carry the day its contract or offer ends; the inbox asks about it a month before, and opens the bill.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const workspace = {
  version: 1,
  demo: false,
  accounts: [
    {
      id: 'bank',
      name: 'Everyday',
      institution: 'Example Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '2500.00',
      asOf: '2026-10-20',
      fx: '1',
      fxDate: '2026-10-20',
    },
  ],
  transactions: [
    {
      id: 'shop',
      accountId: 'bank',
      date: '2026-10-05',
      description: 'Corner Grocer',
      amount: '42.00',
      kind: 'Expense',
      category: 'Groceries',
    },
  ],
};
// The date as the browser's locale writes it: "10 Nov" or "Nov 10".
const tenth = /(10 Nov|Nov 10)(?!\d)/;

test('a contract end set on a bill shows on its row, and the inbox asks about it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadWorkspace(page, workspace);
  expect(
    (
      await page.request.post('/api/recurring/add', {
        data: { name: 'Mobile Plan', amount: '20', start: '2026-10-25', cadence: 'monthly', currency: 'EUR' },
      })
    ).ok(),
  ).toBeTruthy();

  await page.goto('/#/cash-flow?section=insights');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Recurring payments' }) });
  await card.getByRole('button', { name: 'Manage Mobile Plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mobile Plan' });
  await dialog.getByLabel('Contract or offer ends (optional)').fill('2026-11-10');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
  const row = card.locator('li', { has: page.getByRole('button', { name: 'Manage Mobile Plan' }) });
  await expect(row).toContainText(new RegExp(`ends ${tenth.source}`));

  await page
    .getByRole('button', { name: /^Inbox( \(\d+ needs? you\))?$/ })
    .filter({ visible: true })
    .click();
  const inbox = page.getByRole('dialog', { name: 'Inbox', exact: true });
  const question = inbox.getByRole('listitem').filter({ hasText: 'Mobile Plan ends' });
  await expect(question).toContainText(tenth);
  await expect(question).toContainText('Check what it costs after, or cancel in time.');
  await question.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Mobile Plan' })).toBeVisible();
  await expect(
    page.getByRole('dialog', { name: 'Mobile Plan' }).getByLabel('Contract or offer ends (optional)'),
  ).toHaveValue('2026-11-10');
});
