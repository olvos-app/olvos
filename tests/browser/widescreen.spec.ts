// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a large monitor the page sits in the middle of the room beside the sidebar, not against it; on a laptop it
// fills that room as before.
import { expect, test } from './clock';

test('on a 27-inch screen each page is centred beside the sidebar; on a laptop it fills the room', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A desktop layout');
  for (const [width, height, centred] of [
    [2560, 1440, true],
    [1512, 945, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const route of ['overview', 'assets', 'cash-flow', 'investments']) {
      await page.goto(`/#/${route}`);
      await expect(page.locator('.content')).toBeVisible();
      // The sidebar eases its width after a resize, so read the gaps once it has settled.
      const gaps = async () =>
        page.evaluate(() => {
          const box = document.querySelector('.content')!.getBoundingClientRect();
          const side = document.querySelector('.sidebar')!.getBoundingClientRect();
          // The page's own width, without a scrollbar the browser may draw.
          const room = document.documentElement.clientWidth;
          return { left: box.left - side.right, right: room - box.right, width: box.width, room, side: side.width };
        });
      if (centred) {
        await expect
          .poll(async () => {
            const g = await gaps();
            return Math.abs(g.left - g.right);
          })
          .toBeLessThanOrEqual(2);
        const g = await gaps();
        expect(g.width).toBeLessThan(g.room - g.side);
      } else {
        await expect
          .poll(async () => {
            const g = await gaps();
            return Math.max(g.left, g.right);
          })
          .toBeLessThanOrEqual(1);
      }
    }
  }
});
