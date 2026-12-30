// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A listing's chart over its ranges: only drawn for the range and listing it was read for, and read by finger or pointer.
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './clock';
import { chartTools, choose, closeChartTools, openHolding, pickRange } from './controls';
import { fitsWidth } from './setup';

type Baseline = { kind: 'before' | 'first'; date: string; time?: string; price: number; whole: boolean };

const DAYS: Record<string, number> = { '1d': 2, '5d': 5, '1m': 31, '6m': 184, '1y': 366, '5y': 1827 };

/** Prices ending 20 October 2026, one a day, rising from 100 to 110. */
const prices = (days: number, range: string) => {
  const last = Date.UTC(2026, 9, 20);
  return {
    symbol: 'EXON.DE',
    name: 'Example Overnight Rate ETF',
    exchange: 'XETRA',
    kind: 'ETF',
    currency: 'EUR',
    price: 110,
    start: range === '5d' ? 90 : 100,
    yearHigh: 140,
    yearLow: 90,
    at: '2026-10-20T10:00:00.000Z',
    session: null,
    fetchedAt: '2026-10-20T10:00:00.000Z',
    stale: false,
    known: null,
    interval: range === '5y' ? '1wk' : range === 'max' ? '1mo' : '1d',
    baseline: {
      kind: range === '5d' ? 'before' : 'first',
      date: new Date(last - (days - 1) * 86_400_000).toISOString().slice(0, 10),
      price: range === '5d' ? 90 : 100,
      whole: days >= (DAYS[range] ?? 0),
    } as Baseline,
    points: Array.from({ length: days }, (_, i) => ({
      date: new Date(last - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
      ...(range === '5d' || range === '1d' ? { time: '10:00' } : {}),
      close: days === 1 ? 110 : 100 + (10 * i) / (days - 1),
    })),
    dividends: range === '1y' ? [{ date: '2026-09-25', amount: 0.4 }] : [],
  };
};

/** Answers each range as `how` says: at once, when let go, or with a failure. */
async function answer(page: Page, how: Record<string, 'fail' | Promise<void> | number>) {
  await page.route('**/api/markets/chart', async route => {
    const { range, symbol } = route.request().postDataJSON();
    const said = how[symbol] ?? how[range];
    if (said === 'fail') return route.fulfill({ status: 502, json: { error: 'Synthetic failure.' } });
    if (said instanceof Promise) await said;
    await route.fulfill({ json: prices(typeof said === 'number' ? said : DAYS[range], range) }).catch(() => {});
  });
}

const change = (page: Page) => page.locator('.range-change');

const quote = (page: Page) => page.getByRole('group', { name: 'Price', exact: true }).locator('.listing-price');

// The listing's card shows the chart's own price here: the day's feed has no quote for the example listing.
test.beforeEach(({ page }) =>
  page.route('**/api/markets/spark', async route => {
    const body = await (await route.fetch()).json();
    for (const symbol of Object.keys(body.quotes ?? {})) if (symbol.startsWith('EXON')) body.quotes[symbol] = null;
    await route.fulfill({ json: body });
  }),
);

const history = (page: Page) =>
  page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });

/** Held until let go. */
function gate() {
  let open = () => {};
  const held = new Promise<void>(resolve => (open = resolve));
  return { held, open: () => open() };
}

for (const width of [1280, 390]) {
  test(`a range still being read shows no other range’s prices, keeps the chart’s choices and moves nothing, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const late = gate();
    await answer(page, { '6m': late.held });
    await page.goto('/#/markets/EXON.DE');
    await page.reload();
    const chart = history(page);
    await expect(change(page)).toContainText('Change, 1Y');
    await expect(change(page)).toContainText('+€10.00');
    await expect(chart.locator('canvas').first()).toBeVisible();
    const dividends = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Dividends paid' }) });
    await expect(dividends).toContainText('0.4');
    // In the row, or on a phone in Chart tools, which open on the page's top layer.
    const log = page.getByRole('button', { name: 'Log scale' });
    const plot = chart.locator('.pro-plot');
    // On a phone the switch is inside Chart tools: opened to press or read it, closed again after.
    const logged = async () => {
      await chartTools(chart);
      await expect(log).toHaveAttribute('aria-pressed', 'true');
      await closeChartTools(chart);
    };
    await chartTools(chart);
    await log.click();
    await expect(log).toHaveAttribute('aria-pressed', 'true');
    await expect(plot).toHaveAttribute('data-axis', 'log');
    await closeChartTools(chart);
    const under = page.getByRole('heading', { name: /Key facts|In the news|People also look at/ }).first();
    await expect(under).toBeVisible();
    await page.waitForLoadState('networkidle');
    const places = async () => [
      (await chart.boundingBox())!.y,
      (await chart.boundingBox())!.height,
      (await dividends.boundingBox())!.y,
      (await under.boundingBox())!.y,
    ];
    const before = await places();
    await pickRange(page, '6M');
    await expect(chart).toContainText('Loading 6M');
    await expect(chart.locator('canvas')).toHaveCount(0);
    await expect(plot).not.toHaveAttribute('data-axis', /./);
    await expect(chart.locator('.price-chart-read')).toHaveText('');
    await expect(chart.locator('.price-chart-summary')).toHaveCount(0);
    await expect(change(page)).toContainText('Change, 6M');
    await expect(change(page)).toContainText('—');
    await expect(dividends).not.toContainText('0.4');
    await expect(quote(page)).toContainText('110');
    for (const [i, at] of (await places()).entries()) expect(Math.abs(at - before[i]!)).toBeLessThanOrEqual(2);
    await logged();
    // Moved on before it came: the late answer stays out of the range now chosen.
    await pickRange(page, '1M');
    await expect(chart.locator('canvas').first()).toBeVisible();
    late.open();
    await page.waitForTimeout(300);
    await expect(change(page)).toContainText('Change, 1M');
    await expect(change(page)).toContainText(/since Sep 20/);
    // The choice is on the chart drawn now too, not only on its button: its price axis is by ratio.
    await expect(plot).toHaveAttribute('data-ready', 'true');
    await expect(plot).toHaveAttribute('data-axis', 'log');
    await logged();
  });
}

/** The plot's box once the drawing rail has opened beside it and the chart has refitted: clicks before land elsewhere. */
async function settled(plot: Locator) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await plot.boundingBox());
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  await plot.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  return (await plot.boundingBox())!;
}

test('a range that can’t be read says so with a retry, instead of the last range’s chart', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const how: Record<string, 'fail' | number> = { '5y': 'fail' };
  await answer(page, how);
  await page.goto('/#/markets/EXON.DE');
  const chart = history(page);
  await expect(chart.locator('canvas').first()).toBeVisible();
  await pickRange(page, '5Y');
  await expect(chart.getByRole('alert')).toContainText('Couldn’t load the 5Y prices.');
  await expect(chart.locator('canvas')).toHaveCount(0);
  await expect(change(page)).toContainText('—');
  delete how['5y'];
  await chart.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await expect(change(page)).toContainText('Change, 5Y');
  // What it's compared with can be asked for again too, and then shows.
  how.URTH = 'fail';
  await chart.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'MSCI World' }).click();
  const again = chart.getByRole('button', { name: 'Try again', exact: true });
  await expect(again).toBeVisible();
  await expect(chart.locator('.pro-plot')).toHaveAttribute('data-compare', '');
  delete how.URTH;
  await again.click();
  await expect(again).toHaveCount(0);
  await expect(chart.locator('.pro-plot')).toHaveAttribute('data-compare', 'MSCI World');
  await expect(chart.locator('.pro-plot')).not.toHaveAttribute('data-compared', '0');
});

test('another listing of the same symbol never shows the last one’s prices, name or currency', async ({ page }) => {
  const late = gate();
  await page.route('**/api/markets/chart', async route => {
    const { currency } = route.request().postDataJSON();
    if (currency !== 'USD') return route.fulfill({ json: prices(366, '1y') });
    await late.held;
    const points = prices(366, '1y').points.map(p => ({ ...p, close: p.close * 4 }));
    const other = {
      currency: 'USD',
      name: 'The other listing',
      exchange: 'NASDAQ',
      price: 500,
      points,
      baseline: { ...prices(366, '1y').baseline, price: 400 },
    };
    await route.fulfill({ json: { ...prices(366, '1y'), ...other } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON?currency=EUR');
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(quote(page)).toContainText('€110.00');
  await page.evaluate(() => (location.hash = '#/markets/EXON?currency=USD'));
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(change(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Example Overnight Rate ETF' })).toHaveCount(0);
  await expect(quote(page)).toHaveCount(0);
  late.open();
  await expect(page.getByRole('heading', { name: 'The other listing' })).toBeVisible();
  await expect(quote(page)).toContainText(/(US)?\$500\.00/);
  await expect(change(page)).toContainText(/\+(US)?\$100\.00/);
  await expect(history(page).locator('.price-chart-summary')).toContainText('$400.00');
});

test('a change shows only what the server says it is measured from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let baseline: Baseline | null = null;
  await page.route('**/api/markets/chart', route => {
    const { range } = route.request().postDataJSON();
    return route.fulfill({ json: { ...prices(DAYS[range]!, range), baseline } });
  });
  const shows = async (range: string, from: Baseline | null, label: string, value: string, line: string) => {
    baseline = from;
    await page.goto(`/#/markets/EXON.DE${range === '1y' ? '' : `?range=${range}`}`);
    await page.reload();
    await expect(change(page).locator('span').first()).toHaveText(label);
    await expect(change(page)).toContainText(value);
    await expect(change(page).locator('small')).toHaveText(line);
  };
  const first = { kind: 'first', date: '2026-09-20', price: 100, whole: false } as const;
  await shows('1y', first, 'Change', '+€10.00', '+10.0% since Sep 20');
  await shows('1y', { ...first, whole: true }, 'Change, 1Y', '+€10.00', '+10.0% since Sep 20');
  const before = { kind: 'before', date: '2026-10-16', price: 90, whole: true } as const;
  await shows('5d', before, 'Change, 5D', '+€20.00', '+22.22% since the close before Oct 16');
  await shows('5d', { ...before, whole: false }, 'Change', '+€20.00', '+22.22% since the close before Oct 16');
  // The very price of the first bar drawn is still what the server says it is.
  await shows('5d', { ...before, price: 100 }, 'Change, 5D', '+€10.00', '+10.00% since the close before Oct 16');
  const opening = { ...first, time: '08:30', date: '2026-10-20', whole: true };
  await shows('1d', opening, 'Change, 1D', '+€10.00', '+10.00% since 08:30');
  await shows(
    '1d',
    { ...before, date: '2026-10-20', price: 88 },
    'Change, 1D',
    '+€22.00',
    '+25.00% since the close before Oct 20',
  );
  // Saved before it was stated: no date, no guess.
  await shows('5d', null, 'Change, 5D', '—', '');
  await shows('1y', null, 'Change, 1Y', '—', '');
  await expect(history(page).locator('canvas').first()).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('an answer that comes late replaces nothing, also with nothing kept to hide it', async ({ page }) => {
  const late = gate();
  await answer(page, { '6m': late.held });
  await page.goto('/#/markets/EXON.DE');
  await expect(history(page).locator('canvas').first()).toBeVisible();
  const asked = page.waitForRequest(r => r.url().includes('markets/chart') && r.postDataJSON().range === '6m');
  await pickRange(page, '6M');
  await asked;
  await pickRange(page, '1M');
  await expect(change(page)).toContainText('since Sep 20');
  // Any change saved forgets every kept read: the chart now stands on its own answer alone.
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toBeVisible();
  const answered = page.waitForResponse(r => r.url().includes('markets/chart'));
  late.open();
  await answered;
  await page.waitForTimeout(200);
  await expect(change(page)).toContainText('Change, 1M');
  await expect(change(page)).toContainText('since Sep 20');
  await expect(history(page).locator('canvas').first()).toBeVisible();
  await page.getByRole('button', { name: 'Watching', exact: true }).click();
});

for (const width of [1280, 390]) {
  test(`an address that fails from the start still has its ranges and a retry, which keeps focus, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const how: Record<string, 'fail'> = { '1m': 'fail', '1y': 'fail' };
    let tries = 0;
    await page.route('**/api/markets/chart', route => {
      const { range } = route.request().postDataJSON();
      tries++;
      return how[range]
        ? route.fulfill({ status: 502, json: { error: 'Synthetic failure.' } })
        : route.fulfill({ json: prices(DAYS[range]!, range) });
    });
    for (const place of ['markets', 'holding'] as const) {
      how['1m'] = how['1y'] = 'fail';
      if (place === 'markets') {
        await page.goto('/#/markets/EXON.DE?range=1m');
      } else {
        await openHolding(page, 'AAPL');
        await expect(page).toHaveURL(/holding\?key=/);
        await page.goto(`${page.url().replace(/&range=.*$/, '')}&range=1m`);
      }
      await page.reload();
      const card = place === 'markets' ? history(page) : page.getByRole('region', { name: 'Price', exact: true });
      const button = (name: string) => card.getByRole('button', { name, exact: true });
      await expect(card.getByRole('alert')).toContainText('Synthetic failure.');
      const retry = card.getByRole('alert').getByRole('button');
      for (const name of ['1M', '1Y']) await expect(button(name)).toBeVisible();
      // The longer ranges: buttons on a wide screen, under More on a phone.
      await expect(
        button('5Y')
          .or(card.getByRole('combobox', { name: /^More choices: / }))
          .first(),
      ).toBeVisible();
      // Asked again by keyboard and failing again: the button is still there, and still has focus.
      await retry.focus();
      const before = tries;
      await page.keyboard.press('Enter');
      await expect.poll(() => tries).toBeGreaterThan(before);
      await page.waitForTimeout(150);
      await expect(retry).toBeFocused();
      // Answering this time, it goes, and focus is on the range it was for.
      delete how['1m'];
      await page.keyboard.press('Enter');
      await expect(card.locator('canvas').first()).toBeVisible();
      await expect(button('1M')).toBeFocused();
      // The same once a chart has been drawn.
      await button('1Y').click();
      await expect(card.getByRole('alert')).toContainText('Couldn’t load the 1Y prices.');
      const again = button('Try again');
      await again.focus();
      delete how['1y'];
      await page.keyboard.press('Enter');
      await expect(card.locator('canvas').first()).toBeVisible();
      await expect(button('1Y')).toBeFocused();
      expect(await fitsWidth(page)).toBeTruthy();
    }
  });
}

test('a holding with no market prices keeps a retry, and its ranges once prices come', async ({ page }) => {
  let known = false;
  await page.route('**/api/markets/chart', route =>
    known
      ? route.fulfill({ json: prices(366, '1y') })
      : route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  await openHolding(page, 'AAPL');
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card).toContainText('No market prices for this holding right now.');
  // No prices for the asset at all, and (the sample) no history of its own: another range can't draw one.
  const longer = card
    .getByRole('button', { name: '5Y', exact: true })
    .or(card.getByRole('combobox', { name: /^More choices: / }));
  await expect(longer).toHaveCount(0);
  known = true;
  await card.getByRole('alert').getByRole('button').click();
  await expect(card.locator('canvas').first()).toBeVisible();
  await expect(longer.filter({ visible: true }).first()).toBeVisible();
});

for (const place of ['markets', 'holding'] as const) {
  test(`a refresh that fails is said beside the saved chart, on ${place}`, async ({ page }) => {
    const how: Record<string, 'fail' | number> = { '1m': 'fail' };
    await answer(page, how);
    // A change saved anywhere forgets every kept read, as time would.
    await page.route('**/api/markets/watch', route => route.fulfill({ json: { items: [] } }));
    await page.goto(place === 'markets' ? '/#/markets/EXON.DE' : '/#/investments');
    await page.reload();
    if (place === 'holding') {
      await page
        .getByRole('button', { name: /^AAPL,? Apple\b/ })
        .first()
        .click();
    }
    const card = place === 'markets' ? history(page) : page.getByRole('region', { name: 'Price', exact: true });
    const pick = (name: string) => pickRange(card, name);
    await expect(card.locator('canvas').first()).toBeVisible();
    await pick('1M');
    await expect(card.getByRole('alert')).toContainText('1M');
    if (place === 'markets') {
      await page.getByRole('button', { name: 'Watch', exact: true }).click();
    } else {
      await choose(page, 'Holding sections', 'Your notes');
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
    }
    await page.waitForTimeout(300);
    how['1y'] = 'fail';
    await pick('1Y');
    await expect(card.getByRole('alert')).toContainText('Couldn’t load the 1Y prices.');
    await expect(card.locator('canvas').first()).toBeVisible();
    delete how['1y'];
    await card.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(card.getByRole('alert')).toHaveCount(0);
    await expect(card.locator('canvas').first()).toBeVisible();
  });
}

test('an answer shown from memory and renewed behind it is drawn when it comes', async ({ page }) => {
  let price = 110;
  let held: Promise<void> | null = null;
  const late = gate();
  await page.route('**/api/markets/chart', async route => {
    if (held) await held;
    const body = prices(366, '1y');
    const points = body.points.map(p => ({ ...p, close: p.close + price - 110 }));
    await route.fulfill({ json: { ...body, price, points } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE');
  const summary = history(page).locator('.price-chart-summary');
  const shown = quote(page);
  await expect(summary).toContainText('€110.00');
  const leave = async () => {
    await page.evaluate(() => (location.hash = '#/tools'));
    await expect(page.getByRole('heading', { level: 1, name: 'Tools' })).toBeVisible();
  };
  await leave();
  // Forty seconds on, what was kept is shown and asked for again.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 40_000;
  });
  price = 150;
  held = late.held;
  const asked = page.waitForRequest('**/api/markets/chart');
  await page.evaluate(() => (location.hash = '#/markets/EXON.DE'));
  await asked;
  await expect(shown).toContainText('110');
  await expect(summary).toContainText('€110.00');
  late.open();
  await expect(shown).toContainText('150');
  await expect(summary).toContainText('€150.00');
});

test('what needs a drawn chart is off without one, and on again with it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await answer(page, { '6m': 'fail' });
  await page.goto('/#/markets/EXON.DE');
  const card = history(page);
  await expect(card.locator('canvas').first()).toBeVisible();
  await card.getByRole('button', { name: 'Drawing tools' }).click();
  const needs = [
    card.locator('.price-chart-tools .icon-btn').nth(0),
    card.locator('.pro-picture'),
    card.locator('.pro-rail .icon-btn').nth(1),
  ];
  for (const button of needs) await expect(button).toBeEnabled();
  await pickRange(page, '6M');
  await expect(card.getByRole('alert')).toBeVisible();
  for (const button of needs) await expect(button).toBeDisabled();
  await pickRange(page, '1Y');
  for (const button of needs) await expect(button).toBeEnabled();
  await card.getByRole('button', { name: 'Drawing tools' }).click();
});

test('the last bar on a holding’s page is named as the bar it is', async ({ page }) => {
  let interval: string | null = '1d';
  await page.route('**/api/markets/chart', route => {
    const { range } = route.request().postDataJSON();
    const body = prices(DAYS[range] ?? 60, range);
    const points = body.points.map(p => ({ ...p, open: p.close, high: p.close + 1, low: p.close - 1 }));
    return route.fulfill({ json: { ...body, points, interval } });
  });
  await openHolding(page, 'AAPL');
  const panel = page.getByRole('complementary', { name: 'Your position', exact: true });
  await expect(panel).toContainText('Last day, Oct 20');
  const card = page.getByRole('region', { name: 'Price', exact: true });
  for (const [range, reported, words] of [
    ['5Y', '1wk', 'Last weekly bar, Oct 20'],
    ['Max', '1mo', 'Last monthly bar, Oct 20'],
    // A young listing's whole history comes in days; a saved one doesn't say.
    ['6M', '1d', 'Last day, Oct 20'],
    ['1M', null, 'Last bar, Oct 20'],
  ] as const) {
    interval = reported;
    await pickRange(card, range);
    await expect(panel).toContainText(words);
  }
});

for (const width of [1280, 390]) {
  test(`a holding’s own page draws only the range it was read for, with a retry, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const late = gate();
    const how: Record<string, 'fail' | Promise<void> | number> = { '1m': 'fail', '6m': late.held, '5y': 30 };
    await answer(page, how);
    await openHolding(page, 'AAPL');
    const card = page.getByRole('region', { name: 'Price', exact: true });
    const pick = (name: string) => pickRange(card, name);
    await expect(card.locator('canvas').first()).toBeVisible();
    await expect(card.locator('.holding-price')).toContainText('1Y');
    await chartTools(card);
    await page.getByRole('button', { name: 'Log scale' }).click();
    await closeChartTools(card);
    await pick('1M');
    await expect(card.getByRole('alert')).toContainText('Couldn’t load the 1M prices.');
    await expect(card.locator('canvas')).toHaveCount(0);
    // Neither the chart nor the change is the last range's; the price itself stays.
    await expect(card.locator('.holding-price')).toContainText('110');
    await expect(card.locator('.holding-price')).not.toContainText('10.00%');
    await expect(card.locator('.pro-plot')).toHaveAttribute('data-trades', '0');
    delete how['1m'];
    await card.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(card.locator('canvas').first()).toBeVisible();
    await expect(card.locator('.holding-price')).toContainText('10.00%');
    await pick('6M');
    await expect(card).toContainText('Loading 6M');
    await expect(card.locator('canvas')).toHaveCount(0);
    await chartTools(card);
    await expect(page.getByRole('button', { name: 'Log scale' })).toHaveAttribute('aria-pressed', 'true');
    await closeChartTools(card);
    // Moved on before it came.
    await pick('5Y');
    late.open();
    await expect(card.locator('canvas').first()).toBeVisible();
    await page.waitForTimeout(200);
    // Thirty days asked for as five years are named by where they start.
    await expect(card.locator('.holding-price')).toContainText('since Sep 21');
    await expect(card.locator('.holding-price')).not.toContainText('5Y');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('the trades flagged on a holding’s chart are those read for its range', async ({ page }) => {
  let held: Promise<void> | null = null;
  const late = gate();
  await answer(page, {});
  await page.route('**/api/history', async route => {
    const query = route.request().postDataJSON();
    if (query.kind !== 'activity') return route.continue();
    if (held) await held;
    const trade = { date: '2026-10-05', kind: 'TradeOpen', amount: '100.00', currency: 'EUR', symbol: 'AAPL' };
    await route.fulfill({ json: { rows: [trade], page: 0, pages: 1, total: 1 } }).catch(() => {});
  });
  await openHolding(page, 'AAPL');
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-trades', '1');
  held = late.held;
  await card.getByRole('button', { name: '6M', exact: true }).click();
  await expect(card.locator('canvas').first()).toBeVisible();
  await expect(card.locator('.holding-price')).toContainText('6M');
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-trades', '0');
  late.open();
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-trades', '1');
});

test('answers read in this visit come back by listing and range, while asked again or after a failure', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const how: Record<string, 'fail' | Promise<void>> = {};
  await answer(page, how);
  await page.goto('/#/markets/EXON.DE');
  const plot = history(page).locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-bars', '366');
  await pickRange(page, '1M');
  await expect(plot).toHaveAttribute('data-bars', '31');
  // Past what the browser keeps: only what this page read is left.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 10 * 60_000;
  });
  const late = gate();
  how['1y'] = late.held;
  await pickRange(page, '1Y');
  await expect(plot).toHaveAttribute('data-bars', '366');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(change(page)).toContainText('+€10.00');
  late.open();
  how['1m'] = 'fail';
  await pickRange(page, '1M');
  await expect(history(page).getByRole('alert')).toContainText('1M');
  await expect(plot).toHaveAttribute('data-bars', '31');
  await expect(change(page)).toContainText('+€10.00');
  // Asked again by the person: past any miss the server saved, and for this range only.
  delete how['1m'];
  const asked = page.waitForRequest('**/api/markets/chart');
  await history(page).getByRole('button', { name: 'Try again', exact: true }).click();
  expect((await asked).postDataJSON()).toMatchObject({ range: '1m', retry: true });
  await expect(history(page).getByRole('alert')).toHaveCount(0);
  const next = page.waitForRequest('**/api/markets/chart');
  await pickRange(page, '5Y');
  expect((await next).postDataJSON().retry).toBeUndefined();
});

test('a renewed answer that changes any value is drawn, not only one that changes its ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let corrected = false;
  const behind = gate();
  await page.route('**/api/markets/chart', async route => {
    const { range: asked } = route.request().postDataJSON();
    const body = prices(asked === '1m' ? 31 : 366, asked);
    // The same bars, ends and last close: one price in between is put right.
    const points = body.points.map((p, i) => (i === 10 && corrected && asked === '1m' ? { ...p, close: 80 } : p));
    // Behind what was kept, already drawn.
    if (corrected && asked === '1m') await behind.held;
    await route.fulfill({ json: { ...body, points } }).catch(() => {});
  });
  const pixels = async () => {
    const plot = history(page).locator('.pro-plot');
    await expect(plot).toHaveAttribute('data-ready', 'true');
    await page.waitForTimeout(600);
    return plot.evaluate(el => [...el.querySelectorAll('canvas')].map(canvas => canvas.toDataURL()));
  };
  // How many pixels two drawings differ in: a few from drawing alone, many where the line or its scale moved.
  const apart = (a: string[], b: string[]) =>
    page.evaluate(
      async ([a, b]) => {
        const read = async (url: string) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        };
        let differ = 0;
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          if (!a[i] || !b[i]) return Infinity;
          const [x, y] = await Promise.all([read(a[i]), read(b[i])]);
          if (x.length !== y.length) return Infinity;
          for (let p = 0; p < x.length; p += 4) {
            if (Math.abs(x[p]! - y[p]!) + Math.abs(x[p + 1]! - y[p + 1]!) > 60) differ++;
          }
        }
        return differ;
      },
      [a, b] as const,
    );
  await page.goto('/#/markets/EXON.DE?range=1m');
  const before = await pixels();
  await pickRange(page, '1Y');
  await pixels();
  // A while later: 1M is shown again at once from what was read, and asked for again behind it.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 40_000;
  });
  corrected = true;
  const renewed = page.waitForResponse(response => response.url().endsWith('/api/markets/chart'));
  await pickRange(page, '1M');
  const kept = await pixels();
  behind.open();
  await renewed;
  // Shown at once as it was read, then drawn again with the bar put right: its line, and the scale under it, move.
  // Two drawings of the same answer differ in a few pixels at most.
  const noise = await apart(before, kept);
  await expect
    .poll(async () => apart(kept, await pixels()), { timeout: 8000 })
    .toBeGreaterThan(Math.max(500, noise * 4));
});

for (const place of ['markets', 'holding'] as const) {
  test(`a range chosen while the first answer loads or after it failed keeps focus, on ${place}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const first of ['slow', 'fail'] as const) {
      const late = gate();
      await page.unrouteAll();
      await answer(page, { '1y': first === 'fail' ? 'fail' : late.held });
      if (place === 'markets') {
        await page.goto('/#/markets/EXON.DE');
      } else {
        await openHolding(page, 'AAPL');
        await expect(page).toHaveURL(/holding\?key=/);
      }
      await page.reload();
      const card = place === 'markets' ? history(page) : page.getByRole('region', { name: 'Price', exact: true });
      if (first === 'fail') await expect(card.getByRole('alert')).toBeVisible();
      else await expect(card.getByRole('status').first()).toBeVisible();
      await expect(card.locator('canvas')).toHaveCount(0);
      const pick = card.getByRole('button', { name: '5Y', exact: true });
      await pick.focus();
      await page.keyboard.press('Enter');
      await expect(card.locator('canvas').first()).toBeVisible();
      await expect(pick).toBeFocused();
      late.open();
    }
  });
}

test('drawings can’t be hidden or removed while the plot is loading or failed, and stay', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const late = gate();
  const how: Record<string, 'fail' | Promise<void>> = {};
  await answer(page, how);
  await page.goto('/#/markets/EXON.DE');
  const card = history(page);
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('button', { name: 'Drawing tools' }).click();
  const tools = card.getByRole('toolbar', { name: 'Drawing tools' });
  await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
  const box = await settled(plot);
  await page.mouse.move(box.x + box.width * 0.3, box.y + 80);
  await page.mouse.click(box.x + box.width * 0.3, box.y + 80);
  await page.mouse.move(box.x + box.width * 0.6, box.y + 50, { steps: 4 });
  await page.mouse.click(box.x + box.width * 0.6, box.y + 50);
  await expect(plot).toHaveAttribute('data-drawn', '1');
  const remove = tools.getByRole('button', { name: 'Remove all drawings' });
  const hide = tools.getByRole('button', { name: 'Hide drawings' });
  await expect(remove).toBeEnabled();
  how['6m'] = late.held;
  how['5y'] = 'fail';
  for (const name of ['6M', '5Y']) {
    await pickRange(page, name);
    await expect(plot).not.toHaveAttribute('data-ready', 'true');
    await expect(remove).toBeDisabled();
    await expect(hide).toBeDisabled();
  }
  late.open();
  await pickRange(page, '1Y');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(plot).toHaveAttribute('data-drawn', '0');
});

test('a market read that fails keeps the holding’s own value beside the retry', async ({ page }) => {
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 502, json: { error: 'Synthetic failure.' } }),
  );
  // As a connected source shows it (the sample's own sources have no history of their own to show).
  await page.route('**/api/workspace', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const answer = await (await route.fetch()).json();
    for (const account of answer.accounts) {
      if (account.source?.connectionId?.startsWith('demo:')) account.source.connectionId = 'example:broker';
    }
    await route.fulfill({ json: answer });
  });
  await page.route('**/api/investment-history/derived', route =>
    route.fulfill({
      json: {
        status: 'ok',
        reason: '',
        currency: 'USD',
        series: [
          { date: '2026-10-01', value: '3800.00', quantity: '22' },
          { date: '2026-10-20', value: '5090.80', quantity: '22' },
        ],
      },
    }),
  );
  await openHolding(page, 'AAPL');
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card.getByRole('alert')).toContainText('Synthetic failure.');
  await expect(card.getByRole('alert').getByRole('button')).toBeVisible();
  await expect(card.locator('.holding-history')).toBeVisible();
});

test('comparing asks past a saved miss when tried again, and waits for a history of its own', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let gold = 'fail';
  let bars = 366;
  await page.route('**/api/markets/chart', async route => {
    const { range, symbol } = route.request().postDataJSON();
    if (symbol === 'GC=F' && gold === 'fail') return route.fulfill({ status: 404, json: { error: 'No prices.' } });
    await route.fulfill({ json: { ...prices(symbol === 'GC=F' ? 366 : bars, range), symbol } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE');
  const card = history(page);
  await expect(card.locator('canvas').first()).toBeVisible();
  await card.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: 'Gold', exact: true }).click();
  const again = card.getByRole('button', { name: 'Try again', exact: true });
  await expect(again).toBeVisible();
  gold = 'answer';
  const asked = page.waitForRequest(
    request => request.url().endsWith('/api/markets/chart') && request.postDataJSON().symbol === 'GC=F',
  );
  await again.click();
  expect((await asked).postDataJSON()).toMatchObject({ symbol: 'GC=F', retry: true });
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-compare', 'Gold');
  // A listing with a single bar has nothing to set another against.
  bars = 1;
  await pickRange(page, '6M');
  await expect(card.getByRole('combobox', { name: 'Compare with' })).toBeDisabled();
  bars = 366;
  await pickRange(page, '1M');
  await expect(card.getByRole('combobox', { name: 'Compare with' })).toBeEnabled();
});

test('a renewed answer that takes a chart choice away hands its focus to a choice that stays', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let ranged = true;
  const behind = gate();
  let renewing = false;
  await page.route('**/api/markets/chart', async route => {
    const { range: asked } = route.request().postDataJSON();
    const body = prices(asked === '1m' ? 31 : 366, asked);
    // Every bar with its open, high and low, until the renewed answer leaves one without.
    const points = body.points.map((p, i) => ({
      ...p,
      ...(ranged || i !== 5 ? { open: p.close, high: p.close + 1, low: p.close - 1 } : {}),
    }));
    if (renewing && asked === '1m') await behind.held;
    await route.fulfill({ json: { ...body, points } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE?range=1m');
  const card = history(page);
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await pickRange(page, '1Y');
  await expect(plot).toHaveAttribute('data-bars', '366');
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 40_000;
  });
  ranged = false;
  renewing = true;
  await pickRange(page, '1M');
  await expect(plot).toHaveAttribute('data-bars', '31');
  const candles = card.locator('.price-chart-tools').getByRole('button', { name: 'Candles', exact: true });
  await candles.focus();
  behind.open();
  await expect(candles).toHaveCount(0);
  await expect
    .poll(() => card.locator('.price-chart-tools').evaluate(el => el.contains(document.activeElement)))
    .toBe(true);
});

test('Remove all drawings wins over drawings still being read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await answer(page, {});
  const card = history(page);
  const plot = card.locator('.pro-plot');
  const stored = async () =>
    (await (await page.request.post('/api/markets/drawings', { data: { symbol: 'EXON.DE' } })).json()).drawings;
  await page.goto('/#/markets/EXON.DE');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await card.getByRole('button', { name: 'Drawing tools' }).click();
  const tools = card.getByRole('toolbar', { name: 'Drawing tools' });
  await tools.getByRole('button', { name: 'Trend line', exact: true }).click();
  const box = await settled(plot);
  await page.mouse.move(box.x + box.width * 0.3, box.y + 80);
  await page.mouse.click(box.x + box.width * 0.3, box.y + 80);
  await page.mouse.move(box.x + box.width * 0.6, box.y + 50, { steps: 4 });
  await page.mouse.click(box.x + box.width * 0.6, box.y + 50);
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await expect.poll(async () => (await stored()).length).toBe(1);
  // Another range is drawn with the line at once, and the server's copy read behind it.
  const behind = gate();
  await page.route('**/api/markets/drawings', async route => {
    await behind.held;
    await route.continue().catch(() => {});
  });
  await pickRange(page, '1M');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await expect(plot).toHaveAttribute('data-drawn', '1');
  await tools.getByRole('button', { name: 'Remove all drawings' }).click();
  await expect(plot).toHaveAttribute('data-drawn', '0');
  behind.open();
  await page.unrouteAll();
  await page.waitForTimeout(1200);
  await expect(plot).toHaveAttribute('data-drawn', '0');
  await expect.poll(stored).toEqual([]);
});

test('when volume goes, the focus it had goes to an indicator left, or to Indicators', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let traded = true;
  let renewing = false;
  const behind = gate();
  await page.route('**/api/markets/chart', async route => {
    const { range: asked } = route.request().postDataJSON();
    const body = prices(asked === '1m' ? 31 : 366, asked);
    const points = body.points.map(p => ({ ...p, ...(traded ? { volume: 1000 } : {}) }));
    if (renewing && asked === '1m') await behind.held;
    await route.fulfill({ json: { ...body, points } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE?range=1m');
  const card = history(page);
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await pickRange(page, '1Y');
  await expect(plot).toHaveAttribute('data-bars', '366');
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 40_000;
  });
  traded = false;
  renewing = true;
  await pickRange(page, '1M');
  await expect(plot).toHaveAttribute('data-bars', '31');
  await card.getByRole('button', { name: /Indicators/ }).click();
  const volume = page.locator('.pro-pop button').filter({ has: page.locator('strong', { hasText: /^VOL$/ }) });
  await volume.focus();
  behind.open();
  await expect(volume).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const at = document.activeElement as HTMLElement | null;
        return Boolean(at?.closest('.pro-pop') || at?.classList.contains('pro-trigger'));
      }),
    )
    .toBe(true);
});

test('a choice saved while a chart is renewed still lets the renewed answer in', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let traded = true;
  let renewing = false;
  const behind = gate();
  const renewal = gate();
  // The chart's choices are saved only once the renewal is asked for, so each save lands while that is still out.
  await page.route('**/api/preferences', async route => {
    if (route.request().postData()?.includes('olvos-pro-studies')) await renewal.held;
    await route.continue().catch(() => {});
  });
  await page.route('**/api/markets/chart', async route => {
    const { range: asked } = route.request().postDataJSON();
    const body = prices(asked === '1m' ? 31 : 366, asked);
    const points = body.points.map(p => ({ ...p, ...(traded ? { volume: 1000 } : {}) }));
    if (renewing && asked === '1m') {
      renewal.open();
      await behind.held;
    }
    await route.fulfill({ json: { ...body, points } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON.DE?range=1m');
  const card = history(page);
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await pickRange(page, '1Y');
  await expect(plot).toHaveAttribute('data-bars', '366');
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 40_000;
  });
  traded = false;
  renewing = true;
  await pickRange(page, '1M');
  await expect(plot).toHaveAttribute('data-bars', '31');
  await card.getByRole('button', { name: /Indicators/ }).click();
  const volume = page.locator('.pro-pop button').filter({ has: page.locator('strong', { hasText: /^VOL$/ }) });
  await expect(volume).toHaveCount(1);
  // Another indicator is chosen meanwhile, and saved with the person's choices.
  const saved = page.waitForResponse(
    response => response.url().endsWith('/api/preferences') && /\\"MA\\"/.test(response.request().postData() ?? ''),
  );
  await page
    .locator('.pro-pop button')
    .filter({ has: page.locator('strong', { hasText: /^MA$/ }) })
    .click();
  await saved;
  // The page marks a choice as sent only once the save is fully through.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-unsaved'))).toBeNull();
  behind.open();
  await expect(volume).toHaveCount(0);
});

test('going back to a range read earlier keeps the newer price another range brought', async ({ page }) => {
  // The 1Y answer is read first, at 10:00 and €110; the 1M answer later, at 15:00 and €112.
  await page.route('**/api/markets/chart', async route => {
    const { range } = route.request().postDataJSON();
    const base = prices(DAYS[range] ?? 366, range);
    const later =
      range === '1m' ? { price: 112, at: '2026-10-20T15:00:00.000Z', fetchedAt: '2026-10-20T15:00:00.000Z' } : {};
    await route.fulfill({ json: { ...base, ...later } }).catch(() => {});
  });
  await page.goto('/#/markets/EXON?currency=EUR');
  await expect(quote(page)).toContainText('€110.00');
  await pickRange(page, '1M');
  await expect(quote(page)).toContainText('€112.00');
  await pickRange(page, '1Y');
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(quote(page)).toContainText('€112.00');
});

test('a listing whose prices can’t be read keeps its name, the day’s quote and Watch', async ({ page }) => {
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 502, json: { error: 'Synthetic failure.' } }),
  );
  await page.route('**/api/markets/spark', route =>
    route.fulfill({
      json: {
        online: true,
        quotes: {
          QUOTED: {
            symbol: 'QUOTED',
            name: 'Quoted Example Inc',
            kind: 'Stock',
            currency: 'USD',
            price: 107,
            previous: 100,
            at: '2026-10-20T20:00:00.000Z',
            date: '2026-10-20',
            closes: [100, 107],
            fetchedAt: '2026-10-20T20:05:00.000Z',
            stale: false,
          },
        },
      },
    }),
  );
  await page.goto('/#/markets/QUOTED');
  const head = page.getByRole('group', { name: 'Price', exact: true });
  await expect(page.getByRole('heading', { name: 'Quoted Example Inc' })).toBeVisible();
  await expect(head.locator('.listing-price')).toContainText('107');
  await expect(page.getByRole('button', { name: 'Watch', exact: true })).toBeVisible();
  // The history still says it couldn't be read, with another try one press away.
  await expect(history(page).getByRole('button', { name: /Try again/ })).toBeVisible();
});

test('Back from a chart in full screen closes full screen and keeps the listing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  await page.goto('/#/markets/EXON.DE');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  await expect(card.locator('.pro-plot')).toHaveAttribute('data-ready', 'true');
  await card.getByRole('button', { name: /^Chart tools/ }).click();
  await page
    .getByRole('dialog', { name: 'Chart tools' })
    .getByRole('button', { name: 'Full screen', exact: true })
    .click();
  const leave = page.getByRole('button', { name: 'Leave full screen', exact: true });
  await expect(leave).toBeVisible();
  // The page's heading is out of sight: the chart names the listing itself.
  await expect(page.locator('.pro-full-name')).toContainText('EXON.DE');
  await page.goBack();
  await expect(leave).toHaveCount(0);
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE$/);
  // Left with its own button, full screen takes its step in the history with it: Back then leaves the listing.
  await card.getByRole('button', { name: /^Chart tools/ }).click();
  await page
    .getByRole('dialog', { name: 'Chart tools' })
    .getByRole('button', { name: 'Full screen', exact: true })
    .click();
  await leave.click();
  await expect(leave).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Boolean(window.history.state?.chartFull))).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/#\/markets$/);
});

test('a finger swiped up on a listing’s chart scrolls the page; across it, the chart keeps the drag', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'touches are sent through Chromium’s own protocol');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  const plot = page.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (from: [number, number], to: [number, number]) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1] }] });
    for (let i = 1; i <= 8; i++) {
      const [x, y] = [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const before = await page.evaluate(() => window.scrollY);
  await swipe([cx, cy + 60], [cx + 4, cy - 100]);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 40);
  // A swipe coasts on after the finger lifts, slower and slower: the page is still once it hasn't moved for a while.
  await page.evaluate(async () => {
    for (let y = -1, same = 0; same < 6; y = window.scrollY) {
      await new Promise(done => setTimeout(done, 100));
      same = window.scrollY === y ? same + 1 : 0;
    }
  });
  // Where the chart is now that the page has moved.
  const now = (await plot.boundingBox())!;
  const drawn = await plot.screenshot();
  const [nx, ny] = [now.x + now.width / 2, now.y + now.height / 2];
  await swipe([nx + 100, ny], [nx - 100, ny + 4]);
  await page.waitForTimeout(300);
  // The chart stays where it was on screen (the page may re-anchor when the reading above it changes).
  expect(Math.abs((await plot.boundingBox())!.y - now.y)).toBeLessThan(10);
  expect(drawn.equals(await plot.screenshot()), 'the chart moved with the finger').toBe(false);
});
