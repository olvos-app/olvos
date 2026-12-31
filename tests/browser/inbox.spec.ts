// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The inbox in the shell: one list of open questions, set aside and brought back, and an honest empty state.
import { expect, test } from './clock';
import { moreTab, openFromBar } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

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
const recent = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const open = (id: string) => ({
  id,
  accountId: 'bank',
  date: recent,
  description: `Corner shop ${id}`,
  amount: '12.00',
  kind: 'Expense',
  category: 'Uncategorized',
});

test('a phone shows one question at a time, sets it aside for a week, and brings it back', async ({ page }) => {
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [open('a'), open('b')] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/overview');
  // On a phone the inbox is in More, whose tab says something waits.
  await expect(moreTab(page)).toHaveAccessibleName(/^More pages, \d+ waiting for a look$/);
  await openFromBar(page, 'inbox');
  const dialog = page.getByRole('dialog', { name: 'Inbox', exact: true });
  const question = dialog.getByRole('listitem').filter({ hasText: '2 transactions without a category' });
  // One at a time, once the questions are read: find it by stepping through, as a person would.
  await expect(dialog.getByText(/^(Needs you|Can wait), \d+ of \d+$/)).toBeVisible();
  for (let step = 0; step < 10 && !(await question.isVisible()); step++) {
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(question).toBeVisible();
  await expect(question).toContainText('Affects: Money out');
  await question.getByRole('button', { name: 'Ask again about 2 transactions without a category in a week' }).click();
  await expect(dialog.getByText('2 transactions without a category set aside.')).toBeVisible();
  await expect(question).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  // Undo shows the question it brought back.
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page).toHaveURL(/cash-flow\?review=sort/);
  await expect(dialog).not.toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a wide screen questions are grouped, and a dismissed one stays away after a reload', async ({ page }) => {
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions: [open('a')] });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await openFromBar(page, 'inbox');
  const dialog = page.getByRole('dialog', { name: 'Inbox', exact: true });
  const needsYou = dialog.getByRole('region', { name: 'Needs you' });
  const question = needsYou.getByRole('listitem').filter({ hasText: '1 transaction without a category' });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Dismiss 1 transaction without a category' }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog.getByText(/set aside until/)).toBeVisible();
  await page.reload();
  await openFromBar(page, 'inbox');
  await expect(dialog.getByText('1 transaction without a category')).toHaveCount(0);
});

test("with nothing connected the inbox says what it can't check, not that all is well", async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/overview');
  await openFromBar(page, 'inbox');
  const dialog = page.getByRole('dialog', { name: 'Inbox', exact: true });
  await expect(dialog.getByRole('region', { name: 'Some things can’t be checked' })).toBeVisible();
  await expect(dialog.getByText('No accounts yet, so there is nothing to check.')).toBeVisible();
  await expect(dialog.getByText('Nothing needs you')).toHaveCount(0);
});

test('an overdraft that may be a debt kept by hand is asked about by its account’s name', async ({ page }) => {
  const line = {
    ...account,
    id: 'o',
    name: 'Everyday overdraft',
    kind: 'Debt',
    type: 'overdraft',
    overdraftOf: 'bank',
  };
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      { ...account, amount: '0.00' },
      { ...line, amount: '50.00' },
      { ...account, id: 'hand', name: 'Owed to the bank', kind: 'Debt', amount: '50.00' },
    ],
    transactions: [],
  });
  await page.goto('/#/overview');
  await expect(page.locator('main').getByText('Everyday’s overdraft now counts as a debt')).toBeVisible();
  await expect(page.locator('main').getByText(/remove yours, or it counts twice/)).toBeVisible();
});
