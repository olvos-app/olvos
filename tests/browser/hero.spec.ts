// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Overview chart has its own range: three months by default, untouched by the reporting period.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { amounts, choose, openFlow, overviewView, pickRange, showWidgets } from './controls';
import { fitsWidth } from './setup';

// Themes are chosen as a person does, in Settings: a preference set behind the app's back can be overwritten by
// the copy it keeps on the server.
async function chooseTheme(page: Page, name: string | RegExp) {
  await page.goto('/#/settings/appearance');
  await page.getByRole('radiogroup', { name: 'Theme', exact: true }).getByRole('radio', { name }).click();
  await page.goto('/#/overview');
}

const api = '/api/workspace';

const account = (id: string, name: string, kind: string, amount: string) => ({
  id,
  name,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount,
  asOf: '2026-07-01',
  fx: '1',
  fxDate: '2026-07-01',
});

test('the net worth chart shows three months, keeps its range when the period changes, and remembers a choice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const ranges = hero.getByRole('group', { name: 'Chart range', exact: true });
  await expect(ranges.getByRole('button', { name: '3M', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const axis = hero.locator('.hero-chart');
  // The test clock is 20 October: three months back is July.
  await expect(axis).toContainText('Jul');
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(axis).toContainText('Jul');
  await expect(ranges.getByRole('button', { name: '3M', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await ranges.getByRole('button', { name: '1M', exact: true }).click();
  await expect(axis).not.toContainText('Jul');
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'Net worth', exact: true }).getByRole('button', { name: '1M', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('the range and the View menu share one row above the plot, on a wide screen and on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const ranges = hero.getByRole('group', { name: 'Chart range', exact: true });
  const view = hero.locator('.chart-view');
  const plotBody = hero.locator('.plot-body');
  await expect(view).toBeVisible();
  await expect.poll(async () => Math.round((await plotBody.boundingBox())!.height)).toBe(240);
  const range = (await ranges.boundingBox())!;
  const button = (await view.boundingBox())!;
  expect(Math.abs(range.y + range.height / 2 - (button.y + button.height / 2))).toBeLessThan(8);
  expect(range.x + range.width).toBeLessThan(button.x);
  await expect(hero.locator('.plot-values span')).toHaveCount(3);
  await expect(hero.locator('.plot-dates span:visible')).toHaveCount(3);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(view).toBeVisible();
  // The plot resizes a frame or two after the window does: measure once the layout has settled.
  await expect.poll(async () => Math.round((await plotBody.boundingBox())!.height)).toBe(160);
  // The chart's card follows the figure and its parts: brought up from under the tab bar to be read.
  await hero.locator('.hero-card').evaluate(el => el.scrollIntoView({ block: 'center' }));
  const plot = (await plotBody.boundingBox())!;
  const more = hero.getByRole('combobox', { name: 'More choices: Chart range', exact: true });
  const row = (await ranges.boundingBox())!;
  const rest = (await more.boundingBox())!;
  const menu = (await view.boundingBox())!;
  const graph = (await hero.locator('.hero-graph').boundingBox())!;
  // One row above the plot: three ranges, More with the others, the View button at its end, inside the card.
  expect(row.y + row.height).toBeLessThan(plot.y);
  expect(menu.y + menu.height).toBeLessThan(plot.y);
  for (const box of [rest, menu]) expect(Math.abs(row.y + row.height / 2 - (box.y + box.height / 2))).toBeLessThan(4);
  expect(row.x + row.width).toBeLessThanOrEqual(rest.x);
  expect(rest.x + rest.width).toBeLessThanOrEqual(menu.x);
  expect(menu.x + menu.width).toBeLessThanOrEqual(graph.x + graph.width + 1);
  // The shortcuts show whole and the others wait in More, without scrolling the strip.
  expect(await ranges.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  for (const name of ['1M', '3M', '1Y']) {
    await expect(ranges.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  for (const name of ['6M', 'YTD', 'All']) await expect(ranges.getByRole('button', { name, exact: true })).toBeHidden();
  await expect(more).toBeInViewport({ ratio: 1 });
  await expect(hero.locator('.plot-values span')).toHaveCount(3);
  await expect(hero.locator('.plot-dates span:visible')).toHaveCount(2);
  await page.mouse.move(plot.x + plot.width * 0.6, plot.y + plot.height / 2);
  const reading = hero.locator('.plot-tooltip');
  await expect(reading).toBeVisible();
  const line = (await reading.boundingBox())!;
  expect(line.height).toBeLessThan(28);
  expect(line.y + line.height).toBeLessThanOrEqual(plot.y + 1);
  // Both ends of the scale stay while a day between them is read.
  await expect(hero.locator('.plot-date-badge')).toBeVisible();
  await expect(hero.locator('.plot-dates span:visible')).toHaveCount(2);
});

test('at Extra large text the three ranges and More fit beside the View button, and the parts keep to their tiles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Chosen as a person does, in Settings, so the app itself applies and keeps it.
  await page.goto('/#/settings/appearance');
  const root = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  await choose(page, 'Text size', 'Extra large');
  await expect.poll(root).toBe(20);
  await page.goto('/#/overview');
  expect(await root()).toBe(20);
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const ranges = hero.getByRole('group', { name: 'Chart range', exact: true });
  await expect(hero.locator('.chart-view')).toBeVisible();
  expect(
    await ranges
      .locator('button')
      .first()
      .evaluate(e => parseFloat(getComputedStyle(e).fontSize)),
  ).toBe(16.25);
  expect(await ranges.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  const row = (await ranges.boundingBox())!;
  const rest = (await hero.getByRole('combobox', { name: 'More choices: Chart range', exact: true }).boundingBox())!;
  const menu = (await hero.locator('.chart-view').boundingBox())!;
  expect(row.x + row.width).toBeLessThanOrEqual(rest.x);
  expect(rest.x + rest.width).toBeLessThanOrEqual(menu.x);
  for (const box of [rest, menu]) expect(Math.abs(row.y + row.height / 2 - (box.y + box.height / 2))).toBeLessThan(4);
  // Each part holds its own amount: nothing runs into the next one.
  for (const tile of await hero.locator('.hero-move').all()) {
    expect(await tile.evaluate(e => e.scrollWidth <= e.clientWidth)).toBeTruthy();
  }
  // Money in and out go two a row with Kept across under them, each figure at least the small text size.
  const list = await openFlow(page);
  const tiles = await list
    .locator('.flow-tile')
    .evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON() as DOMRect));
  expect(Math.round(tiles[0].y)).toBe(Math.round(tiles[1].y));
  expect(tiles[2].y).toBeGreaterThan(tiles[0].y + tiles[0].height - 1);
  expect(tiles[2].width).toBeGreaterThan(tiles[0].width * 1.5);
  for (const value of await list.locator('.flow-tile-value').all()) {
    expect(await value.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
    expect(await value.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  }
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('the View menu keeps focus when the chart turns into a table and back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const view = hero.locator('.chart-view');
  const pick = async (name: string) => {
    await view.focus();
    await page.keyboard.press('Enter');
    const item = page.getByRole('menuitemradio', { name, exact: true });
    await expect(item).toBeVisible();
    // Typing a style's name moves to it, as in any menu.
    await page.keyboard.type(name);
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item).toHaveCount(0);
  };
  await pick('Table');
  await expect(hero.getByRole('table')).toBeVisible();
  await expect(view).toBeFocused();
  await pick('Area');
  await expect(hero.locator('.plot-body')).toBeVisible();
  await expect(view).toBeFocused();
});

test('Tab moves through the net worth card in the order it is drawn, and hidden amounts hide its scale', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const chart = hero.getByRole('group', { name: 'Net worth over the chosen range', exact: true });
  await expect(hero.locator('.plot-values span')).toHaveCount(3);
  await expect(chart).toHaveAccessibleDescription(/^Scale from .+ to .+\.$/);
  await expect(chart.getByRole('slider')).toHaveAccessibleDescription(/^Scale from .+ to .+\. Focus the chart/);
  const parts = await hero.locator('.hero-move').count();
  expect(parts).toBeGreaterThan(1);
  const expected = [
    // What was kept, then the next step; then the line's three shortcuts, More with the other ranges and
    // the view on a phone; then where the money sits, its link and each part.
    'kept',
    'next',
    'next',
    ...['1M', '3M', '1Y', 'More'].map(name => `range ${name}`),
    'view',
    'slider Net worth over the chosen range: values',
    'accounts',
    ...Array.from({ length: parts }, () => 'part'),
  ];
  await expect(hero.locator('.next-step-actions button')).toHaveCount(2);
  await hero.locator('.kept-line').focus();
  const seen: string[] = [];
  for (let i = 0; i < expected.length; i++) {
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      if (!el.closest('section.hero')) return null;
      if (el.closest('.hero-range')) return `range ${el.textContent?.trim()}`;
      if (el.classList.contains('chart-view')) return 'view';
      if (el.getAttribute('type') === 'range') return `slider ${el.getAttribute('aria-label')}`;
      if (el.classList.contains('kept-line')) return 'kept';
      if (el.closest('.next-step')) return 'next';
      if (el.classList.contains('hero-move')) return 'part';
      if (el.closest('.hero-parts')) return 'accounts';
      return `other ${el.tagName}`;
    });
    if (stop === null) break;
    seen.push(stop);
    // Safari's Tab skips buttons unless asked to reach every control.
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  }
  expect(seen).toEqual(expected);

  await amounts(page, 'Hide');
  await expect(hero.locator('.plot-values span')).toHaveCount(3);
  // One fixed mark per tick: not even a short form's size word is left.
  for (const tick of await hero.locator('.plot-values span').allTextContents()) expect(tick).toBe('•••••');
  await expect(chart).toHaveAccessibleDescription('Scale hidden with the amounts.');
  await expect(chart.getByRole('slider')).toHaveAccessibleDescription(/^Scale hidden with the amounts\. Focus/);
  await expect(hero.locator('.hero-move strong').first()).not.toContainText(/\d/);
  await expect(hero.locator('.kept-line-value')).not.toContainText(/\d/);
  await expect(hero.locator('.kept-line-bar')).toHaveCount(0);
  await expect(hero.locator('.hero-meta .delta')).not.toContainText(/\d/);
  // Each share is masked like the amounts, keeping its line: no percentage gives a size away.
  for (const share of await hero.locator('.hero-move-share').allTextContents()) expect(share).not.toMatch(/\d/);
});

for (const width of [1440, 390]) {
  test(`the net worth chart keeps its room while it loads at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/insights**', async route => {
      await new Promise(resolve => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.goto('/#/overview');
    const chart = page.locator('.hero-chart');
    await expect(chart).toHaveClass(/hero-chart-loading/);
    const waiting = (await chart.boundingBox())!.height;
    await expect(chart.locator('.time-chart')).toBeVisible();
    const drawn = (await chart.boundingBox())!.height;
    expect(Math.abs(drawn - waiting), `waiting ${waiting}, drawn ${drawn}`).toBeLessThanOrEqual(2);
  });
}

test('with the assistant docked beside it, where it sits goes under the line and every amount stays in its row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  const parts = page.locator('.hero-parts');
  const chart = page.locator('.hero-card');
  const beside = async () => {
    const [a, b] = await Promise.all([chart.boundingBox(), parts.boundingBox()]);
    return Math.abs(a!.y - b!.y) <= 1 && b!.x > a!.x + a!.width;
  };
  await expect.poll(beside).toBe(true);
  await page.keyboard.press('Shift+A');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
  await expect.poll(beside).toBe(false);
  // Each amount ends inside its row, and what was kept inside the panel.
  for (const row of await page.locator('.hero-move').all()) {
    const amount = (await row.locator('strong').boundingBox())!;
    const box = (await row.boundingBox())!;
    expect(amount.x + amount.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  }
  const kept = (await page.locator('.kept-line-value').boundingBox())!;
  const panel = (await page.locator('.hero-summary').boundingBox())!;
  expect(kept.x + kept.width).toBeLessThanOrEqual(panel.x + panel.width);
});

test('a failed read for another period or range never shows the last one as its answer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await showWidgets(page, ['change']);
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const change = page.locator('[data-widget="change"]');
  await expect(hero.locator('.hero-chart svg').first()).toBeVisible();
  await expect(change).toContainText('Money added');
  // From here on every history read fails.
  await page.route('**/api/insights**', route => route.fulfill({ status: 500, body: '{"error":"Failed"}' }));
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(change.locator('.read-failed')).toBeVisible();
  await expect(change).not.toContainText('Money added');
  await choose(hero, 'Chart range', '6M');
  await expect(hero.locator('.read-failed')).toContainText('Couldn’t load your net worth over this range');
  await expect(hero.locator('.hero-chart svg')).toHaveCount(0);
  // The failure is said as a failure, not as history that begins later.
  await expect(hero).not.toContainText('no value recorded');
});

test('a value line is coloured by its gain or loss over the range, and a fall is filled more softly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const fill = async () => {
    await expect(hero.locator('.hero-chart svg').first()).toBeVisible();
    const stop = hero.locator('.hero-chart linearGradient stop').first();
    return stop.evaluate(el => [el.getAttribute('stop-color'), el.getAttribute('stop-opacity')]);
  };
  // The sample rises: a gain, filled in full (docs/design-guidelines.md#chart-colours).
  await page.goto('/#/overview');
  expect(await fill()).toEqual(['var(--positive)', '0.32']);
  // The same days with every account's values in reverse order: a fall, in the loss colour and filled more softly.
  await page.route('**/api/insights**', async route => {
    const answer = await (await route.fetch()).json();
    for (const history of [...Object.values(answer.accounts ?? {}), ...Object.values(answer.cash ?? {})] as {
      series?: { total: string }[];
    }[]) {
      const totals = (history.series ?? []).map(day => day.total).reverse();
      history.series?.forEach((day, i) => (day.total = totals[i]!));
    }
    await route.fulfill({ json: answer });
  });
  await page.reload();
  expect(await fill()).toEqual(['var(--negative)', '0.16']);
});

test('estimated days say which account they come from and how its values were made', async ({ page }) => {
  // The broker's first ten days come back rebuilt: cash added up from movements, rolled back from today's holdings.
  await page.route('**/api/insights**', async route => {
    const answer = await (await route.fetch()).json();
    const broker = answer.accounts?.ibkr;
    if (broker?.series?.length > 12) {
      broker.series.slice(0, 10).forEach((day: { estimated?: boolean }) => (day.estimated = true));
      broker.estimate = { cash: 'running-sum', anchored: { date: '2026-10-20', coveredFrom: null }, days: 10 };
    }
    await route.fulfill({ json: answer });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const why = hero.getByRole('button', { name: 'Includes estimated balances' });
  await why.click();
  const list = page.getByRole('dialog', { name: 'Estimated days' });
  await expect(list).toContainText('Long-term portfolio');
  await expect(list).toContainText('10 days');
  await expect(list).toContainText('Rebuilt from its trades and saved prices.');
  await expect(list).toContainText('Cash added up from its movements.');
  await expect(list).toContainText('Rolled back from its holdings on Oct 20.');
  expect(await fitsWidth(page)).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(why).toBeFocused();
});

test('when every day drawn is an estimate, the hero says so once, not as a part of the line', async ({ page }) => {
  await page.route('**/api/insights**', async route => {
    const answer = await (await route.fetch()).json();
    for (const day of answer.accounts?.ibkr?.series ?? []) day.estimated = true;
    await route.fulfill({ json: answer });
  });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  await expect(hero.getByRole('button', { name: 'Every day shown is an estimate' })).toBeVisible();
  await expect(hero.getByRole('button', { name: 'Includes estimated balances' })).toHaveCount(0);
});

test('the read day and value are marked on the axes, short and hidden with the amounts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const plot = hero.locator('.plot-body');
  const badges = hero.locator('.plot-axis-badge');
  await expect(plot).toBeVisible();
  await expect(badges).toHaveCount(0);
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  const reading = hero.locator('.plot-tooltip');
  await expect(reading).toBeVisible();
  const date = hero.locator('.plot-date-badge');
  const value = hero.locator('.plot-values > .plot-axis-badge');
  // The day under the plot is the day read above it; the value is the scale's short form, inside the card.
  await expect(date).toHaveText((await reading.locator('strong').textContent())!);
  await expect(value).toHaveText(/^€\d+(\.\d)?K$/);
  const card = (await hero.locator('.hero-card').boundingBox())!;
  for (const badge of [date, value]) {
    const b = (await badge.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(card.x);
    expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width);
  }
  // No date tick peeks out from under the read day's badge.
  const d = (await date.boundingBox())!;
  for (const tick of await hero.locator('.plot-dates span:visible').all()) {
    const t = (await tick.boundingBox())!;
    expect(t.x + t.width <= d.x || t.x >= d.x + d.width).toBeTruthy();
  }
  await page.mouse.move(box.x + box.width / 2, box.y - 60);
  await expect(badges).toHaveCount(0);
  await amounts(page, 'Hide');
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(value).toHaveText('•••••');
});

test('on a phone a finger drawn sideways across the chart reads it as it goes, and the reading stays where it lifts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const body = page.locator('.hero .plot-body');
  await expect(body).toBeVisible();
  await body.scrollIntoViewIfNeeded();
  const box = (await body.boundingBox())!;
  const y = box.y + box.height / 2;
  const touch = (type: string, x: number) =>
    body.dispatchEvent(type, {
      pointerType: 'touch',
      pointerId: 7,
      isPrimary: true,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  const day = page.locator('.hero .plot-tooltip > strong');
  await touch('pointerdown', box.x + box.width * 0.2);
  // A small wobble reads nothing yet: it could be the start of a scroll.
  await touch('pointermove', box.x + box.width * 0.2 + 3);
  await expect(day).toHaveCount(0);
  await touch('pointermove', box.x + box.width * 0.3);
  await expect(day).toBeVisible();
  const first = await day.textContent();
  await touch('pointermove', box.x + box.width * 0.8);
  await expect(day).not.toHaveText(first!);
  const last = await day.textContent();
  await touch('pointerup', box.x + box.width * 0.8);
  // Lifted, the reading stays on the last day touched.
  await expect(day).toHaveText(last!);
  // Up and down stays the page's: the chart leaves vertical swipes to scrolling.
  expect(await body.evaluate(el => getComputedStyle(el).touchAction)).toBe('pan-y');
});

test('the Overview leads with its figure and the parts it is made of, then the line in a card of its own', async ({
  page,
}) => {
  const accounts = [
    account('savings', 'Sample Savings', 'Cash', '5000.00'),
    account('flat', 'Sample Flat', 'Property', '200000.00'),
  ];
  expect(
    (await page.request.post(api, { data: { version: 1, demo: false, accounts, transactions: [] } })).ok(),
  ).toBeTruthy();
  for (const [accountId, amount] of [
    ['savings', '8000'],
    ['flat', '190000'],
  ]) {
    expect(
      (
        await page.request.post('/api/valuations/save', {
          data: { accountId, date: '2026-10-01', amount, was: null },
        })
      ).ok(),
    ).toBeTruthy();
  }

  await page.goto('/#/overview');
  await chooseTheme(page, 'Field');
  await pickRange(page.locator('.hero-range'), 'All');
  const moves = page.getByRole('list', { name: 'What moved it' });
  await expect(moves.getByRole('button')).toHaveCount(2);
  await expect(moves.locator('.hero-move-change')).toHaveClass([/down/, /up/]);
  await expect(moves.locator('.hero-move-share')).toHaveCount(2);
  const next = page.getByRole('region', { name: 'Next step' });
  const [panel, step, card, chart, parts] = await Promise.all([
    page.locator('.hero-summary').boundingBox(),
    next.boundingBox(),
    page.locator('.hero-card').boundingBox(),
    page.locator('.hero-graph').boundingBox(),
    page.locator('.hero-parts').boundingBox(),
  ]);
  // The figure's panel and the next step share the top row; the line has its own card under both, with where
  // the money sits beside it (each under the one before on a narrow screen).
  if ((page.viewportSize()?.width ?? 0) > 1000) {
    expect(Math.abs(step!.y - panel!.y)).toBeLessThanOrEqual(1);
    expect(step!.x).toBeGreaterThan(panel!.x + panel!.width);
    expect(Math.abs(parts!.y - card!.y)).toBeLessThanOrEqual(1);
    expect(parts!.x).toBeGreaterThan(card!.x + card!.width);
  } else {
    expect(step!.y).toBeGreaterThanOrEqual(panel!.y + panel!.height);
    expect(parts!.y).toBeGreaterThanOrEqual(card!.y + card!.height);
  }
  expect(card!.y).toBeGreaterThanOrEqual(panel!.y + panel!.height);
  expect(chart!.x).toBeGreaterThan(card!.x);
  expect(chart!.y + chart!.height).toBeLessThanOrEqual(card!.y + card!.height);
  // The next step is a card of its own: its edge and its corners. With no payments yet the panel says what to do.
  const tile = await next.evaluate(e => {
    const style = getComputedStyle(e);
    return { edge: style.borderTopWidth, round: parseFloat(style.borderTopLeftRadius) };
  });
  expect(tile.edge).toBe('1px');
  expect(tile.round).toBeGreaterThan(0);
  await expect(page.locator('.kept-line')).toContainText('Connect a bank');

  // Everything, so the key numbers are on the page beside the other cards.
  await overviewView(page, 'Everything');
  const cards = page.locator('.dashboard .card.widget');
  const look = await cards.evaluateAll(els =>
    els.map(e => {
      const style = getComputedStyle(e);
      return {
        surface: style.backgroundColor,
        edge: style.borderTopColor,
        round: parseFloat(style.borderTopLeftRadius),
      };
    }),
  );
  expect(look.length).toBeGreaterThan(3);
  // Every card is boxed, the key numbers too: one card with quiet figures inside, not tiles of their own.
  const boxed = look.filter(card => card.surface !== 'rgba(0, 0, 0, 0)');
  expect(boxed.length).toBe(look.length);
  for (const card of boxed) expect(card.round).toBeGreaterThan(0);
  const keys = page.locator('.key-numbers .stat');
  // Drawings stay only where they compare (spending month by month, the runway against the months kept): a ring
  // would only repeat a percentage.
  await expect(keys).toHaveCount(4);
  await expect(keys.locator('.mini-ring')).toHaveCount(0);
  expect(await keys.first().evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)');

  await chooseTheme(page, 'Grove');
  await expect(moves.locator('.hero-move-share')).toHaveCount(2);
  expect(
    await page
      .locator('.dashboard .card.widget')
      .last()
      .evaluate(e => getComputedStyle(e).backgroundColor),
  ).not.toBe('rgba(0, 0, 0, 0)');
});

test('the figure and its date line open one sheet, with a date shared by every account said once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page
    .getByRole('button', { name: /^Values dated/ })
    .first()
    .click();
  const sheet = page.getByRole('dialog', { name: 'What makes up your net worth' });
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Where the figures come from' })).toHaveCount(0);
  const sentence = sheet.locator('.explain-sentence');
  await expect(sentence).toContainText(/All values from/);
  const date = (await sentence.textContent())!.match(/All values from ([^.]+)\./)![1];
  // Said once, in the sentence: no row repeats it, and no row says "Manual valuation".
  await expect(sheet.locator('.explain-row small', { hasText: date })).toHaveCount(0);
  await expect(sheet).not.toContainText('Manual valuation');
  await expect(
    sheet.locator('.explain-row small', { hasText: /^Typed by hand|^From its source/ }).first(),
  ).toBeVisible();
  await sheet.locator('.dialog-close').click();
  await page.getByRole('button', { name: /what makes up your net worth$/i }).click();
  await expect(sheet).toBeVisible();
});

test('at every width the range stays clear of the chart’s title', async ({ page }) => {
  await page.goto('/#/overview');
  const title = page.getByRole('heading', { name: 'Net worth over time' });
  await expect(title).toBeVisible();
  // 1200 px gives the card exactly 600 px, where two rules once disagreed about whether they share a line.
  for (const width of [1190, 1198, 1200, 1202, 1210, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const apart = () =>
      title.evaluate(heading => {
        const words = document.createRange();
        words.selectNodeContents(heading);
        const a = words.getBoundingClientRect();
        const b = heading.parentElement!.querySelector('.hero-range')!.getBoundingClientRect();
        return a.right <= b.left || a.bottom <= b.top;
      });
    await expect.poll(apart, { message: `${width}px` }).toBe(true);
  }
});
