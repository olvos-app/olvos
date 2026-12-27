// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Nothing to show is said once, or not shown: never a tile, badge or answer made of zeros.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

const cash = {
  id: 'everyday',
  name: 'Everyday',
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '250.00',
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
};

test('without debts there is no "You owe" tile, and no accounts means no account count', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/overview');
  const nav = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: /^Accounts & assets/ });
  await expect(page.getByRole('button', { name: /^Add what isn.t online/ })).toBeVisible();
  await expect(nav.locator('.count')).toHaveCount(0);
  await loadWorkspace(page, { ...EMPTY, accounts: [cash] });
  await page.goto('/#/assets');
  await page.reload();
  await expect(page.getByText('You own', { exact: true })).toBeVisible();
  await expect(nav.locator('.count')).toHaveText('1');
  await expect(page.getByText('You owe', { exact: true })).toHaveCount(0);
});

test('with nothing invested, "If you stopped today" asks for it instead of answering', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/planning/retirement');
  const card = page.locator('section.card', {
    has: page.getByRole('heading', { name: 'If you stopped today', exact: true }),
  });
  await expect(card.locator('.quick-answer')).toHaveText('—');
  await expect(card).toContainText('Enter what you have invested');
});
