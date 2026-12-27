// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sorting transactions into categories, and what the review asks about.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

test('sort uncategorised: groups by merchant across branches, one choice sorts the group, undo restores it', async ({
  page,
}) => {
  const shops = ['QORVEX MARKET', 'BLIMTOR HAUS', 'GRANVEL TOR'];
  const transactions = shops.flatMap((shop, i) =>
    ['NORTH', 'HARBOUR'].map((branch, j) => ({
      id: `s${i}${j}`,
      accountId: 'bank',
      date: `2026-10-1${i}`,
      description: `CARD POS ${shop} ${branch} 0000****${i}${j}`,
      amount: '12.40',
      kind: 'Expense',
      category: 'Uncategorized',
    })),
  );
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
    data: { version: 1, demo: false, accounts: [account], transactions },
  });
  expect(saved.ok()).toBeTruthy();

  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Sort 6 uncategorised' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sort uncategorised' });
  await expect(dialog.getByRole('combobox', { name: 'Category for Blimtor Haus' })).toBeVisible();
  await expect(dialog.getByRole('combobox')).toHaveCount(3);

  await dialog.getByRole('combobox', { name: 'Category for Blimtor Haus' }).click();
  await page.getByRole('option', { name: 'Groceries', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('2 of 6 transactions sorted.');
  await dialog.getByRole('button', { name: 'Undo Blimtor Haus' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Category for Blimtor Haus' })).toBeVisible();

  await dialog.getByRole('combobox', { name: 'Category for Qorvex Market' }).click();
  await page.getByRole('option', { name: 'Shopping', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /Shopping/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Category: Uncategorized. Change' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Text to match' })).toHaveValue(/^(granvel tor|blimtor haus)$/);
  await expect(page.getByRole('status').filter({ hasText: '2 transactions' })).toBeVisible();
});

test('sort uncategorised: with an AI provider set up, "Sort for me" sorts what it can and says how many', async ({
  page,
}) => {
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
  const transactions = ['QORVEX MARKET', 'BLIMTOR HAUS', 'GRANVEL TOR'].map((shop, i) => ({
    id: `a${i}`,
    accountId: 'bank',
    date: `2026-10-1${i}`,
    description: shop,
    amount: '12.40',
    kind: 'Expense',
    category: 'Uncategorized',
  }));
  expect(
    (
      await page.request.post(`/api/workspace`, {
        data: { version: 1, demo: false, accounts: [account], transactions },
      })
    ).ok(),
  ).toBeTruthy();
  // The provider is a stand-in: the server's own sorting is covered in tests/server/cashflow/autocategory.test.mjs.
  let ran = false;
  await page.route('**/api/categories/auto', route =>
    route.fulfill({ json: { enabled: true, available: true, last: null } }),
  );
  await page.route('**/api/categories/auto/run', async route => {
    ran = true;
    await page.request.post(`/api/categories/rule`, { data: { match: 'qorvex market', category: 'Groceries' } });
    await page.request.post(`/api/categories/rule`, { data: { match: 'blimtor haus', category: 'Shopping' } });
    await route.fulfill({ json: { status: 'done', sorted: 2, asked: 3, enabled: true, available: true } });
  });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Sort 3 uncategorised' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sort uncategorised' });
  await expect(dialog.getByText('Only merchant names are sent.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Sort for me', exact: true }).click();
  await expect(dialog.getByText('2 transactions sorted for you. The rest are yours to pick.')).toBeVisible();
  expect(ran).toBeTruthy();
  await expect(dialog.getByRole('combobox')).toHaveCount(1);
  await expect(dialog.getByRole('combobox', { name: 'Category for Granvel Tor' })).toBeVisible();
});

test('sort uncategorised: card lines the bank sends without a merchant take one category for the account, and can be undone', async ({
  page,
}) => {
  const card = {
    id: 'card',
    name: 'Example card',
    institution: 'Example Bank',
    kind: 'Debt',
    currency: 'EUR',
    amount: '120.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const transactions = [0, 1, 2, 3].map(i => ({
    id: `n${i}`,
    accountId: 'card',
    date: `2026-10-1${i}`,
    description: 'Card purchase',
    amount: '10.00',
    kind: 'Expense',
    category: 'Uncategorized',
  }));
  expect(
    (
      await page.request.post(`/api/workspace`, {
        data: { version: 1, demo: false, accounts: [card], transactions },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Sort 4 uncategorised' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sort uncategorised' });
  const lines = dialog.getByRole('list', { name: 'Lines without a merchant, by account' });
  await expect(lines.getByRole('listitem')).toHaveCount(1);
  await expect(lines).toContainText('Example card, no merchant');
  await expect(dialog.getByRole('combobox')).toHaveCount(1);
  await dialog.getByRole('combobox', { name: 'Category for Example card, no merchant' }).click();
  await expect(page.getByRole('option', { name: 'Internal transfer', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Shopping', exact: true }).click();
  await expect(lines.getByRole('listitem')).toContainText('Shopping');
  const sorted = await page.request.get(`/api/categories/groups`);
  expect((await sorted.json()).total).toBe(0);
  await lines.getByRole('button', { name: 'Undo Example card, no merchant' }).click();
  await expect(dialog.getByRole('combobox')).toHaveCount(1);
  expect((await (await page.request.get(`/api/categories/groups`)).json()).total).toBe(4);
  // Set from the account's own settings instead.
  const [was] = (await (await page.request.get(`/api/workspace`)).json()).accounts;
  const edited = await page.request.post(`/api/workspace/change`, {
    data: { demo: false, change: [{ was, now: { ...was, unnamedCategory: 'Groceries' } }] },
  });
  expect(edited.ok()).toBeTruthy();
  const { undoToken } = await edited.json();
  expect((await (await page.request.get(`/api/categories/groups`)).json()).total).toBe(0);
  expect((await page.request.post(`/api/workspace/undo`, { data: { token: undoToken } })).ok()).toBeTruthy();
  expect((await (await page.request.get(`/api/categories/groups`)).json()).total).toBe(4);
});

test('sort uncategorised: Done updates the page, for a choice still being saved and for what "Sort for me" did', async ({
  page,
}) => {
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
  const transactions = ['VELDRIN MARKET', 'TORBEX HAUS', 'MISKAR TOR'].map((description, i) => ({
    id: `d${i}`,
    accountId: 'bank',
    date: `2026-10-1${i}`,
    description,
    amount: '12.40',
    kind: 'Expense',
    category: 'Uncategorized',
  }));
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account], transactions });
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/categories/rule', async route => {
    await held;
    await route.continue();
  });
  await page.route('**/api/categories/auto', route => route.fulfill({ json: { enabled: true, available: true } }));
  await page.route('**/api/categories/auto/run', async route => {
    await page.request.post('/api/categories/rule', { data: { match: 'veldrin market', category: 'Groceries' } });
    await route.fulfill({ json: { status: 'done', sorted: 1, asked: 2, enabled: true, available: true } });
  });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Sort 3 uncategorised' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sort uncategorised' });
  await dialog.getByRole('combobox', { name: 'Category for Torbex Haus' }).click();
  await page.getByRole('option', { name: 'Shopping', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sort 3 uncategorised' })).toBeVisible();
  release();
  await page.getByRole('button', { name: 'Sort 2 uncategorised' }).click();
  await dialog.getByRole('button', { name: 'Sort for me' }).click();
  await expect(dialog.getByText('1 transaction sorted', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Sort 1 uncategorised' })).toBeVisible();
});
