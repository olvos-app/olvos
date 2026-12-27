// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A US Treasury added by hand is valued from the official yield curve, and says it's an estimate.
import { expect, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

test('a Treasury note is priced from the yield curve and labelled an estimate', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: '91282CJL6',
      name: 'US Treasury 4.875% 2028',
      currency: 'USD',
      quantity: 10,
      price: 990,
      date: '2026-01-05',
    },
  });
  expect(added.ok()).toBe(true);
  const { accountId } = await added.json();
  await page.goto(`/#/investments/${accountId}`);
  await expect(
    page.getByText('priced from the official US Treasury yield curve, an estimate rather than a market price'),
  ).toBeVisible();
  const workspace = await (await page.request.get('/api/workspace')).json();
  const account = workspace.accounts.find((a: { id: string }) => a.id === accountId);
  expect(account.source.atCost).toBe(false);
  expect(Number(account.amount)).toBeGreaterThan(9900);
});
