// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a touch screen the small controls (an info button, a card's ask button) take a press across a finger's width.
import { expect, test } from './clock';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test('a press beside a small info button still reaches it', async ({ page }) => {
  await page.goto('/#/investments');
  const tip = page.locator('.info-tip').first();
  await expect(tip).toBeVisible();
  await tip.scrollIntoViewIfNeeded();
  const box = (await tip.boundingBox())!;
  expect(box.width).toBeLessThan(24);
  // 15 px beside its centre, well outside the drawn circle: still the button.
  const reached = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.info-tip')),
    [box.x + box.width / 2, box.y + box.height / 2 + 15],
  );
  expect(reached).toBe(true);
});

test('no control on the main pages is smaller than a finger can press', async ({ page }) => {
  for (const path of ['investments', 'cash-flow', 'overview', 'planning', 'assets', 'settings/categories']) {
    await page.goto(`/#/${path}`);
    await expect(page.locator('main h1:visible').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('main button, main a[href], main [role=button], main summary')]
        .filter(element => {
          const box = element.getBoundingClientRect();
          // A chart's day columns are one control read by sliding along them, not buttons pressed one by one.
          if (!box.width || !box.height || element.matches('.month-bar')) return false;
          // A control may keep its look and take the press across an invisible area around it (some grow in height
          // only, so a neighbour beside them is never pressed instead).
          const areas = ['::before', '::after']
            .map(part => getComputedStyle(element, part))
            .filter(area => area.content !== 'none' && area.position === 'absolute');
          const height = Math.max(box.height, ...areas.map(area => parseFloat(area.height) || 0));
          const width = Math.max(box.width, ...areas.map(area => parseFloat(area.width) || 0));
          return height < 32 || width < 24;
        })
        .map(element => `${element.className || element.tagName}: ${element.textContent?.trim().slice(0, 30)}`),
    );
    expect(small, path).toEqual([]);
  }
});

test('a press at the end of a saved report’s name opens it, never its close button beside it', async ({ page }) => {
  const name = 'Groceries by month';
  await page.request.post('/api/reports/save', { data: { name, show: 'spending', by: 'category', over: 'month' } });
  await page.goto('/#/cash-flow/reports');
  const open = page.getByRole('list', { name: 'Saved reports' }).getByRole('button', { name, exact: true });
  await expect(open).toBeVisible();
  const box = (await open.boundingBox())!;
  const reached = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent,
    [box.x + box.width - 2, box.y + box.height / 2],
  );
  expect(reached).toBe(name);
});
