// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What is saved but can't be read is said on its page, with what brings it back, never shown as nothing saved. On a
// phone, on a server of its own.
import { expect, test } from './clock';
import { ownServer } from './ownserver';
import { fitsWidth } from './setup';

const SENTENCE = /What’s saved here couldn’t be read\..*restore a backup from before/;
let own: Awaited<ReturnType<typeof ownServer>>;

test.beforeAll(async () => {
  own = await ownServer();
  own.store.save({
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'cash',
        name: 'Synthetic current',
        kind: 'Cash',
        institution: 'Synthetic bank',
        currency: 'EUR',
        amount: '1000.00',
        fx: '1',
        asOf: '2026-10-20',
        fxDate: '2026-10-20',
      },
    ],
    transactions: [
      {
        id: 'spent',
        date: '2026-10-05',
        description: 'Synthetic shop',
        amount: '20.00',
        kind: 'Expense',
        category: 'Shopping',
        accountId: 'cash',
      },
    ],
  });
  const lost = ['goals', 'budgets', 'events', 'watchlist-v1', 'monthlyPlan', 'categoryRules', 'settings', 'alerts-v1'];
  for (const key of [...lost, 'market-providers-v1', 'household-agreement-v1', 'savedReports']) {
    own.store.cache.put(key, 'saved by another version');
  }
});
test.afterAll(() => own.stop());

for (const [name, address, missing] of [
  ['goals', 'planning/goal', 'No goals yet'],
  ['watchlist', 'markets', null],
  ['cash flow', 'cash-flow', null],
  ['monthly plan', 'planning/month', null],
  ['saved reports', 'cash-flow/reports', null],
  ['category rules', 'settings/categories', 'Add rule'],
  ['sync choices', 'settings/data', null],
  ['alerts', 'settings/alerts', null],
] as const) {
  test(`${name}: an unreadable value is said, with what brings it back`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${own.base}/#/${address}`);
    const said = page.getByRole('alert').filter({ hasText: SENTENCE });
    await expect(said.first()).toBeVisible();
    if (missing) await expect(page.getByText(missing)).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}
