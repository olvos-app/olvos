// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the review of transactions asks about: matches, large payments and new ones to confirm.
import { expect, test } from './clock';
import { moreTab } from './controls';

test('matches: a suggested refund is reviewed, and undo puts it back', async ({ page }) => {
  const rows = [
    {
      id: 'buy',
      date: '2026-10-05',
      description: 'QORVEX STORE',
      amount: '40.00',
      kind: 'Expense',
      category: 'Shopping',
    },
    {
      id: 'back',
      date: '2026-10-09',
      description: 'QORVEX REFUND',
      amount: '40.00',
      kind: 'Income',
      category: 'Other income',
    },
  ].map(t => ({ ...t, accountId: 'bank' }));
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
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: /^Review \d+ items?$/ }).click();
  await page
    .getByRole('dialog', { name: 'To review' })
    .getByRole('button', { name: /possible transfer/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Review matches' });
  await expect(dialog.getByText(/Refund of a purchase/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog.getByText('Confirmed')).toBeVisible();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: 'Confirm' })).toBeVisible();
});

test('large payments: one question each, and it can be undone', async ({ page }) => {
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
  const months = ['2026-06', '2026-07', '2026-08', '2026-09'];
  const rows = [
    ...months.map((m, i) => ({
      id: `s${i}`,
      accountId: 'bank',
      date: `${m}-10`,
      description: 'QORVEX MARKET',
      amount: '300.00',
      kind: 'Expense',
      category: 'Groceries',
    })),
    {
      id: 'big',
      accountId: 'bank',
      date: '2026-10-05',
      description: 'Withdrawal of deposit',
      amount: '40000.00',
      kind: 'Income',
      category: 'Other income',
    },
  ];
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  // The large payment needs you now, so the inbox counts it.
  // In the top bar on a wide screen, at the top of More on a phone.
  const phone = page.viewportSize()!.width <= 600;
  if (phone) await moreTab(page).click();
  // A phone's More names it with the count beside it.
  const inbox = phone
    ? page.getByRole('group', { name: 'Waiting for a look' }).getByRole('button', { name: /^Inbox \d+$/ })
    : page.getByRole('button', { name: /^Inbox \(\d+ needs? you\)$/ }).filter({ visible: true });
  await expect(inbox).toBeVisible();
  if (phone) await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Review \d+ items?$/ }).click();
  await page.getByRole('dialog', { name: 'To review' }).getByRole('button', { name: '1 large payment' }).click();
  const dialog = page.getByRole('dialog', { name: 'Large payments' });
  await dialog.getByRole('button', { name: 'Money I moved' }).click();
  await expect(dialog.getByText(/not income or spending/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: 'Money I moved' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Money I moved' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('1 large payment reviewed')).toBeVisible();
});

test('to review: confirm new transactions one at a time or all at once, and undo', async ({ page }) => {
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
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: [] },
  });
  expect(saved.ok()).toBeTruthy();
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const csv = [
    'date,description,amount,type,category,external_id',
    `${day},Corner Cafe,4.20,Expense,Food,r1`,
    `${day},Book Shop,18.00,Expense,Shopping,r2`,
    `${day},Bus Pass,30.00,Expense,Transport,r3`,
  ].join('\n');
  const imported = await page.request.post(`/api/import/commit`, {
    data: { name: 'list.csv', text: csv, accountId: 'bank' },
  });
  expect(imported.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: /^Review \d+ items?$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'To review' });
  await dialog.getByRole('button', { name: 'Confirm Bus Pass' }).click();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: 'Confirm Bus Pass' })).toBeVisible();
  await dialog.getByRole('button', { name: 'All look right' }).click();
  await expect(dialog.getByText('All new transactions confirmed.')).toBeVisible();
  // Undone, the list is read again: waited for, so what comes next isn't in it.
  const reread = page.waitForResponse('**/api/review');
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await (await reread).finished();
  await expect(dialog.getByRole('button', { name: 'Confirm Bus Pass' })).toBeVisible();
  // A payment that arrives while the list is open was never shown, so it isn't confirmed with the rest. The app reads
  // the list again by itself when one does: held back until the press, as on a slow connection.
  const pressed = page.waitForRequest('**/api/review/confirm-all');
  await page.route('**/api/review', async route => {
    await pressed;
    await route.fallback();
  });
  const late = await page.request.post(`/api/import/commit`, {
    data: {
      name: 'late.csv',
      text: `${csv.split('\n')[0]}\n${day},Night Bus,2.50,Expense,Transport,r4`,
      accountId: 'bank',
    },
  });
  expect(late.ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'All look right' }).click();
  await expect(dialog.getByRole('button', { name: /^Confirm / })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Confirm Night Bus' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  const inbox = await (await page.request.post(`/api/inbox`, { data: { currency: 'EUR' } })).json();
  expect(inbox.items.map((item: { key: string }) => item.key)).not.toContain('new');
});
