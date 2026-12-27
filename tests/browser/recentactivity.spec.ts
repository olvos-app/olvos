// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The activity record in Settings: what happened, when and from where; failed sign-ins stand out.
import { violations } from './axe';
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('Settings › Security lists recent activity, newest first, and passes AA', async ({ page }) => {
  // Two exports through the API; the test server has no password, so there are no sign-ins to show.
  expect((await page.request.post('/api/export/all', { data: {} })).ok()).toBeTruthy();
  expect((await page.request.post('/api/export/transactions', { data: {} })).ok()).toBeTruthy();
  await page.goto('/#/settings/security');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Recent activity', exact: true }) });
  await expect(card.getByText('No failed sign-ins in 30 days')).toBeVisible();
  const rows = card.locator('.activity-list li');
  await expect(rows.first()).toContainText('Transactions exported');
  await expect(rows.nth(1)).toContainText('Everything exported');
  await expect(rows.first()).toContainText('127.0.0.1');
  expect(await fitsWidth(page)).toBeTruthy();
  expect(await violations(page, card)).toEqual([]);
});
