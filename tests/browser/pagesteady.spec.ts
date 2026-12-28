// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The pages opened every day stand still while they are read: a card that moves takes a press with it.
import { expect, type Page, test } from './clock';

/**
 * How far a card may move, in pixels. A first visit can't know every length: `first` names the parts that depend on one
 * (how many bills or payments there are, whether an amount wraps), with their limit. A later visit remembers them all.
 */
const STILL = 4;
const PAGES: { page: string; first?: Record<string, number> }[] = [
  {
    page: 'overview',
    first: {
      'Money in and out': 20,
      'Spending by category': 20,
      'Latest payments': 20,
      'Upcoming bills': 20,
      'What moved your investments': 20,
      'Key numbers': 20,
    },
  },
  {
    page: 'cash-flow',
    // A long payment name takes one line or two depending on how the system draws text, so there is a line to spare.
    first: { 'Recurring payments': 60, 'Spending by category': 118, Transactions: 118, Accounts: 683 },
  },
  { page: 'assets' },
  { page: 'investments' },
  { page: 'markets' },
  { page: 'tools' },
];
/** What the page needs before its first paint; everything else is held back. */
const SHELL = /\/api\/(?:workspace|auth\/status|session|preferences|events)(?:\?|$)/;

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
      for (const part of document.querySelectorAll('main :is(.card, .stats, h1)')) {
        const box = part.getBoundingClientRect();
        if (!box.height || part.parentElement!.closest('.card')) continue;
        const name = part.querySelector('h2, .stat > span')?.textContent || part.className.split(' ')[0];
        const at = seen.get(name) ?? 0;
        seen.set(name, at + 1);
        (tops[`${name} ${at || ''}`.trim()] ??= []).push(Math.round(box.top + scrollY));
      }
    };
    note();
  });
}

/** Each read comes at its own moment, the exchange rates among them; returns how many are still to come. */
async function slowReads(page: Page) {
  let held = 0;
  let waiting = 0;
  await page.route(/\/api\//, async route => {
    if (SHELL.test(route.request().url())) return route.continue();
    waiting += 1;
    await new Promise(resolve => setTimeout(resolve, 500 + (held++ % 5) * 150));
    await route.continue().catch(() => undefined);
    waiting -= 1;
  });
  return () => waiting;
}

/** The parts that moved more than they may, with every place they stood in. */
async function moved(page: Page, waiting: () => number, limits: Record<string, number> = {}) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(waiting, { timeout: 15_000 }).toBe(0);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const tops = await page.evaluate(() => (globalThis as unknown as { __tops: Record<string, number[]> }).__tops);
  expect(Object.keys(tops).length).toBeGreaterThan(1);
  return Object.entries(tops)
    .filter(([name, seen]) => Math.max(...seen) - Math.min(...seen) > (limits[name] ?? STILL))
    .map(([name, seen]) => `${name}: ${[...new Set(seen)].join(' > ')}`);
}

for (const width of [390, 1280]) {
  for (const { page: name, first } of PAGES) {
    test(`${name} stands still while it is read, on a first and a later visit, at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const waiting = await slowReads(page);
      await watchTops(page);
      await page.goto(`/#/${name}`);
      expect.soft(await moved(page, waiting, first), 'first visit').toEqual([]);
      // The heights are saved a moment after the last one changed, and at the latest once the hold is over.
      await page.waitForTimeout(5000);
      await page.reload();
      expect.soft(await moved(page, waiting), 'later visit').toEqual([]);
    });
  }
}
