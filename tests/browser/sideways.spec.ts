// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A phone held sideways (wide but short, on touch) is still a phone: a listing puts its price and chart first, with
// the chart's tools in one menu and its ranges as three shortcuts and More, as upright.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 915, height: 412 } });

test('held sideways, a listing shows its chart in the first screen with a phone’s tools and ranges', async ({
  page,
}) => {
  test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'needs a touch screen');
  await page.goto('/#/markets/EXON.DE');
  const chart = page.locator('.pro-chart').first();
  await expect(chart).toBeVisible();
  // The tools are one menu, not a row of every choice.
  await expect(chart.locator('.pro-wide')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Chart tools' }).first()).toBeVisible();
  // Three ranges and More, not eight.
  const ranges = page.getByRole('group', { name: 'Range' }).first();
  await expect(ranges.getByRole('button', { name: '5Y', exact: true })).toBeHidden();
  await expect(ranges.getByRole('button', { name: '1Y', exact: true })).toBeVisible();
  // More sits beside the ranges, and the chart's own head stays short: the plot follows it closely.
  const more = (await page.locator('.range-switch .range-more').first().boundingBox())!;
  const one = (await ranges.getByRole('button', { name: '1Y', exact: true }).boundingBox())!;
  expect(Math.abs(more.y + more.height / 2 - (one.y + one.height / 2))).toBeLessThan(8);
  const card = (await chart.boundingBox())!;
  const plot = (await chart.locator('canvas').first().boundingBox())!;
  expect(plot.y - card.y).toBeLessThan(100);
  expect(await fitsWidth(page)).toBeTruthy();
});
