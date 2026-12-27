// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning's cards stand at their size from the first paint: a card that moves while its numbers are read takes a
// press with it.
import { expect, type Page, test } from './clock';

const TABS = ['month', 'growth', 'retirement', 'goal', 'loan', 'decisions', 'choices', 'compare'];
/** Rounding, and a figure that wraps a pixel or two apart. */
const STILL = 4;
/** What the page needs before its first paint; everything else is held back. */
const SHELL = /\/api\/(?:workspace|auth\/status|session|preferences|events|planning\/profile)(?:\?|$)/;

/** Notes the top of each card on every frame, from the first one drawn in the app's typeface. */
async function watchTops(page: Page) {
  await page.addInitScript(() => {
    const tops: Record<string, number[]> = {};
    Object.assign(globalThis, { __tops: tops });
    const note = () => {
      requestAnimationFrame(note);
      // The app's own typeface, not the browser's stand-in for it: the first visit's swap isn't what is measured here.
      if (document.fonts.status !== 'loaded' || ![...document.fonts].some(font => font.status === 'loaded')) return;
      const seen = new Map<string, number>();
      for (const part of document.querySelectorAll('main :is(.card, .stats, .plan-tabs, h1)')) {
        const box = part.getBoundingClientRect();
        if (!box.height || part.parentElement!.closest('.card')) continue;
        const name = part.querySelector('h2, .stat > span, summary strong')?.textContent ?? part.className;
        const at = seen.get(name) ?? 0;
        seen.set(name, at + 1);
        (tops[`${name} ${at || ''}`.trim()] ??= []).push(Math.round(box.top + scrollY));
      }
    };
    note();
  });
}

for (const width of [390, 1280]) {
  for (const tab of TABS) {
    test(`Planning’s ${tab} stands still while its numbers are read, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      // Each read comes at its own moment, the exchange rates among them.
      let held = 0;
      let waiting = 0;
      await page.route(/\/api\//, async route => {
        const url = route.request().url();
        if (SHELL.test(url)) return route.continue();
        waiting += 1;
        await new Promise(resolve => setTimeout(resolve, 500 + (held++ % 5) * 150));
        await route.continue().catch(() => undefined);
        waiting -= 1;
      });
      await watchTops(page);
      await page.goto(`/#/planning/${tab}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
      await expect.poll(() => waiting, { timeout: 15_000 }).toBe(0);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const tops = await page.evaluate(() => (globalThis as unknown as { __tops: Record<string, number[]> }).__tops);
      expect(Object.keys(tops).length).toBeGreaterThan(1);
      const moved = Object.entries(tops)
        .filter(([, seen]) => Math.max(...seen) - Math.min(...seen) > STILL)
        .map(([name, seen]) => `${name}: ${[...new Set(seen)].join(' > ')}`);
      expect(moved).toEqual([]);
    });
  }
}
