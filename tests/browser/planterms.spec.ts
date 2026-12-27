// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning answers only from what is known: a debt's saved terms or typed values, never stand-ins, and the car
// against usual income from Cash flow.
import { expect, type Page, test } from './clock';
import { clearTyped, openInputs } from './controls';
import { loadWorkspace } from './setup';

const card = (page: Page, title: string) =>
  page.locator('section.card', { has: page.getByRole('heading', { name: title, exact: true }) });

const debt = (id: string, name: string, amount: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  institution: 'Manual',
  kind: 'Debt',
  currency: 'EUR',
  amount,
  asOf: '2026-10-01',
  fx: '1',
  fxDate: '2026-10-01',
  ...extra,
});

async function useWorkspace(page: Page, accounts: unknown[]) {
  await loadWorkspace(page, { version: 1, demo: false, accounts, transactions: [] });
}

test('the car is a share of usual monthly income, which a Growth change leaves alone', async ({ page }) => {
  await page.goto('/#/planning/choices');
  await openInputs(page);
  const car = card(page, 'Monthly car cost');
  const share = car.getByText(/^Share of usual monthly income: \d+%$/);
  await expect(share).toBeVisible();
  await expect(car.locator('.quick-bars')).toContainText('10% of usual monthly income');
  const before = await share.textContent();
  const tenth = await car.locator('.quick-bars li').nth(1).textContent();

  await page.goto('/#/planning/growth');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Added each month/ }).fill('5000');
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Monthly spending in retirement/ }).fill('9000');
  await page.goto('/#/planning/choices');
  await openInputs(page);
  await expect(share).toHaveText(before!);
  await expect(car.locator('.quick-bars li').nth(1)).toHaveText(tenth!);
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await clearTyped(page);
});

test('without income history the car shows its cost alone', async ({ page }) => {
  await useWorkspace(page, [debt('card', 'Sample card', '800.00')]);
  await page.goto('/#/planning/choices');
  await openInputs(page);
  await page.reload();
  await openInputs(page);
  const car = card(page, 'Monthly car cost');
  await expect(car).toContainText('Usual monthly income unavailable');
  await expect(car.locator('.quick-answer')).toHaveText(/a month$/);
  await expect(car.locator('.quick-bars')).toHaveCount(0);
  await expect(car).not.toContainText(/Share of usual monthly income/);
});

test('debts with only a balance give no payoff date, interest or minimum', async ({ page }) => {
  await useWorkspace(page, [
    debt('home', 'Sample mortgage', '150000.00'),
    debt('card', 'Sample card', '1200.00', { type: 'credit_card' }),
  ]);
  await page.goto('/#/planning/loan');
  await openInputs(page);
  await page.reload();
  await openInputs(page);
  await expect(page.locator('.stat', { hasText: 'Amount owed' })).toContainText('€151.2K');
  const paidOff = page.locator('.stat', { hasText: 'Paid off in' });
  await expect(paidOff).toContainText('—');
  await expect(paidOff).toContainText('Payoff estimate unavailable');
  await expect(paidOff).not.toContainText(/interest/);
  const form = page.locator('.plan-form');
  await expect(form.getByRole('textbox', { name: /^Yearly interest/ })).toHaveValue('');
  await expect(form.getByRole('textbox', { name: /^Monthly payment/ })).toHaveValue('');
  await expect(form).toContainText('Interest rate unknown');
  await expect(form).toContainText('Payment unknown');
  await expect(page.getByRole('heading', { name: 'What is left, year by year' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Year by year' })).toHaveCount(0);
  await expect(card(page, 'Pay it off early, or invest?')).toContainText('Payoff estimate unavailable');
  await expect(page.getByText('Illustrative', { exact: true })).toHaveCount(0);

  const order = card(page, 'Which debt first?');
  await expect(order).toContainText('Payoff estimate unavailable');
  await expect(order.locator('.quick-bars')).toHaveCount(0);
  for (const name of [/Yearly interest/, /Minimum a month/]) {
    for (const input of await order.getByRole('textbox', { name }).all()) await expect(input).toHaveValue('');
  }

  // Values the person types are theirs, labelled so, and the estimate follows from them.
  await form.getByRole('textbox', { name: /^Yearly interest/ }).fill('4');
  await form.getByRole('textbox', { name: /^Monthly payment/ }).fill('1200');
  await expect(form.getByText('Your value')).toHaveCount(2);
  await expect(paidOff).toContainText(/years?/);
  await expect(paidOff).toContainText(/interest/);
  await clearTyped(page);
  await expect(paidOff).toContainText('Payoff estimate unavailable');
});

test('saved loan terms give the rate and an estimated scheduled payment', async ({ page }) => {
  await useWorkspace(page, [
    debt('loan', 'Sample loan', '190000.00', {
      loan: { annualRate: 4, originalPrincipal: '200000.00', startDate: '2025-01-15', termMonths: 300 },
    }),
    // Paid off and archived, with no terms: it no longer counts, so it blocks nothing.
    debt('old', 'Old car loan', '0.00', { status: 'archived', archivedOn: '2026-03-01' }),
  ]);
  await page.goto('/#/planning/loan');
  await openInputs(page);
  await page.reload();
  await openInputs(page);
  const form = page.locator('.plan-form');
  await expect(form.getByRole('textbox', { name: /^Yearly interest/ })).toHaveValue('4');
  await expect(form.getByRole('textbox', { name: /^Monthly payment/ })).toHaveValue(/^1\d{3}(\.\d+)?$/);
  await expect(form).toContainText('Saved on the account');
  await expect(form).toContainText('Estimated scheduled payment');
  await expect(page.locator('.stat', { hasText: 'Paid off in' })).toContainText(/years?/);
  await expect(page.getByRole('heading', { name: 'What is left, year by year' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Which debt first?' })).toHaveCount(0);
  await expect(page.getByText('Old car loan')).toHaveCount(0);
});

test('the sample says once which terms are examples, and marks every answer built on them', async ({ page }) => {
  await page.goto('/#/planning/loan');
  await openInputs(page);
  await page.reload();
  await openInputs(page);
  const once = 'These answers treat all debts as one loan, with an example rate and payment.';
  await expect(page.locator('.stat-answer', { hasText: 'Paid off in' })).toContainText(once);
  await expect(page.getByText(once)).toHaveCount(1);
  await expect(page.locator('.plan-form').getByText('Example value')).toHaveCount(2);
  const chart = card(page, 'What is left, year by year');
  await expect(chart).toContainText('Illustrative');
  await expect(chart).toContainText('The amount still owed');
  await expect(chart).toContainText('Base scenario');
  await expect(chart).not.toContainText('As it is');
  // Each answer read alone still says it's built on examples, without the long label repeated.
  for (const title of [
    'What’s the monthly payment?',
    'Which loan costs less?',
    'Pay it off early, or invest?',
    'Year by year',
  ]) {
    await expect(card(page, title)).toContainText('Illustrative');
  }
  await expect(page.getByText(/Example combined loan/)).toHaveCount(0);
  // Typed terms are the person's own: the marks and the line above go.
  const form = page.locator('.plan-form');
  await form.getByRole('textbox', { name: /^Yearly interest/ }).fill('3');
  await form.getByRole('textbox', { name: /^Monthly payment/ }).fill('900');
  await expect(page.getByText('Illustrative', { exact: true })).toHaveCount(0);
  await expect(page.getByText(once)).toHaveCount(0);
  await clearTyped(page);
});
