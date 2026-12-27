// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone layout at the largest text size and held sideways: finger-sized taps that don't change the look, amounts
// that never break, map labels that fit or are left out, and the tab bar kept on a sideways phone.
import { expect, type Locator, type Page, test } from './clock';
import { choose, openFromBar } from './controls';
import { fitsWidth } from './setup';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test.skip(({ browserName }) => browserName === 'firefox', 'Playwright’s Firefox cannot stand in for a phone');

/** Chooses a text size in Settings → Appearance, as a person would. */
async function textSize(page: Page, name: 'Default' | 'Extra large') {
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', name);
  await expect(page.locator('html')).toHaveAttribute('data-text-size', name === 'Default' ? 'default' : 'xlarge');
}

/** Whether a tap anywhere in a square of `size` around the control's centre lands on it. */
async function takes(control: Locator, size: number) {
  return control.evaluate((el, side) => {
    const box = el.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    // A pixel inside the edge: hit tests round to whole pixels.
    const reach = side / 2 - 1;
    const points = [-reach, 0, reach].flatMap(dx => [-reach, 0, reach].map(dy => [x + dx, y + dy]));
    // A point the engine hit-tests as nothing is off its page: Safari's desktop engine keeps a scrollbar's strip at
    // the right edge even when it stands in for a phone, so the last button in the bar loses its outer column there.
    const tested = points.filter(([px, py]) => document.elementFromPoint(px, py) !== null);
    return (
      tested.length >= 6 &&
      tested.every(([px, py]) => {
        const hit = document.elementFromPoint(px, py)!;
        return hit === el || el.contains(hit);
      })
    );
  }, size);
}

test('small controls take at least a 44px tap on a phone, without growing on screen', async ({ page }) => {
  await page.goto('/#/overview');
  const info = page.locator('.hero .info-tip').first();
  await expect(info).toBeVisible();
  const drawn = (await info.boundingBox())!;
  expect(drawn.width).toBeLessThan(30);
  expect(await takes(info, 44)).toBe(true);
  // The top bar's search and hide amounts reach Android's 48.
  for (const name of ['Search', 'Hide amounts']) {
    const button = page.locator('.topbar').getByRole('button', { name, exact: true });
    expect(await takes(button, 48), name).toBe(true);
  }

  await page.goto('/#/assets');
  const menu = page.locator('.icon-btn.phone-only').first();
  await expect(menu).toBeVisible();
  // Mid-screen, away from the floating add button.
  await menu.evaluate(el => el.scrollIntoView({ block: 'center' }));
  expect((await menu.boundingBox())!.width).toBeLessThan(40);
  expect(await takes(menu, 44)).toBe(true);

  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const close = page.locator('.assistant-panel-head .icon-btn').last();
  await expect(close).toBeVisible();
  expect((await close.boundingBox())!.width).toBeLessThan(40);
  expect(await takes(close, 44)).toBe(true);
});

test('sign-in’s button takes a 44px tap on a phone and keeps its drawn size', async ({ page }) => {
  await page.route('**/api/auth/status', route =>
    route.fulfill({
      json: { enabled: true, apiLevel: 1, twoFactor: false, password: true, oidc: null, signedIn: false, step: null },
    }),
  );
  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await expect(signIn).toBeVisible();
  expect((await signIn.boundingBox())!.height).toBeLessThan(44);
  expect(await takes(signIn, 44)).toBe(true);
});

test('at the largest text size no amount breaks, the tab labels stay apart and the map labels fit', async ({
  page,
}) => {
  await textSize(page, 'Extra large');
  for (const address of ['/#/overview', '/#/assets', '/#/investments']) {
    await page.goto(address);
    await expect(page.locator('main h1').first()).toBeVisible();
    await expect(page.locator('.page-skeleton')).toHaveCount(0);
    // Every amount on the page (a currency sign with digits) sits on one line.
    const broken = await page.evaluate(() => {
      const found: string[] = [];
      const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
      const amount = /[-+−]?[€$£]\s?\d[\d,.]*/g;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of (node.textContent ?? '').matchAll(amount)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const lines = new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.bottom)));
          if (lines.size > 1) found.push(match[0]);
        }
      }
      return found;
    });
    expect(broken, address).toEqual([]);
    expect(await fitsWidth(page), address).toBe(true);
  }
  // The tab labels never meet: each stays inside its own tab.
  const tabs = await page.locator('.mobile-nav button').evaluateAll(buttons =>
    buttons.map(button => {
      const label = button.querySelector('span:not(.count)')!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return label.left >= box.left - 0.5 && label.right <= box.right + 0.5;
    }),
  );
  expect(tabs).toEqual(tabs.map(() => true));

  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  await choose(card, 'Show holdings as', 'Map');
  const tiles = card.locator('.held-tile:not(.small)');
  await expect(tiles.first()).toBeVisible();
  // The phone sizes the tests and the devices use, upright and sideways.
  for (const width of [360, 390, 412, 430, 440, 844, 932]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(tiles.first()).toBeVisible();
    const labels = await tiles.evaluateAll(all =>
      all.map(tile => {
        // Inside the tile's border, where it clips.
        const edge = tile.getBoundingClientRect();
        const box = { top: edge.top + 2, bottom: edge.bottom - 2, left: edge.left + 2, right: edge.right - 2 };
        const lines = [...tile.querySelectorAll('strong, .num')].map(line => line.getBoundingClientRect());
        return {
          // A label is both lines, the symbol alone, or none.
          count: lines.length,
          inside: lines.every(
            r => r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right,
          ),
        };
      }),
    );
    for (const label of labels) expect([0, 1, 2]).toContain(label.count);
    expect(
      labels.every(label => label.inside),
      String(width),
    ).toBe(true);
  }
  await textSize(page, 'Default');
});

/** The style rules that apply to `selector` at this size, for one property. */
const ruleValues = (page: Page, selector: string, property: string) =>
  page.evaluate(
    ([sel, prop]) => {
      const values: string[] = [];
      const visit = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule) {
            if (matchMedia(rule.media.mediaText).matches) visit(rule.cssRules);
          } else if (rule instanceof CSSLayerBlockRule) {
            visit(rule.cssRules);
          } else if (rule instanceof CSSStyleRule && rule.selectorText.split(',').some(s => s.trim() === sel)) {
            // A shorthand holding env() leaves its longhands empty here: both are read.
            for (const name of [prop, prop.replace(/-(top|right|bottom|left)$/, '')]) {
              const value = rule.style.getPropertyValue(name);
              if (value) values.push(value);
            }
          }
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
      return values;
    },
    [selector, property],
  );

for (const viewport of [
  { width: 844, height: 390 },
  { width: 932, height: 430 },
]) {
  test(`a phone held sideways at ${viewport.width}×${viewport.height} keeps the tab bar, clear of the edges`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/#/overview');
    const tabs = page.getByRole('navigation', { name: 'Quick navigation' });
    await expect(tabs).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.locator('.assistant-side')).toBeHidden();
    // The short top bar keeps hiding amounts and search; the assistant is in More, as upright.
    await expect(page.locator('.assistant-top')).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeInViewport();
    // The bar, the page and the tabs keep a notch's and a rounded corner's room on each side.
    for (const selector of ['.topbar', '.content', '.mobile-nav']) {
      const left = (await ruleValues(page, selector, 'padding-left')).join(' ');
      const right = (await ruleValues(page, selector, 'padding-right')).join(' ');
      expect(left, selector).toContain('safe-area-inset-left');
      expect(right, selector).toContain('safe-area-inset-right');
    }
    expect((await ruleValues(page, '.topbar', 'min-height')).join(' ')).toContain('safe-area-inset-top');
    if (browserName === 'chromium') {
      // Only Chromium can stand in for a notch: the bar's own contents then start below it.
      const devtools = await page.context().newCDPSession(page);
      await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 30 } });
      await expect(page.locator('.topbar')).toHaveCSS('padding-top', '30px');
      await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
    }
    // Nothing in the top bar runs under the tab bar or past the screen's edges.
    const bar = (await page.locator('.topbar').boundingBox())!;
    const bottom = (await tabs.boundingBox())!;
    expect(bar.y + bar.height).toBeLessThanOrEqual(bottom.y);
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(viewport.height + 0.5);
    for (const button of await page.locator('.topbar button:visible').all()) {
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    // The chart's style menu is reachable: nothing floats over it.
    const style = page.locator('.hero .chart-view').first();
    await style.scrollIntoViewIfNeeded();
    expect(await takes(style, Math.min(32, (await style.boundingBox())!.height))).toBe(true);
    expect(await fitsWidth(page)).toBe(true);
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      await page.getByRole('button', { name: /^More pages/ }).click();
      await expect(
        page.getByRole('dialog', { name: 'More', exact: true }).getByRole('button', { name: 'Assistant', exact: true }),
      ).toBeVisible();
    }
  });
}

test('a wide window keeps its sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Quick navigation' })).toBeHidden();
});

test('on a phone holdings’ amounts end as far from the edge as their avatars start', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const card = page
    .locator('main .card')
    .filter({ has: page.getByRole('heading', { name: 'Holdings', exact: true }) })
    .first();
  const row = card.locator('tbody tr').first();
  await expect(row).toBeVisible();
  const insets = await row.evaluate(tr => {
    const box = tr.closest('.card')!.getBoundingClientRect();
    const avatar = tr.querySelector('.avatar')!.getBoundingClientRect();
    const amounts = [...tr.querySelectorAll('td')]
      .filter(td => getComputedStyle(td).display !== 'none')
      .at(-1)!
      .querySelector('strong')!
      .getBoundingClientRect();
    return { left: avatar.left - box.left, right: box.right - amounts.right };
  });
  expect(Math.abs(insets.left - insets.right)).toBeLessThanOrEqual(4);
});
