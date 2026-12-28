// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The account a card is repaid from: set on the card, and the repayment then leaves that account's line.
import { expect, test } from './clock';
import { accountAction, chooseView } from './controls';
import { loadWorkspace } from './setup';

const manual = (id: string, name: string, kind: string, amount: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...extra,
});

test('a card repaid from a set account: its repayment leaves that account, which is named when it falls short', async ({
  page,
}) => {
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      manual('everyday', 'Everyday', 'Cash', '250.00'),
      manual('savings', 'Savings', 'Cash', '5000.00'),
      manual('card', 'Credit card', 'Debt', '300.00', { repaymentDay: 25 }),
    ],
    // One old purchase, so the page has something to show; too little to change the forecast's story.
    transactions: [
      {
        id: 't1',
        accountId: 'savings',
        date: '2026-09-12',
        description: 'Market',
        amount: '10.00',
        kind: 'Expense',
        category: 'Groceries',
      },
    ],
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  const part = card.getByRole('region', { name: 'Account by account' });
  const everyday = part.getByRole('listitem').filter({ hasText: 'Everyday' });
  // No payer set: the repayment counts in the total, on no account.
  await expect(everyday).toContainText('No bills or income seen on it');
  await expect(part.getByRole('status')).toHaveCount(0);
  await expect(part).toContainText(/Shared across accounts: .*€300\.00 of card repayments\./);
  await card.getByText('Card repayments it counts').click();
  await expect(card).toContainText('Its paying account isn’t known: set it on the card');

  await page.goto('/#/assets');
  await accountAction(page, 'Credit card', 'Edit');
  const dialog = page.getByRole('dialog');
  // The card already has something optional set, so those fields are open.
  await dialog.getByRole('combobox', { name: 'Repaid from', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText(['Not set', 'Everyday', 'Savings']);
  await page.getByRole('option', { name: 'Everyday' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const kept = (await (await page.request.get('/api/workspace')).json()).accounts.find(
    (a: { id: string }) => a.id === 'card',
  );
  expect(kept.paidFrom).toBe('everyday');

  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  await expect(everyday).toContainText('€300.00 of card repayments');
  await expect(everyday.getByRole('status')).toHaveText(
    'What leaves it takes it below zero on Oct 25; at its lowest, on Oct 25, it is short by €50.00.',
  );
  await expect(part).not.toContainText('Shared across accounts: €9.86 of everyday spending, €300.00');
  // The total stays healthy: only the account is short.
  await expect(card.getByText('Stays at or above zero', { exact: true })).toBeVisible();
  await card.getByText('Card repayments it counts').click();
  await expect(card).toContainText('Paid from Everyday, as set on the card');

  // The paying account is hidden later: the choice stays on the card through an unrelated edit.
  const workspace = await (await page.request.get('/api/workspace')).json();
  const was = workspace.accounts.find((a: { id: string }) => a.id === 'everyday');
  const hide = { demo: false, change: [{ was, now: { ...was, status: 'hidden' } }] };
  expect((await page.request.post('/api/workspace/change', { data: hide })).ok()).toBeTruthy();
  await page.goto('/#/assets');
  await page.reload();
  await accountAction(page, 'Credit card', 'Edit');
  await expect(dialog.getByRole('combobox', { name: 'Repaid from', exact: true })).toContainText('Everyday');
  await dialog.getByLabel('Name').fill('Credit card renamed');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const after = (await (await page.request.get('/api/workspace')).json()).accounts.find(
    (a: { id: string }) => a.id === 'card',
  );
  expect([after.name, after.paidFrom]).toEqual(['Credit card renamed', 'everyday']);
});

test('a chosen payer stays chosen when accounts added elsewhere make the list long enough to search', async ({
  page,
}) => {
  const cash = (n: number) => manual(`cash${n}`, `Synthetic cash ${n}`, 'Cash', '100.00');
  const accounts = Array.from({ length: 9 }, (_, i) => cash(i + 1));
  const card = manual('card', 'Credit card', 'Debt', '300.00', { repaymentDay: 25 });
  await loadWorkspace(page, { version: 1, demo: false, accounts: [...accounts, card], transactions: [] });
  await page.goto('/#/assets');
  await accountAction(page, 'Credit card', 'Edit');
  const dialog = page.getByRole('dialog', { name: /Credit card|account/i });
  const payer = dialog.getByRole('combobox', { name: 'Repaid from', exact: true });
  await payer.click();
  await page.getByRole('option', { name: 'Synthetic cash 3', exact: true }).click();
  // A tenth account arrives while the dialog is open: the list is read again, now with a search.
  const more = { demo: false, add: [cash(10)] };
  const added = await page.request.post('/api/workspace/change', { data: more });
  expect(added.ok(), await added.text()).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await payer.click();
  await expect(page.getByRole('option')).toHaveCount(11);
  await page.keyboard.press('Escape');
  await expect(payer).toContainText('Synthetic cash 3');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const kept = (await (await page.request.get('/api/workspace')).json()).accounts.find(
    (a: { id: string }) => a.id === 'card',
  );
  expect(kept.paidFrom).toBe('cash3');
});
