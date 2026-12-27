// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone a chart's View menu sits in the strip kept for its reading, not on a row of its own, and steps aside
// while a reading is shown there.
import { expect, test } from './clock';
import { showWidgets } from './controls';

test('a phone chart keeps its View menu in the reading strip, out of the way of a reading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, ['outlook']);

  const card = page.locator('[data-widget="outlook"]');
  const view = card.locator('.time-chart > .chart-style');
  const plot = card.locator('.plot-body');
  await expect(view).toBeVisible();
  const menu = (await view.boundingBox())!;
  const body = (await plot.boundingBox())!;
  // Above the plot itself, inside the strip rather than on a row of its own.
  expect(menu.y + menu.height).toBeLessThanOrEqual(body.y);
  const grid = (await card.locator('.plot-grid').boundingBox())!;
  expect(menu.y).toBeGreaterThanOrEqual(grid.y - 1);

  // A reading pinned with a tap takes the strip; the menu comes back when it is let go.
  await plot.click({ position: { x: body.width / 2, y: body.height / 2 } });
  await expect(card.locator('.plot-tooltip')).toBeVisible();
  await expect(view).toBeHidden();
  // Escape lets go of the pin; the pointer leaves the plot.
  await page.keyboard.press('Escape');
  await page.mouse.move(1, 1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(view).toBeVisible();
});

test('on a phone, a chart’s reading sits in its strip above the plot, not over the line being read', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'The reading floats over the plot only where there is room beside it');
  await page.goto('/#/overview');
  const body = page.locator('.plot-body').first();
  await body.scrollIntoViewIfNeeded();
  const box = (await body.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.4);
  const reading = page.locator('.plot-tooltip').first();
  await expect(reading).toBeVisible();
  const tip = (await reading.boundingBox())!;
  expect(tip.y + tip.height).toBeLessThanOrEqual(box.y + 1);
  // The readout strip keeps its room, so reading a value doesn't move the chart.
  expect((await body.boundingBox())!.y).toBe(box.y);
});
