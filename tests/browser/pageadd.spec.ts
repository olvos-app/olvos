// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a phone a page's add button sits on its title's line, as on Cash flow: "Add" on screen, its full name read out.
// It scrolls away with the page and never lies over a figure further down.
import { expect, test } from './clock';

for (const [path, name] of [
  ['/#/assets', 'Add account or asset'],
  ['/#/investments', 'Add a holding'],
] as const) {
  test(`on a phone, ${name} stays in the page header`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(path);
    await page.reload();
    const add = page.locator('.page-title-line').getByRole('button', { name });
    await expect(add).toBeVisible();
    await expect(add).toHaveText('Add');
    // Only one, and on the title's line: the row of choices under it has none.
    await expect(page.locator('.page-head').getByRole('button', { name })).toHaveCount(1);
    expect(await add.evaluate(el => getComputedStyle(el).position)).not.toBe('fixed');
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // Scrolled down, it has gone with the header.
    await page.mouse.wheel(0, 900);
    await expect.poll(async () => (await add.boundingBox())!.y).toBeLessThan(0);
  });
}
