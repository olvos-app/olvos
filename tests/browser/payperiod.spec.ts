// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A steady pay offers a pay period: from one payday to the day before the next, stepped one pay at a time.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const months = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
const bank = {
  id: 'bank',
  name: 'Everyday',
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '2500.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
};
const pay = months.map(m => ({
  id: `pay-${m}`,
  accountId: 'bank',
  date: `${m}-25`,
  description: 'Example Works Payroll',
  amount: '2000.00',
  kind: 'Income',
  category: 'Salary',
}));
const shop = {
  id: 'shop',
  accountId: 'bank',
  date: '2026-10-05',
  description: 'Corner Grocer',
  amount: '42.00',
  kind: 'Expense',
  category: 'Groceries',
};

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a steady pay gives a pay period that steps one pay at a time, at ${width} in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const workspace = { version: 1, demo: false, accounts: [bank], transactions: [...pay, shop] };
    await loadWorkspace(page, workspace);
    await page.goto('/#/cash-flow');
    const trigger = page.getByRole('button', { name: /reporting dates$/ }).filter({ visible: true });
    await trigger.click();
    await page.getByRole('button', { name: 'Pay period', exact: true }).click();
    await expect(page.locator('.date-explanation')).toContainText(/From the day Example Works.* arrives/);
    await page.getByRole('button', { name: 'Apply period' }).click();
    await expect(trigger).toContainText(/Sep 25|25 Sep/);
    await expect(trigger).toContainText(/Oct 24|24 Oct/);

    const next = page.getByRole('button', { name: 'Next period' }).filter({ visible: true });
    const previous = page.getByRole('button', { name: 'Previous period' }).filter({ visible: true });
    await expect(next).toBeDisabled();
    await previous.click();
    await expect(trigger).toContainText(/Aug 25|25 Aug/);
    await expect(trigger).toContainText(/Sep 24|24 Sep/);
    await expect(next).toBeEnabled();
    await next.click();
    await expect(trigger).toContainText(/Sep 25|25 Sep/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('without a pay that can be relied on, no pay period is offered', async ({ page }) => {
  const workspace = { version: 1, demo: false, accounts: [bank], transactions: [shop] };
  await loadWorkspace(page, workspace);
  await page.goto('/#/cash-flow');
  await page
    .getByRole('button', { name: /reporting dates$/ })
    .filter({ visible: true })
    .click();
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay period', exact: true })).toHaveCount(0);
});
