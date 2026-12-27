// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning's answer cards draw the amounts they compare: one bar per amount on one scale, each named with its amount
// in words, the one the answer is about in the data colour.
import { expect, type Page, test } from './clock';
import { choose, openInputs } from './controls';
import { fitsWidth } from './setup';

const bars = (page: Page, title: string) =>
  page.locator('section.card', { has: page.getByRole('heading', { name: title, exact: true }) }).locator('.quick-bars');

test('loan, early payment, debt order, retirement, growth and fund answers draw what they compare', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning');
  await choose(page, 'Planning', 'Debt');

  const loans = bars(page, 'Which loan costs less?');
  await expect(loans.locator('li')).toHaveCount(2);
  await expect(loans.locator('li').nth(0)).toContainText('First loan');
  await expect(page.getByText(/^The second, by /)).toBeVisible();
  await expect(loans.locator('li.lead')).toContainText('Second loan');
  const [first, second] = await loans
    .locator('.quick-bar > i')
    .evaluateAll(els => els.map(e => e.getBoundingClientRect().width));
  expect(first).toBeGreaterThan(second);

  await expect(bars(page, 'Pay it off early, or invest?').locator('li')).toHaveCount(2);
  // The sample's debts have no terms on record: no order is compared until each has a rate and a minimum.
  const order = bars(page, 'Which debt first?');
  await expect(order).toHaveCount(0);
  const debtOrder = page.locator('section.card', { has: page.getByRole('heading', { name: 'Which debt first?' }) });
  await expect(debtOrder).toContainText('Payoff estimate unavailable');
  const rates = debtOrder.getByRole('textbox', { name: /Yearly interest/ });
  const minimums = debtOrder.getByRole('textbox', { name: /Minimum a month/ });
  // The same rate on both: the two orders cost the same, and neither is drawn as the better one.
  for (const [i, minimum] of ['900', '50'].entries()) {
    await rates.nth(i).fill('4');
    await minimums.nth(i).fill(minimum);
  }
  await expect(order.locator('li')).toHaveCount(2);
  await expect(order.locator('li.lead')).toHaveCount(0);
  // Back to my numbers is with the inputs, folded under the answers at this width.
  await openInputs(page);
  await page.getByRole('button', { name: 'Back to my numbers', exact: true }).first().click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();

  await choose(page, 'Planning', 'Retirement');
  await expect(bars(page, 'Income from your investments').locator('li.lead')).toContainText('From your investments');
  await expect(bars(page, 'Living on dividends').locator('li')).toHaveCount(2);
  const stopped = bars(page, 'If you stopped today');
  await expect(stopped.locator('li.lead')).toContainText('Invested today');
  await expect(stopped.locator('li').nth(1)).toContainText('A year of spending');

  await choose(page, 'Planning', 'Growth');
  const real = bars(page, 'What does it grow after inflation?');
  await expect(real.locator('li').nth(0)).toContainText('7.0%');
  await expect(real.locator('li.lead')).toContainText('After inflation');
  await expect(bars(page, 'All at once, or spread out?').locator('li').nth(1)).toContainText('Spread over 12 months');
  // At 7% money doubles in about ten years: today, twice that, four times that.
  const double = bars(page, 'When does it double?');
  await expect(double.locator('li')).toHaveCount(3);
  await expect(double.locator('li.lead')).toContainText('In 10 years');
  await expect(double.locator('li').nth(2)).toContainText('In 20 years');

  await choose(page, 'Planning', 'Goal');
  await expect(bars(page, 'Emergency fund').locator('li').first()).toContainText('6 months of spending');
  expect(await fitsWidth(page)).toBeTruthy();
});
