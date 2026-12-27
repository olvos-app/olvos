// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A bill paid in another currency says so: its own amount beside the converted one, and how a move in the rate
// changes the month.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

const workspace = {
  version: 1,
  demo: false,
  accounts: [
    {
      id: 'bank',
      name: 'Everyday',
      institution: 'Example Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '2500.00',
      asOf: '2026-10-20',
      fx: '1',
      fxDate: '2026-10-20',
    },
  ],
  transactions: [
    {
      id: 'shop',
      accountId: 'bank',
      date: '2026-10-05',
      description: 'Corner Grocer',
      amount: '42.00',
      kind: 'Expense',
      category: 'Groceries',
    },
  ],
};

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a bill in dollars shows its own amount and what the rate moves, at ${width} in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await loadWorkspace(page, workspace);
    for (const bill of [
      { name: 'Video Stream', amount: '15.99', start: '2026-11-02', cadence: 'monthly', currency: 'USD' },
      { name: 'Domain Name', amount: '120.00', start: '2027-02-10', cadence: 'yearly', currency: 'USD' },
      { name: 'Phone', amount: '25.00', start: '2026-11-05', cadence: 'monthly', currency: 'EUR' },
    ]) {
      expect((await page.request.post('/api/recurring/add', { data: bill })).ok()).toBeTruthy();
    }

    await page.goto('/#/cash-flow');
    await chooseView(page, 'Coming up');
    const note = page.locator('.recurring-currency');
    await expect(note).toHaveCount(1);
    // 15.99 a month and 120.00 a year: 25.99 a month in dollars.
    await expect(note).toContainText('2 bills are paid in USD');
    await expect(note).toContainText('$25.99 a month');
    await expect(note).toContainText('A 10% move in the rate changes that by');
    const ready = page.locator('#cash-flow-ready .ready-list li', { hasText: 'Domain Name' });
    await expect(ready.locator('.ready-amount small').first()).toHaveText('$120.00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    // Upcoming bills on the overview, which shows the first: the dollar amount under the converted one.
    await page.goto('/#/');
    await expect(page.getByRole('heading', { name: 'Upcoming bills' })).toBeVisible();
    const upcoming = page.locator('.upcoming-link');
    await expect(upcoming.filter({ hasText: 'Video Stream' }).locator('.upcoming-amount small')).toHaveText('$15.99');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
