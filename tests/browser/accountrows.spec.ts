// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An account row on Overview has one line under its name: where it is held, and its date only once it needs a look.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { TEST_NOW } from '../lib/fixedclock.mjs';
import { expect, test } from './clock';
import { showWidgets } from './controls';
import { loadWorkspace } from './setup';

test('account rows keep one line, and only an old value shows its date', async ({ page }) => {
  const workspace = demoWorkspace();
  const old = new Date(Date.parse(TEST_NOW) - 200 * 86_400_000).toISOString().slice(0, 10);
  workspace.accounts = workspace.accounts.map(a => (a.id === 'gold' ? { ...a, asOf: old } : a));
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, ['accounts']);

  const card = page.locator('[data-widget="accounts"]');
  const gold = card.locator('.list-row', { hasText: 'Physical gold' });
  await expect(gold.locator('.stale')).toHaveText(/^, updated /);
  // A fresh date isn't shown, but is still read out; nothing sits under the amount.
  const fresh = card.locator('.list-row', { hasText: 'Everyday account' });
  await expect(fresh.locator('.stale')).toHaveCount(0);
  await expect(fresh.locator('.sr-only')).toHaveText(/^, (synced|updated) /);
  await expect(fresh.locator('.end small')).toHaveCount(0);
  // A fresh row's line fits on one line at 390 px; an old one may wrap to say its date.
  for (const row of await card.locator('.list-row .grow small:not(:has(.stale))').all()) {
    const box = await row.boundingBox();
    expect(box!.height).toBeLessThan(24);
  }
});
