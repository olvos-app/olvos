// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Key pages and the component preview, in both themes and both densities: the guardrail for design-token changes.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from '../browser/clock';

const PAGES = ['overview', 'investments', 'cash-flow', 'planning', 'settings/components'];

test.beforeAll(async ({ request }) => {
  expect(
    (await request.post('/api/workspace/replace', { data: { confirm: 'REPLACE', workspace: demoWorkspace() } })).ok(),
  ).toBeTruthy();
});

for (const theme of ['light', 'dark']) {
  for (const density of ['comfortable', 'compact']) {
    for (const route of PAGES) {
      test(`${route} in ${theme}, ${density}`, async ({ page }) => {
        test.skip(
          density === 'compact' && route !== 'overview' && route !== 'settings/components',
          'Density is checked on two pages',
        );
        await page.goto('/#/overview');
        await page.evaluate(
          ([t, d]) => {
            localStorage.clear();
            localStorage.setItem('olvos-theme', t);
            localStorage.setItem('olvos-density', d);
          },
          [theme, density],
        );
        await page.goto('about:blank');
        await page.goto(`/#/${route}`);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(800);
        await expect(page).toHaveScreenshot(`${route.replace('/', '-')}-${theme}-${density}.png`, { fullPage: true });
      });
    }
  }
}
