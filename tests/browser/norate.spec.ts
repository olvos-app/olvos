// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A currency without an exchange rate: its account is left out by name, and what needs it stays unknown.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { choose, chooseView } from './controls';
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

test('an account with no exchange rate is left out of the runway and named, and the page still answers', async ({
  page,
}) => {
  const today = new Date();
  const day = (offset: number) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - offset, 9)).toISOString().slice(0, 10);
  const workspace = demoWorkspace();
  const date = today.toISOString().slice(0, 10);
  workspace.accounts.push({
    id: 'krona',
    name: 'Krona account',
    institution: 'Manual',
    kind: 'Cash',
    currency: 'ISK',
    amount: '400000',
    fx: '0.0066',
    asOf: date,
    fxDate: date,
  });
  for (const offset of [1, 2, 3]) {
    workspace.transactions.push({
      id: `krona-${offset}`,
      accountId: 'krona',
      date: day(offset),
      description: 'Corner shop',
      amount: '30000',
      kind: 'Expense',
      category: 'Groceries',
    });
  }
  await loadWorkspace(page, workspace);
  // The currency sits in the sidebar's Display menu on a wide screen; the checks below are at the device's own width.
  const own = page.viewportSize()!;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('combobox', { name: 'Reporting currency', exact: true }).click();
  await page.getByRole('option', { name: 'USD', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.setViewportSize(own);
  await chooseView(page, 'Coming up');
  const runway = page.locator('section', { has: page.getByRole('heading', { name: 'Cash runway' }) });
  await expect(runway).toContainText('Left out, no exchange rate: Krona account.');
  // It is spent from too, so how long the rest lasts isn't known: no months, no gauge.
  await expect(runway.locator('.stat-answer')).toContainText('Not known');
  await expect(runway.getByRole('img', { name: /on a scale to a year/ })).toHaveCount(0);
  const forecast = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await expect(forecast).toContainText('Krona account');
  await expect(forecast.locator('.stat', { hasText: 'Monthly pace' })).toContainText('—');
  // How cash gets there names no day either: the parts lead to the lowest point of what is known.
  await forecast.getByRole('button', { name: /lowest point of what is known$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'How cash gets to the lowest point of what is known' });
  await expect(dialog.locator('.explain-row.total')).toContainText(/^Lowest point of what is known/);
  await expect(dialog).toContainText('Something ahead isn’t known');
  await page.keyboard.press('Escape');
  // Reports leave it out too, and say so, rather than show nothing.
  await page.goto('/#/cash-flow/reports');
  await choose(page, 'Report view', 'Net worth');
  await expect(page.getByText('Left out, no exchange rate: Krona account.')).toBeVisible();
  await choose(page, 'Report view', 'Year');
  await expect(
    page.getByRole('note').filter({ hasText: /payments? (is|are) in a currency with no exchange rate/ }),
  ).toBeVisible();
});

// The chosen currency stays chosen on a day its rate is missing, or when no rates answer at all: amounts that need it
// are named as unknown, never shown in euros instead. A rate coming back puts the figures back in that currency.
test('a missing rate for the chosen currency leaves it chosen and names what is unknown', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('combobox', { name: 'Reporting currency', exact: true }).click();
  await page.getByRole('option', { name: 'USD', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('main')).toContainText('$');
  const status = page.locator('.data-status-link').first();
  const select = async () => {
    await page.getByRole('button', { name: 'Display options', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Reporting currency', exact: true })).toContainText('USD');
    await page.keyboard.press('Escape');
  };
  // The day's rates leave out the dollar: the choice stays, and the page says rates are missing.
  let rates: 'partial' | 'failed' | 'whole' = 'partial';
  await page.route('**/api/fx', async route => {
    if (rates === 'failed') return route.fulfill({ status: 500, body: '{"error":"Failed"}' });
    const answer = await (await route.fetch()).json();
    if (rates === 'partial') delete answer.rates.USD;
    await route.fulfill({ json: answer });
  });
  await page.evaluate(() => localStorage.removeItem('olvos-fx'));
  await page.reload();
  await select();
  await expect(status).toHaveClass(/warn/);
  await expect(status).toContainText('missing exchange rates');
  // No rates on the page at all: the choice stays, and the page still says rates are missing.
  rates = 'failed';
  await page.evaluate(() => localStorage.removeItem('olvos-fx'));
  await page.reload();
  await select();
  await expect(status).toHaveClass(/warn/);
  // The rates come back: the figures are in dollars again, with nothing left out.
  rates = 'whole';
  await page.reload();
  await select();
  await expect(status).not.toHaveClass(/warn/);
  await expect(page.locator('main')).toContainText('$');
});

test('a goal and the debt tool never pass off an account without a rate as nothing', async ({ page }) => {
  const workspace = demoWorkspace();
  const krona = {
    institution: 'Manual',
    currency: 'ISK',
    fx: '0.0066',
    asOf: '2026-10-01',
    fxDate: '2026-10-01',
  };
  workspace.accounts.push(
    { ...krona, id: 'krona', name: 'Krona account', kind: 'Cash', amount: '400000' },
    { ...krona, id: 'kronaloan', name: 'Krona loan', kind: 'Debt', amount: '900000' },
  );
  await loadWorkspace(page, { ...workspace, demo: false });
  const goal = await page.request.post('/api/goals/save', {
    data: { name: 'Krona trip', target: '1200.00', currency: 'USD', date: '2027-06-01', accountIds: ['krona'] },
  });
  expect(goal.ok(), await goal.text()).toBeTruthy();
  await page.addInitScript(() => localStorage.setItem('olvos-currency', 'USD'));
  await page.goto('/#/planning/goal');
  const row = page.locator('.goal-row', { hasText: 'Krona trip' });
  await expect(row).toContainText('Not known');
  await expect(row).toContainText('Incomplete: an account is missing or has no exchange rate');
  await expect(row).not.toContainText('$0.00');
  await expect(row).not.toContainText('On track');
  await expect(row).not.toContainText('a month to get there');
  // Short whatever the goals above it need, with no exact amount kept to compare: never "more than the $0 you keep".
  await page.route('**/api/goals', async route => {
    const answer = await (await route.fetch()).json();
    const short = { status: 'behind', monthlyNeeded: 600, stretch: true, monthlyKept: null, neededAhead: null };
    await route.fulfill({ json: { ...answer, goals: answer.goals.map((g: object) => ({ ...g, ...short })) } });
  });
  await page.reload();
  await expect(row).toContainText('a month to get there, more than you can keep for it');
  await expect(row).not.toContainText('$0');
  await page.unroute('**/api/goals');
  await page.goto('/#/planning/loan');
  await expect(page.getByText(/^Left out, no balance or exchange rate yet: .*Krona loan/)).toBeVisible();
});

test('payments in a currency without an exchange rate are left out of Cash flow and counted, not an error', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('olvos-currency', 'USD'));
  const rates = await (await page.request.get('/api/fx')).json();
  // A currency the reference rates leave out.
  const missing = ['ISK', 'KZT', 'VND', 'NGN'].find(code => !rates.rates?.[code]);
  expect(missing, JSON.stringify(Object.keys(rates.rates ?? {}))).toBeTruthy();
  const pay = (id: string, accountId: string, amount: string) => ({
    id,
    accountId,
    date: '2026-10-10',
    description: 'Market',
    amount,
    kind: 'Expense',
    category: 'Groceries',
  });
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      manual('everyday', 'Everyday', 'Cash', '250.00'),
      manual('abroad', 'Abroad', 'Cash', '9000', { currency: missing }),
    ],
    transactions: [pay('t1', 'everyday', '100.00'), pay('t2', 'abroad', '3000')],
  });
  await page.goto('/#/cash-flow');
  await expect(
    page.getByRole('note').filter({ hasText: '1 payment is in a currency with no exchange rate' }),
  ).toBeVisible();
  await expect(page.getByText('Money out', { exact: true }).first()).toBeVisible();
});
