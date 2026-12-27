// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The narrowest phones (320 px, or 400% zoom): choices read whole, and no action is out of sight to the side.
import { expect, test } from './clock';
import { choose } from './controls';

for (const address of ['/#/settings/appearance', '/#/overview', '/#/markets', '/#/tools', '/#/planning']) {
  test(`choices read whole at 320 px on ${address}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(address);
    await expect(page.locator('main .segmented').filter({ visible: true }).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const cut = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.segmented')]
          .filter(el => el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1)
          .map(el => el.getAttribute('aria-label') ?? el.textContent?.trim()),
      );
    await expect.poll(cut).toEqual([]);
  });
}

test('on a phone no page keeps an action out of sight to the side', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  test.setTimeout(120_000);
  const paths = [
    'overview',
    'cash-flow',
    'cash-flow/reports',
    'investments',
    'assets',
    'assets/loan',
    'planning/month',
    'markets',
    'markets/AAPL',
    'sources',
    'tools',
  ];
  for (const [width, size] of [
    [360, 'default'],
    [360, 'xlarge'],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/settings/appearance');
    await choose(page, 'Text size', size === 'default' ? 'Default' : 'Extra large');
    for (const path of paths) {
      await page.goto(`/#/${path}`);
      await page.reload();
      await expect(page.locator('main h1').first()).toBeAttached();
      await expect(page.locator('html')).toHaveAttribute('data-text-size', size);
      const hidden = await page.locator('.page-actions').evaluateAll(rows =>
        rows
          .filter(row => row.getBoundingClientRect().width > 0)
          .flatMap(row => [...row.querySelectorAll('button, a')])
          .filter(e => {
            const box = e.getBoundingClientRect();
            return box.width > 0 && (box.left < -1 || box.right > innerWidth + 1);
          })
          .map(e => e.getAttribute('aria-label') ?? e.textContent),
      );
      expect(hidden, `${path} at ${width} ${size}`).toEqual([]);
    }
  }
});
