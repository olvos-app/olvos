// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A source's figures draw what they say where a drawing helps.
import { expect, test } from './clock';

test('a source’s open gain draws what its holdings are worth against what was paid', async ({ page }) => {
  await page.goto('/#/investments/ibkr');
  const tile = page.locator('.stat').filter({ hasText: 'Open gain' });
  await expect(tile).toContainText(/\+€/);
  const meter = tile.locator('.mini-meter.positive');
  await expect(meter).toBeVisible();
  // The tick (what was paid) sits inside the bar when the holdings are worth more.
  const [fill, guide] = await meter.evaluate(el =>
    [...el.children].map(c => c.getBoundingClientRect()).map(r => r.left + r.width),
  );
  expect(guide).toBeLessThan(fill + 1);
});
