// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Budgets on Cash flow: set, edited and followed through the month.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { amounts, chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('budgets: set up from usual spending in one step, then see what is left', async ({ page }) => {
  const now = new Date();
  const month = (back: number, day: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, day)).toISOString().slice(0, 10);
  const transactions = [3, 2, 1, 0].map(back => ({
    id: `b${back}`,
    accountId: 'bank',
    date: month(back, 1),
    description: 'QORVEX MARKET',
    amount: back ? '200.00' : '250.00',
    kind: 'Expense',
    category: 'Groceries',
  }));
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: month(0, 1),
    fx: '1',
    fxDate: month(0, 1),
  };
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions },
  });
  expect(saved.ok()).toBeTruthy();

  await page.goto('/#/cash-flow');
  // None set yet: the opening view doesn't ask for them, Review offers them.
  await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Budgets' })).toHaveCount(0);
  await chooseView(page, 'Review');
  await page.getByRole('button', { name: 'Set budgets' }).click();
  const dialog = page.getByRole('dialog', { name: 'Monthly budgets' });
  await expect(dialog.getByRole('textbox', { name: 'Groceries monthly budget' })).toHaveValue('200');
  await dialog.getByRole('button', { name: 'Save budgets' }).click();

  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets' }) });
  await expect(card.getByText(/over budget/)).toBeVisible();
  await expect(card.getByRole('button', { name: /Groceries/ })).toContainText('over');
  await card.getByRole('button', { name: /Groceries/ }).click();
  // An exact category filter, shown as a chip, not a search for the word.
  await expect(page.getByRole('button', { name: 'Show all categories, not only Groceries' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Search transactions' })).toHaveValue('');
});

test('budgets: switch to one number and back without losing limits', async ({ page }) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets' }) });
  const open = card.getByRole('button', { name: /^(Edit|Set budgets)$/ });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Monthly budgets' });
  await dialog.getByRole('textbox', { name: 'Groceries monthly budget' }).fill('250');
  await dialog.getByRole('button', { name: 'One number' }).click();
  // A thousands comma is money as typed: 1,200 is twelve hundred, never 1.2.
  await dialog.getByRole('textbox', { name: 'Monthly spending' }).fill('1,200');
  await dialog.getByRole('button', { name: 'Save budgets' }).click();
  await expect(card.getByText('Flexible spending')).toBeVisible();
  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Monthly spending' })).toHaveValue(/^1,?200(\.00)?$/);
  await dialog.getByRole('button', { name: 'By category' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Groceries monthly budget' })).toHaveValue('250');
});

test('budgets: roll a category forward from sample spending, with private amounts on a narrow dark screen', async ({
  page,
}) => {
  const workspace = demoWorkspace();
  await loadWorkspace(page, workspace);
  const now = new Date();
  const previous = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7);
  const spent = workspace.transactions
    .filter(row => row.date.startsWith(previous) && row.category === 'Groceries')
    .reduce((total, row) => total + Number(row.amount), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: /reporting dates$/ }).click();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await page.getByLabel('Reporting month').fill(previous);
  await page.getByRole('button', { name: 'Apply period' }).click();
  await chooseView(page, 'Review');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets', exact: true }) });
  await card.getByRole('button', { name: 'Set budgets', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Monthly budgets' });
  await dialog.getByRole('textbox', { name: 'Groceries monthly budget' }).fill('500');
  await dialog.getByRole('switch', { name: 'Roll over Groceries', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save budgets' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Next period', exact: true }).click();
  const carried = card.getByRole('button', { name: /Groceries/ }).locator('.budget-carry');
  await expect(carried).toHaveText(/\+.*carried/);
  const month = now.toISOString().slice(0, 7);
  const status = await (await page.request.post('/api/budgets', { data: { month, currency: 'EUR' } })).json();
  expect(status.items.find((item: { category: string }) => item.category === 'Groceries').carry).toBeCloseTo(
    500 - spent,
    2,
  );
  await page.reload();
  await expect(carried).toHaveText(/\+.*carried/);
  await amounts(page, 'Hide');
  await expect(carried).toContainText('•••••');
  await expect(carried).not.toHaveText(/\d/);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a phone the budgets sheet scrolls as one, with no list scrolling inside it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets' }) });
  await card.getByRole('button', { name: /^(Edit|Set budgets)$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Monthly budgets' });
  const fields = dialog.locator('.budget-fields');
  await expect(fields).toBeVisible();
  // No scroll of its own: the list takes its full height, and the sheet scrolls.
  expect(await fields.evaluate(el => [getComputedStyle(el).overflowY, getComputedStyle(el).maxHeight])).toEqual([
    'visible',
    'none',
  ]);
});
