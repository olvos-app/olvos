// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Opening a sheet stops the page scrolling, which can take a classic scrollbar away and move the page across a width
// edge while the sheet is open: the sheet stays on screen, and closing it gives the focus back to something visible.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';

const PHONE = '(max-width: 600px)';
const WIDE = '(min-width: 861px)';

/** Where the focus is, and whether a person could see and reach it. */
const focus = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return { ok: false, what: 'body' };
    const rect = active.getBoundingClientRect();
    const shown = rect.width > 0 && rect.height > 0 && getComputedStyle(active).visibility !== 'hidden';
    return {
      ok: active.isConnected && shown && !active.closest('[inert]'),
      what: active.getAttribute('aria-label') ?? active.textContent?.trim().slice(0, 30),
    };
  });

/** The open sheet fits the window it is in. */
const fits = (page: Page) =>
  page.getByRole('dialog').evaluate(dialog => {
    const rect = dialog.getBoundingClientRect();
    return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1;
  });

for (const width of [600, 601, 610, 616, 860, 861, 870, 876]) {
  test(`at ${width} px a sheet stays on screen and the focus comes back where it can be seen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/overview');
    await expect(page.locator('main .card').first()).toBeVisible();
    const before = await page.evaluate(
      ([phone, wide]) => ({ phone: matchMedia(phone).matches, wide: matchMedia(wide).matches }),
      [PHONE, WIDE],
    );
    // Search, from wherever the window shows it.
    const search = page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first();
    await search.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await fits(page), `search at ${width} (${JSON.stringify(before)})`).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Polled: where the opener couldn't take it at once, it takes it a frame later, once the page has settled.
    await expect
      .poll(() => focus(page), { message: `focus after search at ${width}`, timeout: 2000 })
      .toMatchObject({
        ok: true,
      });
    // More, on the widths that have the tab bar: it fits, and closing it gives More the focus.
    const more = page.locator('.mobile-nav').getByRole('button', { name: /^More pages/ });
    if (await more.isVisible()) {
      await more.click();
      await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible();
      expect(await fits(page), `More at ${width}`).toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect
        .poll(() => focus(page), { message: `focus after More at ${width}`, timeout: 2000 })
        .toMatchObject({ ok: true });
      await expect(more).toBeFocused();
    }
  });
}
