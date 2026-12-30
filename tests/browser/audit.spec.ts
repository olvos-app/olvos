// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The automated half of the accessibility pass: accents in both themes, advanced views, dialogs, 200% zoom,
// reduced motion and keyboard focus. A screen reader pass still needs a person.
import { SYNCED_PREFERENCES } from '../../shared/app/preferences.mjs';
import { settled, violations } from './axe';
import { expect, type Page, test } from './clock';

const ACCENTS = ['olive', 'indigo', 'teal', 'green', 'violet', 'amber', 'rose', 'slate', 'signal', 'tomato'];

/** What the page is asked to show, and the attribute each sets on the page, so a run can't pass on the wrong look. */
const SHOWN: Record<string, string> = { 'olvos-theme': 'theme', 'olvos-accent': 'accent', 'olvos-density': 'density' };
async function open(page: Page, route: string, prefs: Record<string, string> = {}) {
  // Look settings follow the person on the server; layouts stay on the device. Each goes where the app reads it.
  const synced = Object.fromEntries(Object.entries(prefs).filter(([key]) => SYNCED_PREFERENCES.includes(key)));
  expect((await page.request.post('/api/preferences', { data: { values: synced } })).ok()).toBeTruthy();
  await page.goto('about:blank');
  await page.goto('/#/overview');
  await page.evaluate(p => {
    localStorage.clear();
    for (const [key, value] of Object.entries(p)) localStorage.setItem(key, value);
  }, prefs);
  await page.goto('about:blank');
  await page.goto(`/#/${route}`);
  for (const [key, attribute] of Object.entries(SHOWN)) {
    if (prefs[key] && prefs[key] !== 'system') {
      await expect(page.locator('html')).toHaveAttribute(`data-${attribute}`, prefs[key]);
    }
  }
  await settled(page);
}

for (const density of ['comfortable', 'compact']) {
  test(`every accent, in both themes, keeps AA on the busiest pages (${density})`, async ({ page }) => {
    test.setTimeout(300_000);
    const found: string[] = [];
    for (const accent of ACCENTS) {
      for (const theme of ['light', 'dark']) {
        for (const route of ['overview', 'cash-flow', 'investments']) {
          await open(page, route, { 'olvos-accent': accent, 'olvos-theme': theme, 'olvos-density': density });
          for (const p of await violations(page)) found.push(`${accent}/${theme}/${route} ${p}`);
        }
      }
    }
    expect(found).toEqual([]);
  });
}

test('Investments, Cash flow and Planning with every section shown keep AA in both themes', async ({ page }) => {
  test.setTimeout(240_000);
  // "Everything" shows every section, the advanced ones included.
  const layouts = JSON.stringify({
    investments: { preset: 'all' },
    'cash-flow': { preset: 'all' },
    planning: { preset: 'all' },
  });
  const found: string[] = [];
  for (const theme of ['light', 'dark']) {
    for (const route of ['investments', 'cash-flow', 'planning']) {
      await open(page, route, { 'olvos-theme': theme, 'olvos-page-layouts': layouts });
      for (const p of await violations(page)) found.push(`${theme}/${route} ${p}`);
    }
  }
  expect(found).toEqual([]);
});

test('dialogs keep AA in both themes', async ({ page }) => {
  test.setTimeout(240_000);
  const dialogs: [string, string, (page: Page) => Promise<void>][] = [
    ['customize', 'cash-flow', p => p.getByRole('button', { name: 'Customise', exact: true }).click()],
    ['add a holding', 'investments', p => p.getByRole('button', { name: 'Add a holding' }).first().click()],
    [
      'investment plan',
      'planning',
      p =>
        p
          .getByRole('button', { name: /Set up my plan|Edit/ })
          .first()
          .click(),
    ],
  ];
  const found: string[] = [];
  for (const theme of ['light', 'dark']) {
    for (const [name, route, openDialog] of dialogs) {
      await open(page, route, { 'olvos-theme': theme });
      await openDialog(page);
      await expect(page.getByRole('dialog').first()).toBeVisible();
      await settled(page);
      for (const p of await violations(page, page.getByRole('dialog').first())) found.push(`${theme}/${name} ${p}`);
    }
  }
  expect(found).toEqual([]);
});

test('at 200% zoom nothing scrolls sideways and no control is cut off', async ({ page }) => {
  test.setTimeout(180_000);
  // 200% zoom on a 1280-wide window lays the page out at 640 CSS pixels.
  await page.setViewportSize({ width: 640, height: 900 });
  const found: string[] = [];
  for (const route of [
    'overview',
    'investments',
    'markets/EXON.DE',
    'cash-flow',
    'assets',
    'planning',
    'planning/retirement',
    'sources',
    'settings',
  ]) {
    await open(page, route);
    const result = await page.evaluate(() => {
      const issues: string[] = [];
      if (document.documentElement.scrollWidth > window.innerWidth + 1) {
        issues.push(`page scrolls sideways (${document.documentElement.scrollWidth}px)`);
      }
      // A control whose own text overflows its box, unless it deliberately shortens with an ellipsis.
      for (const el of document.querySelectorAll<HTMLElement>('button, [role="combobox"], [role="tab"], a, label')) {
        const box = el.getBoundingClientRect();
        if (!box.width || el.closest('[aria-hidden="true"], .sr-only, .narrow-hide')) continue;
        const style = getComputedStyle(el);
        if (el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== 'ellipsis' && style.overflow !== 'visible') {
          issues.push(
            `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)}" is cut off`,
          );
        }
      }
      return issues;
    });
    for (const issue of result) found.push(`${route}: ${issue}`);
  }
  expect(found).toEqual([]);
});

test('with reduced motion, nothing keeps moving', async ({ page }) => {
  const found: string[] = [];
  for (const route of ['overview', 'markets/EXCN-EUR', 'cash-flow']) {
    await open(page, route);
    await page.waitForTimeout(1500);
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter(a => a.playState === 'running' && (a.effect?.getTiming().iterations ?? 1) === Infinity)
        .map(a => ((a.effect as KeyframeEffect | null)?.target as Element | null)?.className?.toString() || 'element'),
    );
    for (const m of moving) found.push(`${route}: ${m} keeps animating`);
  }
  expect(found).toEqual([]);
});

test('keyboard focus is always visible', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Keyboard focus is checked with a keyboard');
  const found: string[] = [];
  for (const route of ['overview', 'cash-flow', 'investments']) {
    await open(page, route);
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      const issue = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        // A field inside a styled box shows focus on the box. What a card always wears is no sign of focus, so the look
        // with focus is held against the look without it.
        const look = () =>
          [el, el.parentElement, el.parentElement?.parentElement].map(node => {
            if (!node) return '';
            const style = getComputedStyle(node);
            const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
            return `${outline ? style.outline : ''} ${style.boxShadow}`;
          });
        const focused = look();
        el.blur();
        const resting = look();
        el.focus();
        return focused.some((style, i) => style !== resting[i])
          ? null
          : `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}"`;
      });
      if (issue) found.push(`${route}: ${issue} has no visible focus`);
    }
  }
  expect([...new Set(found)]).toEqual([]);
});
