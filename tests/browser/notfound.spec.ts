// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An address that names nothing says so, with the way to the page it belongs to, instead of a page it didn't ask for.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

for (const [address, back, landing] of [
  ['nope', 'Go to Overview', /#\/overview$/],
  ['assets/no-such-account', 'Go to Accounts & assets', /#\/assets$/],
  ['settings/no-such-section', 'Go to Settings', /#\/settings$/],
  ['planning/no-such-tool', 'Go to Planning', /#\/planning$/],
  ['tools/no-such-tool', 'Go to Tools', /#\/tools$/],
  ['investments/no-such-account', 'Go to Investments', /#\/investments$/],
  ['cash-flow/no-such-account', 'Go to Cash flow', /#\/cash-flow$/],
] as const) {
  test(`#/${address} says nothing is there and leads back`, async ({ page }) => {
    await page.goto(`/#/${address}`);
    await expect(page.getByRole('heading', { name: 'Nothing at this address' })).toBeVisible();
    await page.getByRole('button', { name: back }).click();
    await expect(page).toHaveURL(landing);
    await expect(page.getByRole('heading', { name: 'Nothing at this address' })).toHaveCount(0);
  });
}

test('addresses that name something real open it, not "nothing here"', async ({ page }) => {
  const workspace = demoWorkspace();
  await loadWorkspace(page, workspace);
  const investment = workspace.accounts.find(a => a.kind === 'Investments');
  const cash = workspace.accounts.find(a => a.kind === 'Cash');
  for (const address of [
    'planning/goal',
    'tools/rates',
    'cash-flow/reports',
    `investments/${investment?.id}`,
    `cash-flow/${cash?.id}`,
  ]) {
    await page.goto(`/#/${address}`);
    await expect(page.locator('main h1:visible').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Nothing at this address' }), address).toHaveCount(0);
  }
});
