// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The forecast says what is free until the next steady income, with what is spoken for in one bar.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

for (const width of [390, 1280]) {
  test(`cash until the next steady income (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Coming up');
    const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
    const usable = card.getByRole('region', { name: 'Until your next income' });
    await expect(usable).toBeVisible();
    await expect(usable.getByRole('heading')).toHaveText(/^Until /);
    await expect(usable).toContainText(/(free|Short by)/);
    await expect(usable.getByText('Held now')).toBeVisible();
    // The chart's axis reads at a glance, as other charts' do: no cents on it.
    await expect(card.locator('.plot-values').first()).not.toContainText(/[.,]\d\d\b/);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('the forecast leads with the day cash runs short, else its lowest point, with what you keep drawn near the line', async ({
  page,
}) => {
  let change = (answer: Record<string, unknown>) => answer;
  await page.route('**/api/forecast', async route => {
    const answer = await (await route.fetch()).json();
    await route.fulfill({ json: change(answer) });
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  const lead = card.locator('.stat-answer');
  await expect(lead).toContainText('Lowest point');
  await expect(card.locator('.answer > .stat')).toHaveCount(3);
  await expect(card.locator('.band-chart desc')).toContainText('A projection, not recorded values.');
  // The line comes before the parts it is made of.
  const top = (name: string) =>
    card
      .locator(name)
      .first()
      .evaluate(e => e.getBoundingClientRect().top);
  expect(await top('.band-chart')).toBeLessThan(await top('.usable'));

  change = a => ({
    ...a,
    firstNegative: { date: '2026-10-28', balance: -40 },
    lowest: { date: '2026-10-31', balance: -250 },
  });
  await card.getByRole('button', { name: '60 days' }).click();
  await expect(lead).toContainText('Below zero from');
  await expect(lead.locator('strong')).toContainText('Oct 28');
  await expect(lead).toContainText('At its lowest -€250.00 on Oct 31');
  await expect(card.getByRole('alert')).toContainText('could go below zero around Oct 28');

  // Near the line's range the amount to keep is a level on the chart; far from it, only words, so the line keeps its
  // shape.
  change = a => ({ ...a, reserve: (a.lowest as { balance: number }).balance - 100 });
  await card.getByRole('button', { name: '90 days' }).click();
  await expect(card.locator('.band-chart')).toContainText('What you keep');
  change = a => ({ ...a, reserve: 1 });
  await page.reload();
  await expect(card).toContainText('Keeping €1.00');
  await expect(card.locator('.band-chart')).not.toContainText('What you keep');
});

test('cash that isn’t known is no forecast: no day it runs short, nothing free to spend, no “0 months”', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = (id: string, more = {}) => ({
    id,
    name: `Synthetic ${id}`,
    institution: 'Synthetic bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '0.00',
    asOf: '2026-10-01',
    fx: '1',
    fxDate: '2026-10-01',
    ...more,
  });
  const transactions = ['2026-08', '2026-09'].flatMap(month =>
    ['04', '18'].map(day => ({
      id: `${month}-${day}`,
      accountId: 'known',
      date: `${month}-${day}`,
      description: 'SAMPLE GROCER',
      amount: '1500.00',
      kind: 'Expense',
      category: 'Groceries',
    })),
  );
  const unread = account('unread', { balanceUnknown: true });
  const show = async (accounts: object[], rows: object[]) => {
    await loadWorkspace(page, { ...EMPTY, accounts, transactions: rows });
    await page.goto('/#/cash-flow');
    await page.reload();
    await chooseView(page, 'Coming up');
  };
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });

  await show([account('known', { amount: '500.00' })], transactions);
  await expect(card.getByRole('alert')).toContainText('could go below zero');

  await show([account('known', { amount: '500.00' }), unread], transactions);
  await expect(card).toContainText('Left out, balance unknown: Synthetic unread.');
  await expect(card.locator('.stat-answer')).toContainText('Lowest point of what is known');
  await expect(card.locator('.stat-answer')).not.toContainText('Expected on');
  await expect(card.getByText('Below zero', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^At least \d/).first()).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.locator('.usable')).toHaveCount(0);

  await show(
    [unread],
    transactions.map(row => ({ ...row, accountId: 'unread' })),
  );
  await expect(page.getByText('Needs a cash balance and a month of spending')).toBeVisible();
  await expect(card.locator('.stat-answer')).toHaveCount(0);
  await expect(page.getByText('0 months', { exact: true })).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
});
