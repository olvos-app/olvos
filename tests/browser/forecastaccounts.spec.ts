// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The cash forecast account by account: each account's own bills and income, and the one that would fall short.
import { expect, test } from './clock';
import { chooseView } from './controls';

test('each account has its own line; one whose bills outrun it is named, with the day and how far', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  const part = card.getByRole('region', { name: 'Account by account' });
  const rows = part.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Everyday account');
  await expect(rows.nth(0)).toContainText(/Bills €[\d,.]+|Income €[\d,.]+/);
  await expect(
    rows.nth(0).getByRole('img', { name: /^Everyday account: from €[\d,.]+ to €[\d,.]+ over these weeks$/ }),
  ).toBeVisible();
  await expect(part.getByRole('status')).toHaveCount(0);
  await expect(part).toContainText(/Shared across accounts: €[\d,.]+ of everyday spending\./);
  // An account whose own bills take it below zero while the total stays healthy, and locked cash on its way.
  await page.route('**/api/forecast', async route => {
    const answer = await (await route.fetch()).json();
    const [first, second] = answer.accounts;
    await route.fulfill({
      json: {
        ...answer,
        accounts: [
          first,
          {
            ...second,
            bills: 3660.5,
            end: -400,
            lowest: { date: '2026-11-02', balance: -400 },
            short: { date: '2026-10-28', balance: -150 },
          },
          {
            ...second,
            id: 'deposit',
            name: 'Synthetic deposit',
            start: 0,
            end: 2000,
            bills: 0,
            income: 0,
            short: null,
            arrives: { date: '2026-11-05', amount: 2000 },
          },
        ],
        apart: { everyday: 500, cards: 120, bills: 0, income: 0 },
      },
    });
  });
  await card.getByRole('button', { name: '60 days' }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1).getByRole('status')).toHaveText(
    'What leaves it takes it below zero on Oct 28; at its lowest, on Nov 2, it is short by €400.00.',
  );
  await expect(rows.nth(1)).toContainText('-€400.00');
  await expect(rows.nth(2)).toContainText('Locked until Nov 5: €2,000.00 arrives then');
  await expect(part).toContainText('Shared across accounts: €500.00 of everyday spending, €120.00 of card repayments.');
});
