// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings, data health: what was found, the button that fixes it, and never fine for what wasn't checked.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace } from './setup';

const AREAS = ['sources', 'prices', 'fx', 'transfers', 'categories', 'coverage', 'lots'];

test('Settings data health opens a fixing action on a dark 390px phone', async ({ page }) => {
  const workspace = demoWorkspace();
  workspace.transactions.push({
    id: 'health-sort',
    accountId: workspace.accounts[0].id,
    date: '2026-10-19',
    description: 'Synthetic unsorted payment',
    amount: '4.00',
    kind: 'Expense',
    category: 'Uncategorized',
  });
  await loadWorkspace(page, workspace);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Data health', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Data health/, level: 2 })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /needs? attention/ })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
  await page.getByRole('link', { name: 'Sort transactions', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Sort uncategorised', exact: true })).toBeVisible();
});

test('data health never says nothing needs attention while an area went unchecked', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let unchecked = ['prices', 'fx'];
  await page.route('**/api/health/data*', route =>
    route.fulfill({
      json: {
        summary: { attention: 0, info: 0 },
        checks: AREAS.map(area => ({ area, status: unchecked.includes(area) ? 'unavailable' : 'checked' })),
        issues: [],
      },
    }),
  );
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Data health', exact: true }).click();
  const summary = page.locator('.health-summary');
  await expect(summary).toContainText('Nothing found in what was checked');
  await expect(summary).toContainText('5 of 7 areas checked');
  await expect(summary).not.toContainText('Nothing needs attention');
  unchecked = [];
  await page.getByRole('button', { name: 'Run checks again' }).click();
  await expect(summary).toContainText('Nothing needs attention');
  await expect(summary).toContainText('7 of 7 areas checked');
});

test('a saved backup and a tested one are two dates, and only a failed backup is called one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const backups = {
    enabled: true,
    every: 'daily',
    keep: 7,
    waiting: false,
    count: 3,
    lastAt: '2026-10-19T08:00:00Z',
    nextAt: '2026-10-20T08:00:00Z',
    checked: null as null | { at: string; accounts: number; transactions: number },
    error: null,
  };
  await page.route('**/api/settings', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), backups } });
  });
  await page.route('**/api/backups/latest', route =>
    route.fulfill({ status: 500, json: { error: 'Synthetic download failure' } }),
  );
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Data & backups', exact: true }).click();
  const facts = page.locator('.backup-facts');
  await expect(facts).toContainText('3 backups kept');
  await expect(facts).toContainText('Not tested yet');
  await page.getByRole('button', { name: 'Download latest' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic download failure' })).toBeVisible();
  await expect(page.getByText('The last backup failed')).toHaveCount(0);
  backups.checked = { at: '2026-10-18T08:00:00Z', accounts: 8, transactions: 1 };
  await page.reload();
  await expect(facts).toContainText('8 accounts and 1 transaction came back');
  expect(await fitsWidth(page)).toBeTruthy();
});
