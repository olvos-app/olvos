// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Year by year on Growth: all three cases are in view on a phone, with no sideways scrolling to find the third.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

// A list when the card can't fit the cases side by side: a phone, or a tablet with the assumptions beside it.
for (const [width, list] of [
  [390, true],
  [820, true],
  [1024, true],
  [1280, false],
  [1440, false],
] as const) {
  test(`year by year shows every case at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/planning/growth');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Year by year' }) });
    await expect(card).toBeVisible();
    const shown = list ? card.locator('.plan-years-list') : card.locator('table.plan-years');
    await expect(shown).toBeVisible();
    await expect(list ? card.locator('table.plan-years') : card.locator('.plan-years-list')).toBeHidden();
    for (const name of ['Cautious', 'Base', 'Optimistic']) {
      const label = shown.getByText(new RegExp(`^${name}`)).first();
      await expect(label).toBeVisible();
      // In view, not behind a scroller's edge.
      const box = (await label.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    if (list) {
      // Each year names its cases, each with its amount in today's money beneath.
      const year = card.locator('.plan-years-list section').first();
      await expect(year.locator('dt')).toHaveCount(3);
      await expect(year.locator('dd small')).toHaveCount(3);
      await expect(year.locator('dd small').first()).toContainText('today');
    }
    // The table, where shown, has every case in view without scrolling inside the card.
    if (!list) {
      const wrap = card.locator('.plan-years-wrap');
      expect(await wrap.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    }
    expect(await fitsWidth(page)).toBeTruthy();
  });
}
