// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A tile's amount is shown whole: a drawing beside it never takes the room its last digits need.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { loadWorkspace } from './setup';

// Extra large text makes four tiles to a row the narrowest: the page's answer then shrinks to fit, never cut.
for (const width of [1280, 1024, 390]) {
  for (const size of ['default', 'xlarge'] as const) {
    test(`summary tiles show their amounts whole at ${width} px, ${size} text`, async ({ page }) => {
      const saved = await page.request.post('/api/preferences', { data: { values: { 'olvos-text-size': size } } });
      expect(saved.ok()).toBeTruthy();
      await page.addInitScript(value => localStorage.setItem('olvos-text-size', value), size);
      await page.setViewportSize({ width, height: 900 });
      for (const [url, title] of [
        ['/#/investments', 'Investments'],
        ['/#/cash-flow', 'Cash flow'],
        ['/#/planning/month', 'Planning'],
      ]) {
        await page.goto(url);
        // The last page's tiles stay in the document, hidden, until this one is drawn.
        await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
        const amounts = page.locator('.stats > .stat > strong');
        // Measured once the figures have arrived: a tile still waiting shows a dash, which always fits.
        await expect(amounts.first()).toContainText(/\d/);
        // And in the app's own font, which is wider than the one shown while it loads.
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('.stats > .stat > strong:has-text("…")')).toHaveCount(0);
        await expect(amounts.first()).toBeVisible();
        // Measured, not read: text that is cut short still contains every character.
        expect(await page.evaluate(cutFigures), url).toEqual([]);
      }
    });
  }
}

// A holding's own figures sit in a narrow panel beside its chart: on a tablet that panel is at its narrowest.
for (const width of [1280, 1024, 820, 390]) {
  for (const prices of ['with prices', 'without prices'] as const) {
    test(`a holding's figures show whole at ${width} px, ${prices}`, async ({ page }) => {
      if (prices === 'without prices') {
        await page.route('**/api/markets/chart', route =>
          route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
        );
      }
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/#/investments');
      for (const name of [/^VOO/, /^BTC/]) {
        await page.getByRole('button', { name }).first().click();
        const amounts = page.locator('.holding-stats .stat > strong');
        await expect(amounts.first()).toContainText(/\d/);
        await page.evaluate(() => document.fonts.ready);
        const cut = await amounts.evaluateAll(cells =>
          cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent),
        );
        expect(cut, String(name)).toEqual([]);
        await page.goBack();
      }
    });
  }
}

// The smallest size still has a limit: an amount wider than its tile even then goes onto more lines, whole, and only
// ever between digit groups. Real synthetic amounts, so the figures are formatted as the app formats them.
function huge() {
  const workspace = demoWorkspace();
  workspace.accounts.push({
    id: 'big',
    name: 'Synthetic big fund',
    kind: 'Investments',
    institution: 'Synthetic',
    currency: 'EUR',
    amount: '987654321098.76',
    fx: '1',
    asOf: '2026-10-20',
    fxDate: '2026-10-20',
  } as never);
  workspace.transactions.push({
    id: 'big-out',
    date: '2026-10-11',
    description: 'Synthetic purchase',
    amount: '987654321098.76',
    kind: 'Expense',
    category: 'Shopping',
    accountId: 'cash',
  } as never);
  return workspace;
}
const settled = async () => {
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  // The figure rises a few pixels as it appears: measured once that has finished.
  await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => undefined)));
};
// What is drawn: the amount's own box inside its tile, and nothing hidden past its edge (a button's padding may
// overhang a little below).
const cutFigures = () =>
  [...document.querySelectorAll<HTMLElement>('.stats > .stat > strong')]
    .filter(cell => {
      const tile = cell.getBoundingClientRect();
      const amount = (cell.querySelector('.value-in') ?? cell).getBoundingClientRect();
      return (
        cell.scrollWidth > cell.clientWidth + 1 ||
        amount.left < tile.left - 1 ||
        amount.right > tile.right + 1 ||
        // A tile that grew with its amount pushes the row past the screen instead.
        tile.right > innerWidth + 1 ||
        amount.bottom > tile.bottom + 1
      );
    })
    .map(cell => cell.textContent);
// Each figure's lines as drawn, character by character (what a screen reader hears after it is left out).
const figureLines = () =>
  [...document.querySelectorAll<HTMLElement>('.stats > .stat > strong')].map(cell => {
    const lines = new Map<number, string>();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('.sr-only')) continue;
      const text = node.textContent ?? '';
      for (let i = 0; i < text.length; i++) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const box = range.getBoundingClientRect();
        if (!box.width) continue;
        const top = Math.round(box.top / 6);
        lines.set(top, (lines.get(top) ?? '') + text[i]);
      }
    }
    return { wraps: cell.classList.contains('wraps'), lines: [...lines.values()] };
  });

async function open(page: Page, url: string, size: string, locale = '') {
  const saved = await page.request.post('/api/preferences', {
    data: { values: { 'olvos-text-size': size, 'olvos-locale': locale } },
  });
  expect(saved.ok()).toBeTruthy();
  // A fresh load, not only a new address: moving within the page wouldn't read the newly saved choices.
  await page.goto('about:blank');
  await page.goto(url);
  // The choice in place: what the page writes its figures in is what was saved.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-locale') ?? '')).toBe(locale);
  const first = page.locator('.stats > .stat > strong').first();
  await expect(first).toContainText(/\p{Nd}/u);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(settled);
}

for (const [width, height] of [
  [1280, 900],
  [1024, 900],
  [932, 430],
  [430, 932],
] as const) {
  for (const size of ['default', 'xlarge'] as const) {
    test(`a very large amount wraps whole between its digit groups at ${width}×${height}, ${size} text`, async ({
      page,
    }) => {
      await loadWorkspace(page, huge());
      await page.setViewportSize({ width, height });
      for (const [url, locale] of [
        ['/#/investments', ''],
        ['/#/cash-flow', ''],
        ['/#/investments', 'de-DE'],
        ['/#/cash-flow', 'fr-FR'],
        // Native digits, as a browser set to these regions writes them (Bengali groups by two, Arabic its own marks).
        ['/#/investments', 'bn-BD'],
        ['/#/cash-flow', 'ar-EG'],
      ] as const) {
        await open(page, url, size, locale);
        expect(await page.evaluate(cutFigures), `${url} ${locale}`).toEqual([]);
        for (const { lines } of (await page.evaluate(figureLines)).filter(f => /\p{Nd}/u.test(f.lines.join('')))) {
          const shown = `${url} ${locale}: ${lines.join(' | ')}`;
          for (const line of lines) {
            // Never a sign, a currency or the decimals on a line of their own, nor a line starting at a separator.
            expect(line, shown).toMatch(/\p{Nd}/u);
            expect(line, shown).not.toMatch(/^[\s.,'\u2019\u066B\u066C]/u);
          }
          // Each line but the last ends after a digit group, and the decimals stay with the digits before them.
          for (const line of lines.slice(0, -1)) expect(line, shown).toMatch(/\p{Nd}[.,\s'\u2019\u066C]$/u);
          if (lines.length > 1) {
            expect(lines.at(-1), shown).toMatch(/\p{Nd}[.,\u066B]\p{Nd}{2}(?!\p{Nd})|^\P{Nd}*\p{Nd}+\P{Nd}*$/u);
          }
        }
      }
    });
  }
}

test('a figure that wrapped goes back to one line, and hidden amounts are never cut', async ({ page }) => {
  await loadWorkspace(page, huge());
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/#/investments', 'xlarge');
  expect((await page.evaluate(figureLines))[0].wraps).toBe(true);
  // Only the big account's own source: its value is the same, the others' are short and stay on one line.
  const sources = page.getByRole('group', { name: 'Investment source' });
  await sources.getByRole('button', { name: 'Long-term portfolio', exact: true }).click();
  await page.evaluate(settled);
  for (const figure of await page.evaluate(figureLines)) {
    expect(figure.wraps).toBe(false);
    expect(figure.lines.length).toBeLessThanOrEqual(1);
  }
  await sources.getByRole('button', { name: 'All sources', exact: true }).click();
  await page.keyboard.press('Shift+H');
  await page.evaluate(settled);
  expect(await page.evaluate(cutFigures)).toEqual([]);
  await page.keyboard.press('Shift+H');
});

test('a figure is measured again when the text size changes after it was drawn', async ({ page }) => {
  await loadWorkspace(page, huge());
  await page.setViewportSize({ width: 1024, height: 900 });
  await open(page, '/#/investments', 'default');
  expect(await page.evaluate(cutFigures)).toEqual([]);
  // Only the root's size changes, as from Settings or the phone: the figure fits again at the new size.
  await page.evaluate(() => (document.documentElement.dataset.textSize = 'xlarge'));
  await page.evaluate(settled);
  expect(await page.evaluate(cutFigures)).toEqual([]);
});

test('four tiles stand in one row or two by two, never three and one', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) <= 640, 'a phone always pairs them');
  await page.goto('/#/investments');
  const tiles = page.locator('#main-content .stats:not(.answer) > .stat');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.first().locator('strong')).toContainText(/\d/);
  const rows = () =>
    tiles.evaluateAll(all => Object.values(Object.groupBy(all, el => String(el.offsetTop))).map(row => row!.length));
  const seen = new Set<string>();
  for (let width = 1500; width >= 700; width -= 50) {
    await page.setViewportSize({ width, height: 900 });
    const now = (await rows()).join('+');
    expect(['4', '2+2'], `at ${width} px`).toContain(now);
    seen.add(now);
  }
  expect([...seen].sort()).toEqual(['2+2', '4']);
});
