// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview cards say where their link goes, and an account kept by hand isn't shown as held at a provider.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { showWidgets } from './controls';
import { loadWorkspace } from './setup';

test('card links name what they open, and a provider-less hand account is kept by hand', async ({ page }) => {
  const workspace = demoWorkspace();
  // One account added by hand with no provider named, as the account form saves it.
  workspace.accounts = workspace.accounts.map(a => (a.id === 'gold' ? { ...a, institution: 'Manual' } : a));
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, ['cashflow', 'upcoming', 'sources-distribution']);

  const flow = page.locator('[data-widget="cashflow"]');
  await expect(flow.getByRole('button', { name: 'Open Cash flow', exact: true })).toBeVisible();
  await expect(flow.getByRole('button', { name: 'Cash flow', exact: true })).toHaveCount(0);

  const held = page.locator('[data-widget="sources-distribution"]');
  await expect(held.getByText('Kept by hand, no provider', { exact: true })).toBeVisible();
  await expect(held.getByText('Manual', { exact: true })).toHaveCount(0);

  const upcoming = page.locator('[data-widget="upcoming"]');
  await upcoming.getByRole('button', { name: 'Recurring payments', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow.*section=insights/);
});
