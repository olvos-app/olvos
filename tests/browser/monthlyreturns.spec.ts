// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments, month by month: returns as a heatmap, lines or bars.
import { violations } from './axe';
import { expect, test } from './clock';
import { chartStyle, chartStyles, chooseView } from './controls';

test('investments: the Returns view adds month-by-month returns as a heatmap with the year totals', async ({
  page,
}) => {
  await page.goto('/#/investments');
  await expect(page.getByRole('region', { name: 'Monthly returns' })).toHaveCount(0);
  await chooseView(page, 'Returns');
  const heatmap = page.getByRole('region', { name: 'Monthly returns' });
  await expect(heatmap).toBeVisible();
  // A table on a wide screen; on a phone a block per year, its twelve months in view without scrolling sideways.
  const year = heatmap.getByRole('rowheader', { name: '2026' }).or(heatmap.getByRole('group', { name: /^2026/ }));
  await expect(year).toBeVisible();
  if (page.viewportSize()!.width <= 600) {
    await expect(heatmap.locator('table')).toHaveCount(0);
    await expect(heatmap.getByRole('group', { name: /^2026/ }).getByRole('listitem')).toHaveCount(12);
    expect(await heatmap.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  }
  await expect(page.getByText(/\d+ of \d+ months up/)).toBeVisible();
  await expect(page.getByText(/^Best /)).toBeVisible();
  // Tinted cells keep readable text in both themes.
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await violations(page, heatmap), colorScheme).toEqual([]);
  }
});

test('monthly returns switch between heatmap, lines and bars without inventing candles', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Returns');
  const controls = page.getByRole('group', { name: 'Monthly returns: chart type', exact: true });
  await chartStyle(controls, 'Line');
  const chart = page.getByRole('group', { name: 'Monthly returns', exact: true });
  await expect(chart.getByRole('slider')).toBeVisible();
  await chartStyle(controls, 'Bars');
  expect(await chart.locator('.plot-column').count()).toBeGreaterThan(0);
  expect(await chartStyles(controls)).not.toContain('Candles');
  await chartStyle(controls, 'Heatmap');
  await expect(page.getByRole('region', { name: 'Monthly returns', exact: true })).toBeVisible();
});
