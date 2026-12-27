// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The accessibility rules every page and dialog is held to, and when a page is ready to be read by them.
import { readFileSync } from 'node:fs';

import { expect, type Locator, type Page } from './clock';

type Axe = {
  run: (context: Element, options: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }>;
};
const source = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');

/** The WCAG A and AA problems axe finds in `within` (the whole page by default), as "rule: element" lines. */
export async function violations(page: Page, within: Locator = page.locator('html')) {
  await page.evaluate(source);
  return within.evaluate(async element => {
    const { violations } = await (window as unknown as { axe: Axe }).axe.run(element, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      // WCAG 2.5.3 label in name: a control's name starts with the text it shows, so voice control can use it.
      rules: { 'label-content-name-mismatch': { enabled: true } },
    });
    return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target[0]}`));
  });
}

/** Waits until the page shows its figures, not their placeholders, and nothing is still fading in. */
export async function settled(page: Page) {
  await expect(page.locator('main').getByRole('heading').first()).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            [...document.querySelectorAll('[aria-busy="true"]')].filter(e => e.getClientRects().length).length +
            document
              .getAnimations()
              .filter(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity).length,
        ),
      { timeout: 15_000 },
    )
    .toBe(0);
}
