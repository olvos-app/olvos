// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A listing's page: its quote and move of the day beside the chart.
import { expect, type Page, test } from './clock';
import { chartIndicators, choose as pickChoice } from './controls';
import { fitsWidth } from './setup';

/** On a phone a listing's financials and news are a section of their own: open it there. */
async function listingMore(page: Page) {
  await expect(page.getByRole('heading', { name: 'Price history' })).toBeVisible();
  const sections = page.getByRole('group', { name: 'Listing sections' });
  if (await sections.isVisible()) await sections.getByRole('button', { name: 'Financials and news' }).click();
}

/** A day's quote as the server answers it: made-up figures, euros, the suite's day unless told otherwise. */
const feed = (symbol: string, over: Record<string, unknown> = {}) => ({
  symbol,
  name: null,
  kind: null,
  currency: 'EUR',
  price: 107,
  previous: 100,
  at: '2026-10-20T15:15:00.000Z',
  date: '2026-10-20',
  session: { day: '2026-10-20', ends: '2026-10-20T20:00:00.000Z' },
  closes: [100, 107],
  fetchedAt: '2026-10-20T15:15:00.000Z',
  stale: false,
  ...over,
});

/** Holds every answer of the day's feed until let go, then gives `answer`. */
async function heldFeed(page: Page, answer: () => unknown) {
  let open = () => {};
  const held = new Promise<void>(resolve => (open = resolve));
  await page.route('**/api/markets/spark', async route => {
    await held;
    await route.fulfill({ json: { quotes: { SMPL: answer() }, online: true } }).catch(() => {});
  });
  return () => open();
}

test('a share’s page: today’s move, intraday prices, financials, headlines and similar listings', async ({ page }) => {
  await page.goto('/#/markets/SMPL');
  // The whole quote from the day's feed (107 against 100, in euros, on the session's day), not the chart's 130.
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  const move = quote.locator('.listing-move');
  await expect(quote).toHaveAttribute('data-feed', 'used');
  await expect(quote.locator('.listing-price')).toHaveText('€107.00');
  await expect(quote.locator('.listing-at')).toHaveText('Oct 20');
  await expect(move).toHaveText('+€7.00 (+7.0%) today');
  // Within the day the change is measured from the previous close (99 in the fixture), not the first price, to the
  // price the card shows (107).
  await pickChoice(page, 'Range', '1D');
  await expect(page).toHaveURL(/range=1d/);
  await expect(page.locator('.range-change')).toContainText('Change, 1D');
  await expect(page.locator('.range-change')).toContainText('+€8.00');
  // Today's move belongs to the quote, so it stays whatever range the chart shows.
  await expect(move).toHaveText('+€7.00 (+7.0%) today');
  await expect(quote.locator('.listing-price')).toHaveText('€107.00');
  await page.getByRole('button', { name: 'What is Price history figures?', exact: true }).click();
  await expect(page.getByText(/Five-minute prices in EUR\./)).toBeVisible();
  await page.keyboard.press('Escape');

  await listingMore(page);
  const financials = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Financials' }) });
  const chart = financials.getByRole('group', { name: 'Revenue, net income and free cash flow, Yearly' });
  await expect(chart).toBeVisible();
  const reading = financials.locator('.financial-reading');
  await expect(reading).toContainText('2025');
  const periods = chart.getByRole('button');
  await periods.first().hover();
  await expect(reading).not.toContainText('2025');
  await expect(reading).toContainText('Revenue');
  await periods.last().focus();
  await expect(reading).toContainText('2025');
  const rows = financials.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText('2025');
  await expect(rows.nth(1)).toContainText('12.0%');
  await expect(rows.nth(3)).toContainText('-6.3%');

  const news = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'In the news' }) });
  const headline = news.getByRole('link', { name: 'Sample Shares opens a new example plant' });
  await expect(headline).toHaveAttribute('href', 'https://example.com/news/plant');
  await expect(headline).toHaveAttribute('target', '_blank');
  await expect(headline).toHaveAttribute('rel', /noreferrer/);
  await expect(news.getByRole('link')).toHaveCount(1);

  const similar = page.getByRole('list', { name: 'People also look at' });
  await expect(similar.getByRole('listitem')).toHaveCount(1);
  await similar.getByRole('button', { name: /EXON\.DE/ }).click();
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE/);
  await expect(page.getByRole('heading', { name: 'Financials' })).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a listing’s first phone screen reaches its chart, in the ${colorScheme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/#/markets/EXON.DE');
    // The listing is the heading; the generic one is not repeated above it.
    await expect(page.getByRole('heading', { name: 'Example Overnight Rate ETF', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Markets', level: 1 })).toHaveCount(0);
    const quote = page.getByRole('group', { name: 'Price', exact: true });
    await expect(quote.locator('.listing-at')).not.toBeEmpty();
    await expect(page.getByRole('button', { name: 'Watch', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add to my holdings' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Find an asset' })).toBeVisible();
    const plot = page.locator('.pro-plot');
    await expect(plot).toHaveAttribute('data-ready', 'true');
    const tabs = await page.getByRole('navigation', { name: 'Quick navigation' }).boundingBox();
    const bottom = tabs?.y ?? 844;
    // The dated quote, the range and its change are on the first screen, and the top of the plot above the tab bar.
    for (const shown of [
      quote,
      page.getByRole('group', { name: 'Range', exact: true }),
      page.locator('.range-change'),
    ]) {
      const box = (await shown.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(bottom);
    }
    expect((await plot.boundingBox())!.y + 80).toBeLessThanOrEqual(bottom);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('on a desk the quote sits beside the listing, and the chart’s tools stay one row over a tall plot', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/markets/EXON.DE');
  const name = (await page.getByRole('heading', { name: 'Example Overnight Rate ETF', level: 1 }).boundingBox())!;
  const quote = (await page.getByRole('group', { name: 'Price', exact: true }).boundingBox())!;
  expect(quote.x).toBeGreaterThanOrEqual(name.x + name.width);
  expect(quote.y).toBeLessThan(name.y + name.height);
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  await expect(card.getByRole('button', { name: /^Chart tools/ })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Log scale' })).toBeVisible();
  // Every tool shown is on one row.
  const rows = await card.locator('.price-chart-tools').evaluate(row => {
    const shown = [...row.querySelectorAll<HTMLElement>('button, [role="group"]')].filter(
      el => el.getClientRects().length,
    );
    const tops = shown.map(el => el.getBoundingClientRect()).map(r => r.top + r.height / 2);
    return { count: shown.length, spread: Math.max(...tops) - Math.min(...tops) };
  });
  expect(rows.count).toBeGreaterThan(4);
  expect(rows.spread).toBeLessThanOrEqual(8);
  const plot = card.locator('.pro-plot');
  await expect(plot).toHaveAttribute('data-ready', 'true');
  expect((await plot.boundingBox())!.height).toBeGreaterThanOrEqual(400);
});

test('a day’s quote in another currency is not mixed in: the chart’s own price shows, with no move', async ({
  page,
}) => {
  const release = await heldFeed(page, () => feed('SMPL', { currency: 'USD' }));
  await page.goto('/#/markets/SMPL');
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  // The chart's own quote first, while the feed is still on its way.
  await expect(quote).toHaveAttribute('data-feed', 'waiting');
  await expect(quote.locator('.listing-price')).toHaveText('€130.00');
  await expect(quote.locator('.listing-at')).toHaveText('Oct 20');
  await expect(quote.locator('.listing-move')).toHaveCount(0);
  const read = page.waitForResponse('**/api/markets/spark');
  release();
  await read;
  // The feed has been read and set aside as another currency's: nothing of it shows.
  await expect(quote).toHaveAttribute('data-feed', 'other');
  await expect(quote.locator('.listing-price')).toHaveText('€130.00');
  await expect(quote.locator('.listing-move')).toHaveCount(0);
  await expect(quote).not.toContainText('$');
});

test('a feed quote in the listing’s currency is used, and an older one never replaces the chart’s newer price', async ({
  page,
}) => {
  let answer = feed('SMPL');
  const release = await heldFeed(page, () => answer);
  await page.goto('/#/markets/SMPL');
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  await expect(quote).toHaveAttribute('data-feed', 'waiting');
  await expect(quote.locator('.listing-price')).toHaveText('€130.00');
  release();
  // The positive control: the same feed, in euros and newer, gives the card its whole quote.
  await expect(quote).toHaveAttribute('data-feed', 'used');
  await expect(quote.locator('.listing-price')).toHaveText('€107.00');
  await expect(quote.locator('.listing-move')).toHaveText('+€7.00 (+7.0%) today');
  // From the day before the chart's own price: the chart's stays, with no move.
  answer = feed('SMPL', { price: 90, previous: 80, at: '2026-10-19T15:00:00.000Z', date: '2026-10-19' });
  await page.reload();
  await expect(quote).toHaveAttribute('data-feed', 'older');
  await expect(quote.locator('.listing-price')).toHaveText('€130.00');
  await expect(quote.locator('.listing-at')).toHaveText('Oct 20');
  await expect(quote.locator('.listing-move')).toHaveCount(0);
});

test('a move whose session is over is dated once, above it, and none shows without a reported close', async ({
  page,
}) => {
  // A session that ended at 08:00 on the suite's day, which is now past noon.
  const ended = { day: '2026-10-20', starts: '2026-10-20T01:00:00.000Z', ends: '2026-10-20T08:00:00.000Z' };
  let quote = feed('SMPL', { session: ended, at: '2026-10-20T08:00:00.000Z' });
  await page.route('**/api/markets/spark', route => route.fulfill({ json: { quotes: { SMPL: quote }, online: true } }));
  await page.goto('/#/markets/SMPL');
  const card = page.getByRole('group', { name: 'Price', exact: true });
  await expect(card).toHaveAttribute('data-feed', 'used');
  await expect(card.locator('.listing-move')).toHaveText('+€7.00 (+7.0%) from the previous close');
  await expect(card.locator('.listing-at')).toHaveText('Oct 20');
  quote = feed('SMPL', { previous: null });
  await page.reload();
  await expect(card).toHaveAttribute('data-feed', 'used');
  await expect(card.locator('.listing-price')).toHaveText('€107.00');
  await expect(card.locator('.listing-move')).toHaveCount(0);
});

test('a page left open stops saying today once the session ends', async ({ page }) => {
  await page.goto('/');
  // A session ending four seconds from the page's own now (the suite's day, past noon).
  const now = await page.evaluate(() => Date.now());
  const session = {
    day: '2026-10-20',
    starts: new Date(now - 3_600_000).toISOString(),
    ends: new Date(now + 4_000).toISOString(),
  };
  const quote = feed('SMPL', { session, at: new Date(now - 60_000).toISOString() });
  await page.route('**/api/markets/spark', route => route.fulfill({ json: { quotes: { SMPL: quote }, online: true } }));
  await page.goto('/#/markets/SMPL');
  const card = page.getByRole('group', { name: 'Price', exact: true });
  await expect(card.locator('.listing-move')).toHaveText('+€7.00 (+7.0%) today');
  // Nothing else changes on the page: only the session's end draws the card again.
  await expect(card.locator('.listing-move')).toHaveText('+€7.00 (+7.0%) from the previous close', { timeout: 10_000 });
});

test('the day’s quote is asked for the listing the address resolved to', async ({ page }) => {
  const asked: string[][] = [];
  await page.route('**/api/markets/chart', async route => {
    const query = route.request().postDataJSON();
    const real = await (await route.fetch({ postData: JSON.stringify({ ...query, symbol: 'SMPL' }) })).json();
    await route.fulfill({ json: { ...real, symbol: 'SMPLX.L', name: 'Sample Shares London' } });
  });
  await page.route('**/api/markets/spark', route => {
    const symbols: string[] = route.request().postDataJSON().symbols;
    asked.push(symbols);
    return route.fulfill({
      json: { quotes: Object.fromEntries(symbols.map(s => [s, s === 'SMPLX.L' ? feed(s) : null])), online: true },
    });
  });
  await page.goto('/#/markets/SMPLX');
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  await expect(quote.locator('.listing-move')).toHaveText('+€7.00 (+7.0%) today');
  expect(asked.flat()).toContain('SMPLX.L');
  expect(asked.flat()).not.toContain('SMPLX');
});

test('a coin’s live price shows a day’s move only when the previous close is from the session it is in', async ({
  page,
}) => {
  const tick = { price: 110, at: '2026-10-20T12:00:00.000Z' };
  await page.route(
    url => url.pathname.endsWith('/api/markets/live'),
    route =>
      route.fulfill({
        headers: { 'Content-Type': 'text/event-stream' },
        body: `event: price\ndata: ${JSON.stringify(tick)}\n\n`,
      }),
  );
  // The day before, with its own previous close: older than the chart's price, and of another session.
  let answer = feed('EXCN-EUR', {
    price: 90,
    previous: 80,
    at: '2026-10-19T15:00:00.000Z',
    date: '2026-10-19',
    session: { day: '2026-10-19', starts: '2026-10-19T00:00:00.000Z', ends: '2026-10-19T23:59:00.000Z' },
  });
  await page.route('**/api/markets/spark', route =>
    route.fulfill({ json: { quotes: { 'EXCN-EUR': answer }, online: true } }),
  );
  await page.goto('/#/markets/EXCN-EUR');
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  await expect(quote).toContainText('Live');
  await expect(quote.locator('.listing-price')).toHaveText('€110.00');
  await expect(quote.locator('.listing-move')).toHaveCount(0);
  // Today's session, with the live price inside it: its move from that session's previous close.
  answer = feed('EXCN-EUR', {
    price: 105,
    previous: 100,
    at: '2026-10-20T11:00:00.000Z',
    session: { day: '2026-10-20', starts: '2026-10-20T00:00:00.000Z', ends: '2026-10-20T23:59:00.000Z' },
  });
  await page.reload();
  await expect(quote.locator('.listing-price')).toHaveText('€110.00');
  await expect(quote.locator('.listing-move')).toHaveText('+€10.00 (+10.0%) today');
});

test('a coin’s older live price never replaces a newer one, and a stream gone quiet stops passing for live', async ({
  page,
}) => {
  await page.clock.install();
  let at = '2026-10-20T10:00:00.000Z';
  let answered = false;
  await page.route(
    url => url.pathname.endsWith('/api/markets/live'),
    route => {
      // One price, then a connection that says nothing more.
      if (answered) return;
      answered = true;
      return route.fulfill({
        headers: { 'Content-Type': 'text/event-stream' },
        body: `event: price\ndata: ${JSON.stringify({ price: 110, at })}\n\n`,
      });
    },
  );
  await page.route('**/api/markets/spark', route =>
    route.fulfill({
      json: {
        quotes: { 'EXCN-EUR': feed('EXCN-EUR', { price: 105, at: '2026-10-20T11:00:00.000Z' }) },
        online: true,
      },
    }),
  );
  const told = page.waitForResponse('**/api/markets/live*');
  await page.goto('/#/markets/EXCN-EUR');
  await told;
  const quote = page.getByRole('group', { name: 'Price', exact: true });
  await expect(quote).toHaveAttribute('data-feed', 'used');
  await expect(quote.locator('.listing-price')).toHaveText('€105.00');
  await expect(quote).not.toContainText('Live');
  // One newer than the feed is used, until the stream has said nothing for a minute.
  at = '2026-10-20T12:00:00.000Z';
  answered = false;
  await page.reload();
  await expect(quote).toContainText('Live');
  await expect(quote.locator('.listing-price')).toHaveText('€110.00');
  await page.clock.fastForward(61_000);
  await expect(quote).not.toContainText('Live');
  await expect(quote.locator('.listing-price')).toHaveText('€105.00');
});

// One date for the quote, above the price, whatever state it is in; the move beside it says only what it is measured
// from. A saved older price says so with its own day, and a quote with no day says none rather than borrowing today.
for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`the quote's day is said once in every state, at ${width} px`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    let chart: Record<string, unknown> = {};
    let quote: unknown = null;
    await page.route('**/api/markets/chart', async route => {
      const real = await (await route.fetch()).json();
      await route.fulfill({ json: { ...real, ...chart } });
    });
    await page.route('**/api/markets/spark', route =>
      route.fulfill({ json: { quotes: { SMPL: quote }, online: true } }),
    );
    const card = page.getByRole('group', { name: 'Price', exact: true });
    const once = async (day: string) =>
      expect(((await card.innerText()).match(new RegExp(day, 'g')) ?? []).length).toBe(1);
    const ended = { day: '2026-10-20', starts: '2026-10-20T01:00:00.000Z', ends: '2026-10-20T08:00:00.000Z' };
    for (const [state, setChart, setQuote, at, move] of [
      ['today', {}, feed('SMPL'), 'Oct 20', '+€7.00 (+7.0%) today'],
      [
        'session over',
        {},
        feed('SMPL', { session: ended, at: '2026-10-20T08:00:00.000Z' }),
        'Oct 20',
        '+€7.00 (+7.0%) from the previous close',
      ],
      [
        'saved older price',
        {},
        feed('SMPL', { stale: true, date: '2026-10-16', at: '2026-10-20T16:00:00.000Z', session: null }),
        'Saved price, Oct 16',
        '+€7.00 (+7.0%) from the previous close',
      ],
      ['chart price only', {}, null, 'Oct 20', null],
      ['no day stated', { date: null, at: null }, null, 'Day not stated', null],
    ] as const) {
      chart = setChart;
      quote = setQuote;
      await page.goto('/#/markets/SMPL');
      await page.reload();
      await expect(card, state).toHaveAttribute('data-feed', setQuote ? 'used' : 'none');
      await expect(card.locator('.listing-at'), state).toHaveText(at);
      if (move) await expect(card.locator('.listing-move'), state).toHaveText(move);
      else await expect(card.locator('.listing-move'), state).toHaveCount(0);
      if (at !== 'Day not stated') await once(at.replace('Saved price, ', ''));
      expect(await fitsWidth(page), state).toBeTruthy();
    }
  });
}

test.describe('a reader far ahead of the market', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' });
  test('the quote keeps the market’s day, not the reader’s', async ({ page }) => {
    await page.route('**/api/markets/spark', route =>
      route.fulfill({ json: { quotes: { SMPL: feed('SMPL') }, online: true } }),
    );
    await page.goto('/#/markets/SMPL');
    const card = page.getByRole('group', { name: 'Price', exact: true });
    await expect(card).toHaveAttribute('data-feed', 'used');
    // 15:15 UTC on Oct 20 is already Oct 21 here; the quote is still the market's Oct 20.
    await expect(card.locator('.listing-at')).toHaveText('Oct 20');
  });
});

test('a listing’s chart compares with another listing as change since the first day, and shows moving averages', async ({
  page,
}) => {
  await page.goto('/#/markets/SMPL');
  const history = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  const plot = history.locator('.price-chart-plot');
  await expect(plot).toHaveAttribute('data-bars', '30');
  await chartIndicators(history);
  await page.getByRole('button', { name: /Moving averages/ }).click();
  await page.getByRole('textbox', { name: 'Periods for MA', exact: true }).fill('20');
  await page.keyboard.press('Escape');
  await expect(plot).toHaveAttribute('data-periods', 'MA:20');
  const compare = history.getByRole('combobox', { name: 'Compare with' });
  const choose = async (label: string) => {
    await compare.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  await choose('Gold');
  const summary = history.locator('.price-chart-summary');
  await expect(summary).toContainText(' and Gold, ');
  await expect(plot).toHaveAttribute('data-compare', 'Gold');
  await expect(history.locator('.price-chart-read')).toContainText(/Gold\s*[+−]\d+[.,]\d\d%/);
  await choose('S&P 500');
  await expect(history).toContainText('No prices to compare with right now.');
  await choose('Nothing');
  await expect(summary).not.toContainText(' and ');

  // Gold's history is long enough for 50- and 200-day averages.
  await page.goto('/#/markets/GC%3DF');
  const gold = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Price history' }) });
  await chartIndicators(gold);
  await page.getByRole('textbox', { name: 'Periods for MA', exact: true }).fill('50, 200');
  await page.keyboard.press('Escape');
  await expect(gold.locator('.price-chart-plot')).toHaveAttribute('data-periods', 'MA:50/200');
  await gold.getByRole('combobox', { name: 'Compare with' }).click();
  await expect(page.getByRole('option', { name: 'Gold', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
});
