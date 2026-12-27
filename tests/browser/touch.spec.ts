// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On a touch screen: fields never trigger the browser's zoom, small controls take a finger-sized tap, and keyboard-only
// hints stay out of the way.
import { expect, test } from './clock';
import { moreTab, openInputs } from './controls';
import { fitsWidth, loadWorkspace, setUpAssistant } from './setup';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } });

test('fields are large enough not to zoom, and small controls take a finger-sized tap', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const field = page.locator('.plan-input input').first();
  await expect(field).toBeVisible();
  expect(await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);

  await page.goto('/#/overview');
  // A hash change alone keeps the scroll from the page before (a tab press scrolls up): start at the top.
  await page.evaluate(() => scrollTo(0, 0));
  const tip = page.locator('.info-tip').first();
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  // A tap just beside the 18px icon still reaches it.
  const hit = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.info-tip')),
    [box.x + box.width + 8, box.y + box.height / 2],
  );
  expect(hit).toBe(true);
  await page.touchscreen.tap(box.x + box.width + 8, box.y + box.height / 2);
  await expect(page.locator('.info-pop')).toBeVisible();

  await page
    .getByRole('button', { name: /search/i })
    .first()
    .tap();
  await expect(page.locator('.palette-input input')).toBeVisible();
  await expect(page.locator('.palette-input kbd')).toBeHidden();
});

test('retirement’s inputs fold right under its answers, above the chart, and stay put while the cards load', async ({
  page,
}) => {
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  // The plan gives the saving and the usual month the spending: with neither read, most cards wait.
  for (const path of ['cashflow/months', 'plan']) {
    await page.route(`**/api/${path}`, async route => {
      await held;
      return route.fallback();
    });
  }
  await page.goto('/#/planning/retirement');
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const chart = page.getByRole('heading', { name: 'Your savings by age' });
  const inOrder = async () => {
    const answers = await box('.stats.answer');
    const inputs = await box('details.plan-inputs');
    const gap = inputs.y - (answers.y + answers.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(40);
    expect((await chart.boundingBox())!.y).toBeGreaterThan(inputs.y + inputs.height);
    return inputs.y;
  };
  await expect(page.locator('.stat-answer')).toContainText('Reading your average month…');
  await expect(chart).toBeVisible();
  const before = await inOrder();
  release();
  await expect(page.getByRole('heading', { name: 'If returns differ' })).toBeVisible();
  await expect(page.locator('.stat-answer')).not.toContainText('Reading');
  expect(Math.abs((await inOrder()) - before)).toBeLessThanOrEqual(2);
});

test('on a phone the sample-data note is one row and a holding’s name sits under its symbol', async ({ page }) => {
  await page.goto('/#/investments');
  const banner = page.locator('.demo-banner');
  await expect(banner).toBeVisible();
  expect((await banner.boundingBox())!.height).toBeLessThan(80);

  const row = page.locator('.holdings-table tbody tr').first();
  await expect(row).toBeVisible();
  const symbol = (await row.locator('.holding-name').boundingBox())!;
  const name = (await row.locator('.holding-line-name').boundingBox())!;
  expect(name.y - (symbol.y + symbol.height)).toBeLessThan(8);
});

test.describe('a phone held sideways', () => {
  test.use({ viewport: { width: 667, height: 375 } });
  test('the tab bar is one compact line, leaving the page most of the screen', async ({ page }) => {
    await page.goto('/#/overview');
    const bar = page.locator('.mobile-nav');
    await expect(bar).toBeVisible();
    // One line of 48px taps (a full tap on either phone), its 2px padding and hairline: the page keeps the rest.
    expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(53);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeInViewport();
  });
});

test('on the narrowest phones the tab bar’s labels stay apart and nothing scrolls sideways', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'firefox', 'Playwright’s Firefox cannot resize a stand-in for a phone');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/#/overview');
  const labels = page.locator('.mobile-nav button');
  await expect(labels).toHaveCount(4);
  // Measured on the words themselves, not their buttons.
  const boxes = await labels.evaluateAll(els =>
    els.map(el => {
      const text = [...el.childNodes].filter(node => node.nodeType === 3 || (node as Element).tagName !== 'svg').pop()!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const r = range.getBoundingClientRect();
      return [r.left, r.right];
    }),
  );
  for (let i = 1; i < boxes.length; i++) expect(boxes[i][0] - boxes[i - 1][1]).toBeGreaterThanOrEqual(12);
  expect(await fitsWidth(page)).toBe(true);
});

test('a search takes symbols as typed, and controls answer a tap without zooming or selecting', async ({ page }) => {
  await page.goto('/#/investments');
  const search = page.getByPlaceholder(/Search name, ticker/);
  await expect(search).toBeVisible();
  await expect(search).toHaveAttribute('autocapitalize', 'none');
  await expect(search).toHaveAttribute('autocorrect', 'off');
  await expect(search).toHaveAttribute('enterkeyhint', 'search');

  const tab = page.locator('.mobile-nav button').first();
  const style = await tab.evaluate(el => {
    const cs = getComputedStyle(el);
    return { touch: cs.touchAction, select: cs.userSelect };
  });
  expect(style).toEqual({ touch: 'manipulation', select: 'none' });
});

test('a tapped row doesn’t stay highlighted: hover styles need a pointer that can hover', async ({ page }) => {
  await page.goto('/#/assets');
  const row = page.locator('.account-main').first();
  await expect(row).toBeVisible();
  const background = () => row.evaluate(el => getComputedStyle(el).backgroundColor);
  const before = await background();
  await row.hover();
  expect(await background()).toBe(before);
});

test('text buttons and the assistant’s small controls take a finger-sized tap', async ({ page }) => {
  await page.goto('/#/cash-flow/reports');
  const save = page.locator('.card .text-button').first();
  await expect(save).toBeVisible();
  const box = (await save.boundingBox())!;
  // A tap just above the button's text still reaches it.
  const hit = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.text-button')),
    [box.x + box.width / 2, box.y - 4],
  );
  expect(hit).toBe(true);

  await setUpAssistant(page);
  // Set up behind the page's back: a reload reads it, as opening the app after setup would.
  await page.reload();
  await page.goto('/#/assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel).toBeVisible();
  const model = panel.locator('.assistant-model select');
  await expect(model).toBeVisible();
  expect((await model.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  const drop = (await panel.locator('.assistant-context .icon-btn').boundingBox())!;
  const reached = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.assistant-context .icon-btn')),
    [drop.x + drop.width + 5, drop.y + drop.height / 2],
  );
  expect(reached).toBe(true);
});

test('closing the assistant or a dialog gives the focus back to the button that opened it', async ({ page }) => {
  await setUpAssistant(page);
  await page.goto('/#/overview');
  // A phone opens it from More: closing it gives the focus back to the More tab.
  const more = moreTab(page);
  await more.tap();
  await page
    .getByRole('dialog', { name: 'More', exact: true })
    .getByRole('button', { name: 'Assistant', exact: true })
    .tap();
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel).toBeVisible();
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(more).toBeFocused();

  await page.goto('/#/markets');
  const card = page.getByRole('button', { name: 'Ask the assistant about Markets today' });
  await card.tap();
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(card).toBeFocused();

  // The same for any dialog: Safari doesn't focus a button when it is pressed, so the press itself is remembered.
  await page.goto('/#/assets');
  const add = page.getByRole('button', { name: 'Add account or asset', exact: true });
  await add.tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('on a touch screen every small control takes a press at least 44 px tall', async ({ page }) => {
  test.skip(
    !(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)),
    'the larger press areas are for touch screens',
  );
  await loadWorkspace(page);
  for (const path of ['overview', 'cash-flow', 'investments', 'planning']) {
    await page.goto(`/#/${path}`);
    await expect(page.locator('main h1').first()).toBeVisible();
    const short = await page.evaluate(() => {
      const out: string[] = [];
      const controls = document.querySelectorAll<HTMLElement>(
        '.text-button, button.chip, .chart-view, .select-trigger, .table-tools-toggle, .period-step, .date-range-trigger, details > summary, .figure-explain',
      );
      for (const e of controls) {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        let h = r.height;
        for (const which of ['::before', '::after']) {
          const p = getComputedStyle(e, which);
          if (p.content !== 'none' && p.position === 'absolute') h = Math.max(h, parseFloat(p.height) || 0);
        }
        if (h < 43.5) out.push(`${e.className} ${(e.textContent ?? '').trim().slice(0, 30)} ${Math.round(h)}`);
      }
      return out;
    });
    expect(short, path).toEqual([]);
  }
});
