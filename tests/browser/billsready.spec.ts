// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bills that come quarterly or yearly show what to put aside each month to have each ready when it is due.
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
  test(`quarterly and yearly bills say what to put aside a month, at ${width} in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await loadWorkspace(page, workspace);
    for (const bill of [
      { name: 'Home Insurance', amount: '600', start: '2027-03-15', cadence: 'yearly' },
      { name: 'Water', amount: '90', start: '2026-11-05', cadence: 'quarterly' },
      { name: 'Phone', amount: '25', start: '2026-11-01', cadence: 'monthly' },
    ]) {
      expect((await page.request.post('/api/recurring/add', { data: { ...bill, currency: 'EUR' } })).ok()).toBeTruthy();
    }

    await page.goto('/#/cash-flow');
    await chooseView(page, 'Coming up');
    const card = page.locator('#cash-flow-ready');
    await expect(card.getByRole('heading', { name: 'Bills to get ready for' })).toBeVisible();
    // 600 over the five months before March, and all 90 of the water bill next month: 210 a month.
    await expect(card.locator('.ready-total')).toContainText('€210.00');
    await expect(card.locator('.ready-total')).toContainText('to put aside this month for the next 2 bills');
    const rows = card.locator('.ready-list li');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Water');
    await expect(rows.nth(0)).toContainText('every 3 months');
    await expect(rows.nth(1)).toContainText('Home Insurance');
    await expect(rows.nth(1)).toContainText('€120.00 a month');
    await expect(card).not.toContainText('Phone');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('the card stays away when every bill is monthly', async ({ page }) => {
  await loadWorkspace(page, workspace);
  expect(
    (
      await page.request.post('/api/recurring/add', {
        data: { name: 'Phone', amount: '25', start: '2026-11-01', cadence: 'monthly', currency: 'EUR' },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  await expect(page.getByRole('heading', { name: 'Cash forecast' })).toBeVisible();
  await expect(page.locator('#cash-flow-ready .bills-ready')).toHaveCount(0);
});

test('bills that couldn’t be read say so, with a way to try again', async ({ page }) => {
  await loadWorkspace(page, workspace);
  await page.request.post('/api/recurring/add', {
    data: { name: 'Water', amount: '90', start: '2026-11-05', cadence: 'quarterly', currency: 'EUR' },
  });
  let down = true;
  await page.route('**/api/recurring', route => (down ? route.fulfill({ status: 500, json: {} }) : route.continue()));
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('#cash-flow-ready');
  await expect(card.getByRole('alert')).toContainText('Couldn’t load your quarterly and yearly bills.');
  down = false;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.locator('.ready-list li')).toHaveCount(1);
});
