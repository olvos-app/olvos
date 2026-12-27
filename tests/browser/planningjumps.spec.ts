// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning's month review sends you to the card that answers each step: it lands with that card's heading clear of the
// sticky top bar and in focus, on a phone upright and on its side, on a wide screen, and at Extra large text.
import type { Locator } from '@playwright/test';

import { expect, test } from './clock';
import { fitsWidth } from './setup';

/** Nothing sits over it (the sticky top bar, say): the point at its left middle is the element itself. */
const uncovered = (target: Locator) =>
  expect
    .poll(() =>
      target.evaluate(element => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
        return box.top >= 0 && box.bottom <= innerHeight && !!hit && (hit === element || element.contains(hit));
      }),
    )
    .toBe(true);

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1280, 800],
] as const) {
  for (const size of ['default', 'xlarge'] as const) {
    test(`at ${width}×${height}, ${size} text, each review step lands on its card below the top bar`, async ({
      page,
    }) => {
      const saved = await page.request.post('/api/plan/save', {
        data: {
          currency: 'USD',
          lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
        },
      });
      expect(saved.ok()).toBeTruthy();
      expect(
        (await page.request.post('/api/preferences', { data: { values: { 'olvos-text-size': size } } })).ok(),
      ).toBeTruthy();
      await page.setViewportSize({ width, height });
      await page.goto('/#/planning');
      const review = page.locator('.contribution-review');
      for (const [link, heading] of [
        ['See plan against actual', 'Did the buys happen?'],
        ['See allowances', 'Contribution limits'],
        ['See the plan', /plan$/],
      ] as const) {
        const go = review
          .getByRole('button', { name: link })
          .or(review.getByRole('link', { name: link }))
          .first();
        await go.scrollIntoViewIfNeeded();
        await go.click();
        const target = page.getByRole('heading', { name: heading }).first();
        await expect(target, link).toBeFocused();
        await uncovered(target);
      }
      expect(await fitsWidth(page)).toBe(true);
    });
  }
}
