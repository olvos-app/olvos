// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The price chart: styles, indicators and drawings.
import type { Locator, Page } from '@playwright/test';

import { drawingId } from '../../shared/markets/chartdrawings.mjs';
import { expect, test } from './clock';
import { chartTools, choose } from './controls';
import { fitsWidth } from './setup';

/** The chart type: buttons on a wide screen, one chooser on a phone. */
const chartType = (kit: Locator) =>
  kit
    .getByRole('group', { name: 'Chart type', exact: true })
    .filter({ visible: true })
    .or(kit.getByRole('combobox', { name: 'Chart type', exact: true }));

/** The listing's price chart, once it has drawn: its card and its plot. */
async function openChart(tab: Page, symbol: string) {
  await tab.goto(`/#/markets/${symbol}`);
  const card = tab.locator('.card').filter({ has: tab.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  return { card, plot };
}

/** Shows the drawing tools, unless this person's chart already does. */
async function drawingTools(card: Locator) {
  const tools = card.getByRole('toolbar', { name: 'Drawing tools' });
  if (!(await tools.isVisible())) await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await expect(tools).toBeVisible();
  return tools;
}

/** One press on the plot, at a share of its width and a distance from its top. */
async function pressPlot(plot: Locator, across: number, down: number) {
  const { mouse } = plot.page();
  const box = (await plot.boundingBox())!;
  await mouse.move(box.x + box.width * across, box.y + down, { steps: 4 });
  await mouse.click(box.x + box.width * across, box.y + down);
}

// The chart library takes a mouse press in a page's first half second for the echo of a touch, in browsers that don't
// say which it is (Firefox, Safari), and drops it. No person is that quick.
const pressable = (tab: Page) => tab.waitForFunction(() => performance.now() > 600);

/** Draws one trend line between two shares of the plot's width. */
async function drawLine(card: Locator, from: number, to: number) {
  const tab = card.page();
  await tab.bringToFront(); // Firefox may drop the presses of a tab behind another
  await pressable(tab);
  const plot = card.locator('.pro-plot');
  await card
    .getByRole('toolbar', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Trend line', exact: true })
    .click();
  await pressPlot(plot, from, 80);
  await pressPlot(plot, to, 50);
}

test('the price chart’s tools: indicators switch on, a line can be drawn and is kept, and the tools fold away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  // This listing has no volume, so none is offered.
  await choose(card, 'Chart type', 'Candles');
  await expect(plot).toHaveAttribute('data-look', 'candles');
  await expect(plot).toHaveAttribute('data-studies', '');
  for (const word of ['Open', 'High', 'Low', 'Close']) {
    await expect(card.locator('.price-chart-read')).toContainText(word);
  }
  await expect(plot).toHaveAttribute('data-bars', '30');
  const every = card.getByRole('group', { name: 'Each bar is', exact: true });
  await every.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(plot).toHaveAttribute('data-ready', 'true');
  expect(Number(await plot.getAttribute('data-bars'))).toBeLessThan(10);
  await every.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(plot).toHaveAttribute('data-bars', '30');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'Gold', exact: true }).click();
  await expect(plot).toHaveAttribute('data-compare', 'Gold');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(card.locator('.price-chart-read')).toContainText(/Gold\s*[+−]\d+[.,]\d\d%/);
  await expect.poll(async () => Number(await plot.getAttribute('data-compared'))).toBeGreaterThan(20);
  await card.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'Nothing', exact: true }).click();
  await expect(plot).toHaveAttribute('data-compare', '');
  await card.getByRole('button', { name: /Indicators/ }).click();
  await expect(page.getByRole('dialog', { name: 'Indicators', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Bollinger bands/ }).click();
  await page.getByRole('button', { name: /Relative strength/ }).click();
  await expect(page.getByRole('button', { name: /Relative strength/ })).toHaveAttribute('aria-pressed', 'true');
  const rsi = page.getByRole('textbox', { name: 'Periods for RSI', exact: true });
  await expect(rsi).toHaveValue('6, 12, 24');
  await rsi.fill('14, 28');
  await expect(rsi).toHaveAttribute('aria-invalid', 'true');
  await rsi.fill('7, 14, 28');
  await expect(rsi).toHaveAttribute('aria-invalid', 'false');
  await expect(plot).toHaveAttribute('data-periods', 'RSI:7/14/28');
  await page.keyboard.press('Escape');
  await expect(plot).toHaveAttribute('data-studies', 'BOLL RSI');
  const tools = card.getByRole('toolbar', { name: 'Drawing tools' });
  await expect(tools.getByRole('button', { name: 'Remove all drawings' })).toBeDisabled();
  await drawLine(card, 0.3, 0.6);
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await expect(tools.getByRole('button', { name: 'Pointer', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '1');
  // Kept on the server for this person, so it follows them; the browser keeps no listing's name.
  const drawings = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol: 'EXON.DE' } })).json()).drawings;
  const line = await drawings();
  expect(line).toHaveLength(1);
  const keptHere = () =>
    page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('olvos-drawings:')));
  expect(await keptHere()).toEqual([]);
  await tools.getByRole('button', { name: 'Remove all drawings' }).click();
  await expect(plot).toHaveAttribute('data-drawn', '0');
  await expect.poll(drawings).toEqual([]);
  // A line an earlier version kept in this browser is removed, never sent: on a shared browser it could be anyone's.
  await page.evaluate(
    value => localStorage.setItem('olvos-drawings:Example Overnight Rate ETF', value),
    JSON.stringify(line),
  );
  await page.reload();
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '0');
  expect(await keptHere()).toEqual([]);
  expect(await drawings()).toEqual([]);
  await expect(plot).toHaveAttribute('data-studies', 'BOLL RSI');
  const read = card.locator('.price-chart-read');
  const latest = await read.textContent();
  await plot.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(read).not.toHaveText(latest!);
  await expect(read).toHaveAttribute('aria-live', 'polite');
  await page.keyboard.press('End');
  await expect(read).toHaveText(latest!);
  await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await expect(card.getByRole('toolbar', { name: 'Drawing tools' })).toHaveCount(0);
  await expect(plot.locator('canvas').first()).toBeVisible();
});

test('the trader’s chart fits a phone: its tools in one menu, the drawing rail along the top, no sideways scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  // One labelled button holds every tool; the row's own buttons are not shown beside it.
  await expect(card.getByRole('button', { name: 'Log scale' })).toHaveCount(0);
  await chartTools(card);
  const kit = page.getByRole('dialog', { name: 'Chart tools' });
  for (const name of ['Log scale', 'Drawing tools', 'Show the whole range', 'Full screen']) {
    await expect(kit.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await expect(chartType(kit)).toBeVisible();
  await expect(kit.getByRole('group', { name: 'On the price', exact: true })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
  // Drawing closes the menu, so the rail it opens is in reach.
  await kit.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await expect(kit).toHaveCount(0);
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-ready', 'true');
  expect(await fitsWidth(page)).toBeTruthy();
  const rail = (await card.getByRole('toolbar', { name: 'Drawing tools' }).boundingBox())!;
  const plot = (await card.locator('.pro-plot').boundingBox())!;
  expect(rail.y + rail.height).toBeLessThanOrEqual(plot.y + 1);
});

test.describe('on a touch phone', () => {
  test.use({ hasTouch: true });

  test('the chart tools’ last control, scrolled to, takes a tap over the page’s bars', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/markets/EXON.DE');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
    const plot = card.locator('.pro-plot');
    await expect(plot).toHaveAttribute('data-ready', 'true');
    // Its button mid-screen leaves the menu the least room on either side.
    const trigger = card.getByRole('button', { name: /^Chart tools/ });
    await trigger.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await trigger.tap();
    const kit = page.getByRole('dialog', { name: 'Chart tools' });
    const box = (await kit.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    // The last indicator, scrolled to inside the menu, is what a finger meets there, and the tap switches it on.
    const last = kit.locator('.pro-study > button').last();
    const study = (await last.locator('strong').textContent())!;
    await last.scrollIntoViewIfNeeded();
    const at = (await last.boundingBox())!;
    expect(
      await last.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), {
        x: at.x + at.width / 2,
        y: at.y + at.height / 2,
      }),
    ).toBeTruthy();
    await last.tap();
    await expect(last).toHaveAttribute('aria-pressed', 'true');
    await expect(plot).toHaveAttribute('data-studies', new RegExp(`(^| )${study}( |$)`));
  });
});

test('the chart tools by keyboard: Enter opens them, Tab and Enter choose, Escape goes back to their button', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  const trigger = card.getByRole('button', { name: /^Chart tools/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const kit = page.getByRole('dialog', { name: 'Chart tools' });
  await expect(kit).toBeVisible();
  const log = kit.getByRole('button', { name: 'Log scale', exact: true });
  for (let i = 0; i < 20 && !(await log.evaluate(el => el === document.activeElement)); i++) {
    // Safari's Tab skips buttons unless asked to reach every control.
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  }
  await expect(log).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(log).toHaveAttribute('aria-pressed', 'true');
  await expect(plot).toHaveAttribute('data-axis', 'log');
  await page.keyboard.press('Escape');
  await expect(kit).toHaveCount(0);
  await expect(trigger).toBeFocused();
  // Widened past a phone while open: the menu goes with its button, and focus to the row's Indicators.
  await page.keyboard.press('Enter');
  await expect(kit).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(kit).toHaveCount(0);
  const indicators = card.getByRole('button', { name: /^Indicators/ });
  await expect(indicators).toBeFocused();
  // And back: the row's Indicators menu goes with its button, and focus to Chart tools.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Indicators', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('dialog', { name: 'Indicators', exact: true })).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('a line can be drawn by keyboard: Enter sets each point, the arrows move it, Escape cancels', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const symbol = 'EXON.DE';
  const drawings = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol } })).json()).drawings as {
      points: { timestamp: number; value: number }[];
    }[];
  const put = (list: unknown[]) =>
    page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: list } });
  await put([]);
  await page.goto(`/#/markets/${symbol}`);
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  const tools = card.getByRole('toolbar', { name: 'Drawing tools' });
  const trend = tools.getByRole('button', { name: 'Trend line', exact: true });
  await trend.focus();
  await page.keyboard.press('Enter');
  await expect(trend).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 20 && !(await plot.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  }
  await expect(plot).toBeFocused();
  const said = card.getByRole('status');
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowUp']) {
    await page.keyboard.press(key);
  }
  await expect(plot).toHaveAttribute('data-aimed', '1');
  await expect(said).toHaveText(/^Point 1 of 2: /);
  await page.keyboard.press('Enter');
  await expect(plot).toHaveAttribute('data-aimed', '2');
  await expect(said).toHaveText(/^Point 2 of 2: /);
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown']) {
    await page.keyboard.press(key);
  }
  await page.keyboard.press('Enter');
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await expect(said).toHaveText('Drawing added');
  await expect(plot).not.toHaveAttribute('data-aimed', /./);
  await expect(tools.getByRole('button', { name: 'Pointer', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // Kept on the server like a line drawn by pointer: two points, three bars apart, the second lower.
  await expect.poll(async () => (await drawings()).length).toBe(1);
  const [line] = await drawings();
  expect(line!.points).toHaveLength(2);
  const [from, to] = line!.points as [{ timestamp: number; value: number }, { timestamp: number; value: number }];
  expect(to.timestamp).toBeGreaterThan(from.timestamp);
  expect(to.value).toBeLessThan(from.value);
  // Escape before the last point: nothing is drawn, and the pointer is back.
  await trend.focus();
  await page.keyboard.press('Enter');
  await plot.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(said).toHaveText('Drawing cancelled');
  await expect(tools.getByRole('button', { name: 'Pointer', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await page.waitForTimeout(800);
  expect(await drawings()).toHaveLength(1);
});

test('a history of closes alone offers only what closes can draw, in the phone’s chart tools', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/markets/chart', async route => {
    const real = await (await route.fetch()).json();
    const points = real.points.map(({ date, close }: { date: string; close: number }) => ({ date, close }));
    await route.fulfill({ json: { ...real, points } });
  });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-look', 'area');
  await chartTools(card);
  const kit = page.getByRole('dialog', { name: 'Chart tools' });
  await expect(kit.getByRole('group', { name: 'On the price', exact: true })).toBeVisible();
  // No candles without each bar's range, and no indicator that needs it or volume.
  await expect(chartType(kit)).toHaveCount(0);
  await expect(kit.locator('.pro-study strong', { hasText: /^MA$/ })).toHaveCount(1);
  for (const study of ['SAR', 'KDJ', 'VOL']) {
    await expect(kit.locator('.pro-study strong', { hasText: new RegExp(`^${study}$`) })).toHaveCount(0);
  }
});

test('full screen from the phone’s chart tools moves focus in and back, and a refusal is said', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  // The plot's name says how it is drawn.
  await expect(plot).toHaveAttribute('aria-label', /prices as a line from/);
  const kit = page.getByRole('dialog', { name: 'Chart tools' });
  const trigger = card.getByRole('button', { name: /^Chart tools/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await kit.getByRole('button', { name: 'Full screen', exact: true }).focus();
  await page.keyboard.press('Enter');
  const leave = page.getByRole('button', { name: 'Leave full screen', exact: true });
  await expect(leave).toBeFocused();
  await expect(kit).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(leave).toHaveCount(0);
  await expect(trigger).toBeFocused();
  // A browser that refuses: the menu stays open and says so.
  await page.evaluate(() => {
    HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error('Refused'));
  });
  await page.keyboard.press('Enter');
  await kit.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(kit.getByRole('status')).toHaveText('Full screen isn’t available here.');
  await expect(kit).toBeVisible();
});

test('drawings are the server’s: another device’s line stays, and a page forgets its own on signing out', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const symbol = 'EXON.MI';
  const drawings = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol } })).json()).drawings;
  const put = (list: unknown[]) =>
    page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: list } });
  const line = (value: number) => ({
    name: 'horizontalStraightLine',
    points: [{ timestamp: Date.UTC(2026, 0, 5), value }],
  });
  await put([]);
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  const open = async () => {
    await page.goto(`/#/markets/${symbol}`);
    await expect(plot).toHaveAttribute('data-ready', 'true');
  };
  await open();
  await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await expect(plot).toHaveAttribute('data-drawn', '0');
  // Another device draws while this page has the listing open, then this page comes back to it and draws too.
  await put([line(101)]);
  await page.goto('/#/markets');
  await open();
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await drawLine(card, 0.3, 0.6);
  await expect(plot).toHaveAttribute('data-drawn', '2');
  await expect.poll(async () => (await drawings()).length).toBe(2);
  // A line that couldn't be saved yet is forgotten on signing out: the next person never sees or saves it.
  await page.route('**/api/markets/drawings/save', route => route.abort());
  await drawLine(card, 0.3, 0.6);
  await expect(plot).toHaveAttribute('data-drawn', '3');
  await page.waitForTimeout(800);
  await page.evaluate(() => window.dispatchEvent(new Event('olvos:drafts-cleared')));
  await page.unroute('**/api/markets/drawings/save');
  await page.goto('/#/markets');
  await open();
  await expect(plot).toHaveAttribute('data-drawn', '2');
  await page.waitForTimeout(800);
  expect(await drawings()).toHaveLength(2);
  // A listing keeps up to sixty: one more is taken off again, and a note says why.
  await put(Array.from({ length: 60 }, (_, i) => line(100 + i)));
  await page.goto('/#/markets');
  await open();
  await expect(plot).toHaveAttribute('data-drawn', '60');
  await drawLine(card, 0.3, 0.6);
  await expect(card.getByRole('status').filter({ hasText: 'as many drawings as it can keep' })).toBeVisible();
  await expect(plot).toHaveAttribute('data-drawn', '60');
  expect(await drawings()).toHaveLength(60);
});

// Two reads of one listing's drawings answered out of order (another device changed them between): the older answer
// arriving last never replaces the newer one this page keeps, so a rebuilt chart starts from the newer drawings.
test('an older read of the drawings landing last never rolls back the newer one', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const at = (day: number) => Date.UTC(2026, 9, day);
  const segment = (from: number, to: number) => ({
    name: 'segment',
    points: [
      { timestamp: at(from), value: 100 },
      { timestamp: at(to), value: 110 },
    ],
  });
  const older = [segment(1, 5)];
  const newer = [segment(1, 5), segment(6, 12)];
  const held: (() => void)[] = [];
  let reads = 0;
  await page.route('**/api/markets/drawings', async route => {
    const n = ++reads;
    await new Promise<void>(release => held.push(release));
    await route.fulfill({ json: { drawings: n === 1 ? older : newer } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => held.length).toBe(1);
  // A rebuild asks again; the newer answer comes first, then the older one.
  const every = card.getByRole('group', { name: 'Each bar is', exact: true });
  await every.getByRole('button', { name: 'Week', exact: true }).click();
  await expect.poll(() => held.length).toBe(2);
  held[1]!();
  await expect(plot).toHaveAttribute('data-drawn', '2');
  held[0]!();
  await page.waitForTimeout(300);
  await expect(plot).toHaveAttribute('data-drawn', '2');
  // Rebuilt again, with that read held: it starts from what this page keeps, the newer two.
  await every.getByRole('button', { name: 'Day', exact: true }).click();
  await expect.poll(() => held.length).toBe(3);
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '2');
  held[2]!();
});

// With reduced motion, Day, Week and Month still change the chart and keep what was chosen on it: the compared
// listing, the indicators and the pressed bar length.
test('reduced motion: switching bar length keeps the comparison and indicators', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'Gold', exact: true }).click();
  await expect(plot).toHaveAttribute('data-compare', 'Gold');
  await card.getByRole('button', { name: /Indicators/ }).click();
  const bands = page.getByRole('button', { name: /Bollinger bands/ });
  if ((await bands.getAttribute('aria-pressed')) !== 'true') await bands.click();
  await expect(bands).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  // Indicators chosen earlier stay on too: whatever the set, it is the same after each switch.
  await expect(plot).toHaveAttribute('data-studies', /BOLL/);
  const studies = (await plot.getAttribute('data-studies'))!;
  const every = card.getByRole('group', { name: 'Each bar is', exact: true });
  for (const length of ['Week', 'Month', 'Day'] as const) {
    const bars = await plot.getAttribute('data-bars');
    await every.getByRole('button', { name: length, exact: true }).click();
    await expect(every.getByRole('button', { name: length, exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (length !== 'Month') await expect(plot).not.toHaveAttribute('data-bars', bars!);
    await expect(plot).toHaveAttribute('data-ready', 'true');
    await expect(plot).toHaveAttribute('data-compare', 'Gold');
    await expect(plot).toHaveAttribute('data-studies', studies);
    await expect.poll(async () => Number(await plot.getAttribute('data-compared'))).toBeGreaterThan(0);
  }
});

// Two tabs drawing on one listing: each tab's line is kept, and each tab shows both once its save comes back.
test('two tabs drawing on one listing keep both lines', async ({ page, context }) => {
  const symbol = 'EXON.MI';
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [] } });
  const open = async (tab: Page) => {
    await tab.setViewportSize({ width: 1280, height: 900 });
    const { card, plot } = await openChart(tab, symbol);
    await expect(plot).toHaveAttribute('data-drawn', '0');
    await drawingTools(card);
    return { card, plot };
  };
  const other = await context.newPage();
  const a = await open(page);
  const b = await open(other);
  const kept = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol } })).json()).drawings.length;
  // Both read the empty listing; each draws its own line.
  await drawLine(a.card, 0.2, 0.3);
  await expect.poll(kept).toBe(1);
  await drawLine(b.card, 0.5, 0.6);
  await expect.poll(kept).toBe(2);
  // The second tab shows the first tab's line too, so its next change keeps it.
  await expect(b.plot).toHaveAttribute('data-drawn', '2');
  await drawLine(b.card, 0.7, 0.8);
  await expect.poll(kept).toBe(3);
  // The first tab, reopened, has all three.
  await page.reload();
  await expect(a.plot).toHaveAttribute('data-drawn', '3');
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [] } });
  await other.close();
});

// A tab draws again while its last save is on its way back with another tab's line in it: that line is still kept
// after the tab's next save.
test('drawing again while a save is answering keeps the other tab’s line', async ({ page, context }) => {
  const symbol = 'EXON.MI';
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [] } });
  const kept = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol } })).json()).drawings.length;
  const open = async (tab: Page) => {
    await tab.setViewportSize({ width: 1280, height: 900 });
    const { card, plot } = await openChart(tab, symbol);
    await drawingTools(card);
    return { plot, draw: (at: number) => drawLine(card, at, at + 0.1) };
  };
  const other = await context.newPage();
  const a = await open(page);
  const b = await open(other);
  await b.draw(0.5);
  await expect.poll(kept).toBe(1);
  // The first tab's next save is held after it reached the server (which merged the other line in).
  let release = () => {};
  const held = new Promise<void>(done => (release = done));
  let saves = 0;
  await page.route('**/api/markets/drawings/save', async route => {
    const answer = await route.fetch();
    if (++saves === 1) await held;
    await route.fulfill({ response: answer });
  });
  await a.draw(0.2);
  await expect.poll(() => saves).toBe(1);
  await expect.poll(kept).toBe(2);
  // Another line here, then the held answer lands before that line's save goes.
  await a.draw(0.7);
  release();
  await expect.poll(() => saves).toBe(2);
  await expect.poll(kept).toBe(3);
  await expect(a.plot).toHaveAttribute('data-drawn', '3');
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [] } });
  await other.close();
});

// A line begun before the saved drawings arrive, or a tool chosen before the chart is rebuilt, can still be finished.
test('a line being drawn survives the saved drawings arriving and another interval', async ({ page }) => {
  const symbol = 'EXON.MI';
  const day = 86_400_000;
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const saved = {
    name: 'segment',
    points: [
      { timestamp: today - 20 * day, value: 101 },
      { timestamp: today - 17 * day, value: 102 },
    ],
  };
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [saved] } });
  await page.setViewportSize({ width: 1280, height: 1000 });
  let release = () => {};
  const held = new Promise<void>(done => (release = done));
  await page.route('**/api/markets/drawings', async route => {
    await held;
    await route.continue();
  });
  const { card, plot } = await openChart(page, symbol);
  const tools = await drawingTools(card);
  const trend = tools.getByRole('button', { name: 'Trend line', exact: true });
  await pressable(page);
  await trend.click();
  await pressPlot(plot, 0.3, 80);
  release();
  // The saved line is there, and the one being drawn isn't counted until it is finished.
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await expect(trend).toHaveAttribute('aria-pressed', 'true');
  await pressPlot(plot, 0.4, 50);
  await expect(plot).toHaveAttribute('data-drawn', '2');
  await expect(trend).toHaveAttribute('aria-pressed', 'false');

  await trend.click();
  await card.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '2');
  await expect(trend).toHaveAttribute('aria-pressed', 'true');
  await pressPlot(plot, 0.5, 80);
  await pressPlot(plot, 0.6, 50);
  await expect(plot).toHaveAttribute('data-drawn', '3');
  const kept = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol } })).json()).drawings.length;
  await expect.poll(kept).toBe(3);
  await page.request.post('/api/markets/drawings/save', { data: { symbol, drawings: [] } });
});

// A chart rebuilt while a line drawn here is still unsaved puts that line onto the newest copy: a drawing another tab
// removed meanwhile stays removed.
for (const elsewhere of ['removes one', 'removes all'] as const) {
  test(`a rebuilt chart with an unsaved line keeps it when another tab ${elsewhere}`, async ({ page }) => {
    const symbol = 'EXON.MI';
    const day = 86_400_000;
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const line = (from: number, value: number) => ({
      name: 'segment',
      points: [
        { timestamp: today - from * day, value },
        { timestamp: today - (from - 3) * day, value: value + 1 },
      ],
    });
    const [lineA, lineB] = [line(20, 101), line(12, 102)];
    const api = async (path: string, data: object) =>
      (await page.request.post(`/api/markets/${path}`, { data })).json();
    await api('drawings/save', { symbol, drawings: [lineA, lineB] });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/#/markets/${symbol}`);
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
    const plot = card.locator('.pro-plot');
    await expect(plot).toHaveAttribute('data-ready', 'true');
    await expect(plot).toHaveAttribute('data-drawn', '2');
    const copy = await api('drawings', { symbol });
    // This tab's saves wait until let go, before they reach the server.
    const held: (() => void)[] = [];
    await page.route('**/api/markets/drawings/save', async route => {
      await new Promise<void>(release => held.push(release));
      await route.continue();
    });
    await drawingTools(card);
    await drawLine(card, 0.8, 0.9);
    await expect(plot).toHaveAttribute('data-drawn', '3');
    await expect.poll(() => held.length).toBe(1);
    // Another tab, from the same copy, removes A (or both).
    const left = elsewhere === 'removes one' ? [lineB] : [];
    const removedElsewhere = await api('drawings/save', {
      symbol,
      drawings: left,
      base: copy.at,
      from: copy.drawings.map(drawingId),
    });
    expect(removedElsewhere.drawings).toEqual(left);
    // This chart is rebuilt (a week a bar), reading the new copy while its own line is unsaved.
    await choose(card, 'Each bar is', 'Week');
    await expect(plot).toHaveAttribute('data-ready', 'true');
    // Its saves go now, in order.
    await expect.poll(() => held.length).toBeGreaterThan(1);
    for (const release of held) release();
    await expect
      .poll(async () => {
        const kept = (await api('drawings', { symbol })).drawings as (typeof lineA)[];
        // Exactly B and the line drawn here: A stays removed.
        const ids = kept.map(drawingId);
        return { count: ids.length, b: ids.includes(drawingId(lineB)), a: ids.includes(drawingId(lineA)) };
      })
      .toEqual({ count: left.length + 1, b: left.length > 0, a: false });
    await page.unroute('**/api/markets/drawings/save');
    await api('drawings/save', { symbol, drawings: [] });
  });
}

// Two tabs adding to a listing one short of full: the later tab's line isn't dropped quietly. Its chart shows both
// tabs' drawings, says they're more than can be kept, keeps its own unsaved, and saves once there's room.
test('two tabs filling a listing: the later tab is told, and nothing is dropped quietly', async ({ page, context }) => {
  const symbol = 'EXON.MI';
  const day = 86_400_000;
  const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  const seg = (n: number) => ({
    name: 'segment',
    points: [
      { timestamp: today - (n % 25) * day, value: 90 + n },
      { timestamp: today - ((n % 25) - 1) * day, value: 91 + n },
    ],
  });
  const api = async (path: string, data: object) => (await page.request.post(`/api/markets/${path}`, { data })).json();
  await api('drawings/save', { symbol, drawings: Array.from({ length: 59 }, (_, i) => seg(i)) });
  const open = async (tab: Page) => {
    await tab.setViewportSize({ width: 1280, height: 900 });
    const { card, plot } = await openChart(tab, symbol);
    await expect(plot).toHaveAttribute('data-drawn', '59');
    await drawingTools(card);
    return { card, plot, draw: (at: number) => drawLine(card, at, at + 0.05) };
  };
  const other = await context.newPage();
  const a = await open(page);
  const b = await open(other);
  const kept = async () => (await api('drawings', { symbol })).drawings.length;
  await a.draw(0.3);
  await expect.poll(kept).toBe(60);
  await b.draw(0.6);
  // Refused whole: the server keeps the first tab's 60; the second tab shows 61 and says why its line isn't saved.
  const crowded = b.card.getByRole('status').filter({ hasText: 'more than it can keep' });
  await expect(crowded).toBeVisible();
  await expect(b.plot).toHaveAttribute('data-drawn', '61');
  expect(await kept()).toBe(60);
  // It says plainly what is at stake: unsaved, kept while the page is open, lost on a reload.
  await expect(crowded).toContainText('lost if it reloads or closes');
  await expect(crowded).toContainText('Remove drawings until they fit');
  // Leaving for another page and coming back within the app keeps them, and still says so.
  await other.goto('/#/overview');
  await expect(other.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await other.goBack();
  await expect(b.plot).toHaveAttribute('data-drawn', '61');
  await expect(crowded).toBeVisible();
  expect(await kept()).toBe(60);
  // Room made in the other tab: a rebuild here reads the new copy, saves this tab's line, and the message goes.
  const now = await api('drawings', { symbol });
  await api('drawings/save', {
    symbol,
    drawings: now.drawings.slice(5),
    base: now.at,
    from: now.drawings.map(drawingId),
  });
  await b.card
    .getByRole('group', { name: 'Each bar is', exact: true })
    .getByRole('button', { name: 'Week', exact: true })
    .click();
  await expect(crowded).toHaveCount(0);
  await expect.poll(kept).toBe(56);
  // Room made deliberately here (Remove all): what remains is saved.
  await b.card
    .getByRole('toolbar', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Remove all drawings' })
    .click();
  await expect(crowded).toHaveCount(0);
  await expect.poll(kept).toBe(0);
  await other.close();
});

test('a browser without element full screen, as on an iPhone, is offered no Full screen button', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', { configurable: true, get: () => undefined });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-ready', 'true');
  await chartTools(card);
  const kit = page.getByRole('dialog', { name: 'Chart tools' });
  await expect(kit.getByRole('button', { name: 'Log scale', exact: true })).toBeVisible();
  await expect(kit.getByRole('button', { name: 'Full screen', exact: true })).toHaveCount(0);
});

test('a day read before full screen gives way to the latest, so the reading never names another bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  const read = card.locator('.price-chart-read strong');
  const latest = await read.textContent();
  // A day early in the range, pinned with the keyboard.
  await plot.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
  await expect(read).not.toHaveText(latest ?? '');
  await chartTools(card);
  await page
    .getByRole('dialog', { name: 'Chart tools' })
    .getByRole('button', { name: 'Full screen', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Leave full screen', exact: true })).toBeVisible();
  await expect(read).toHaveText(latest ?? '');
});

test('hidden drawings stay hidden when the chart is made again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const symbol = 'EXON.DE';
  const put = (drawings: unknown[]) => page.request.post('/api/markets/drawings/save', { data: { symbol, drawings } });
  await put([]);
  await page.goto(`/#/markets/${symbol}`);
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await drawLine(card, 0.3, 0.6);
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await page.mouse.move(0, 0);
  const look = async () => {
    await page.waitForTimeout(500);
    // Without the last price at the right, whose dot pulses.
    const box = (await plot.boundingBox())!;
    return (await page.screenshot({ clip: { ...box, width: box.width * 0.7 } })).toString('base64');
  };
  const shown = await look();
  await card.getByRole('button', { name: 'Hide drawings', exact: true }).click();
  await page.mouse.move(0, 0);
  const hidden = await look();
  // The line is in the picture, so a picture tells shown from hidden.
  expect(hidden === shown).toBe(false);
  for (const every of ['Week', 'Day']) {
    await card.getByRole('button', { name: every, exact: true }).click();
    await expect(plot).toHaveAttribute('data-ready', 'true');
  }
  await page.mouse.move(0, 0);
  expect((await look()) === hidden).toBe(true);
  await card.getByRole('button', { name: 'Show drawings', exact: true }).click();
  await page.mouse.move(0, 0);
  expect((await look()) === hidden).toBe(false);
  await card.getByRole('button', { name: 'Hide drawings', exact: true }).click();
  await page.mouse.move(0, 0);
  expect((await look()) === hidden).toBe(true);
  await put([]);
});
