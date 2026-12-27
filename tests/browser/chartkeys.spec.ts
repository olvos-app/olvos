// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A chart's chosen style is kept per browser by the kind of chart, never by the chart's name (which can be an
// account's, a holding's or a goal's), not even hashed. Styles kept by name in earlier versions are removed.
import { expect, test } from './clock';
import { chartStyle, overviewView } from './controls';

test('chart styles are kept by kind of chart only, and the older store by name is removed', async ({ page }) => {
  await page.goto('/#/overview');
  await page.evaluate(() =>
    localStorage.setItem('olvos-chart-styles-v1', JSON.stringify({ 'allocation:Synthetic Savings Goal': 'bars' })),
  );
  await page.reload();
  await overviewView(page, 'Investing');
  await chartStyle(page.locator('.allocation-chart').first(), 'Treemap');
  const kept = await page.evaluate(() => ({
    now: JSON.parse(localStorage.getItem('olvos-chart-styles-v2') ?? '{}'),
    old: localStorage.getItem('olvos-chart-styles-v1'),
  }));
  expect(kept.old).toBeNull();
  for (const key of Object.keys(kept.now)) expect(key).toMatch(/^[a-z][a-z-]*$/);
  expect(kept.now.allocation).toBe('treemap');
  // Remembered after a reload.
  await page.reload();
  await expect(page.locator('.allocation-chart').first().locator('.treemap-cell').first()).toBeVisible();
});
