// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a page says when it can't know or can't show a figure: hidden amounts, reads that fail, balances never given.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

const account = (id: string, name: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount: '500.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
  ...extra,
});
const spent = (month: string, amount: string) => ({
  id: `t${month}`,
  accountId: 'bank',
  date: `${month}-02`,
  description: 'Synthetic market',
  amount,
  kind: 'Expense',
  category: 'Groceries',
});
const load = (page: Page, accounts: object[], transactions: object[] = []) =>
  loadWorkspace(page, { version: 1, demo: false, accounts, transactions });
/** Reads everything again, as coming back online does. */
const readAgain = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

test('hidden amounts leave no bar or mark that gives a budget away', async ({ page }) => {
  await load(
    page,
    [account('bank', 'Everyday', 'Cash')],
    [spent('2026-07', '200.00'), spent('2026-08', '120.00'), spent('2026-09', '260.00'), spent('2026-10', '90.00')],
  );
  const data = { currency: 'EUR', limits: { Groceries: '200.00' } };
  const budgets = await page.request.post('/api/budgets/save', { data });
  expect(budgets.ok(), await budgets.text()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Budgets' }) });
  await card.locator('summary').click();
  const bar = card.locator('.usual-row .usual-bars > span').first();
  const marks = card.locator('.budget-history .usual-mark');
  const width = () => bar.evaluate(el => el.getBoundingClientRect().width);
  await expect.poll(width).toBeGreaterThan(5);
  expect(await marks.count()).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  await expect.poll(width).toBe(0);
  await expect(marks).toHaveCount(0);
  await page.getByRole('button', { name: 'Show amounts', exact: true }).first().click();
});

test('income and spending by month say when they can’t be read, and are read again', async ({ page }) => {
  await loadWorkspace(page);
  let broken = true;
  await page.route('**/api/cashflow/months', route =>
    broken ? route.fulfill({ status: 502, json: { error: 'No answer' } }) : route.continue(),
  );
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'By month', exact: true }) });
  await expect(card.getByRole('alert')).toContainText('your income and spending by month');
  broken = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByText('Money in').first()).toBeVisible();
  // Read again later without an answer: the months stay, said to be from before.
  broken = true;
  await readAgain(page);
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card.getByText('Money in').first()).toBeVisible();
});

test('risk figures kept from before say that the last reading failed', async ({ page }) => {
  await loadWorkspace(page);
  let broken = false;
  await page.route('**/api/risk', route =>
    broken ? route.fulfill({ status: 502, json: { error: 'No answer' } }) : route.continue(),
  );
  await page.goto('/#/investments');
  await chooseView(page, 'Holdings');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Risk', exact: true }) });
  await expect(card.locator('.risk-check-card').first()).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
  broken = true;
  await readAgain(page);
  await expect(card.getByRole('alert')).toContainText('your risk figures');
  await expect(card.locator('.risk-check-card').first()).toBeVisible();
});

test('a balance never given is unknown: not a net worth of zero, nor a missing exchange rate', async ({ page }) => {
  await load(page, [account('loan', 'Synthetic loan', 'Debt', { amount: '0.00', balanceUnknown: true })]);
  await page.goto('/#/assets');
  await expect(page.locator('.stat-answer')).toContainText('Net worth');
  await expect(page.locator('.stat-answer strong')).toHaveText('—');
  await load(page, [account('fund', 'Synthetic fund', 'Investments', { amount: '0.00', balanceUnknown: true })]);
  await page.goto('/#/investments');
  await page.reload();
  const value = page.locator('.investment-summary .stat-answer');
  await expect(value).toContainText('Unavailable');
  await expect(value).toContainText('1 account has no known balance');
  await expect(value).not.toContainText('exchange rate');
});
