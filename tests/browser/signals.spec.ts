// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signals: a listing's readings and analysts, and the view across what you follow.
import { expect, test } from './clock';
import { amounts } from './controls';

const SIGNALS = {
  symbol: 'SMPL',
  currency: 'EUR',
  asOf: '2026-10-19',
  days: 1258,
  stale: false,
  signals: {
    trend200: {
      available: true,
      side: 'above',
      distance: 6.4,
      since: '2026-08-03',
      settled: true,
      record: { cases: 5, after: 'quarter', enough: true, higher: 4, average: 7.2 },
    },
    trend50: {
      available: true,
      side: 'below',
      distance: -2.1,
      since: '2026-10-12',
      settled: true,
      record: { cases: 2, after: 'month', enough: false },
    },
    cross: {
      available: true,
      side: 'above',
      distance: 3.3,
      since: '2026-02-10',
      record: { cases: 3, after: 'quarter', enough: true, higher: 2, average: 4.1 },
    },
    drawdown: {
      available: true,
      below: -12.5,
      high: '2026-07-21',
      depth: 10,
      range: { low: 80, high: 120, close: 105 },
      record: { cases: 3, after: 'quarter', enough: true, higher: 1, average: -1.8 },
    },
    swings: { available: true, now: 31.5, usual: 18.2, level: 'unsettled' },
    volume: { available: true, ratio: 1.8, level: 'busy', price: 'down' },
    strength: {
      available: true,
      value: 24,
      run: 'weak',
      since: '2026-10-14',
      record: { cases: 6, after: 'month', enough: true, higher: 4, average: 2.3 },
    },
    pace: { available: true, move: -8.4, lean: 'down', rank: 6 },
  },
  reading: {
    available: true,
    label: 'buy',
    score: 0.33,
    buy: 4,
    sell: 2,
    neutral: 0,
    votes: [
      { id: 'trend200', vote: 'buy' },
      { id: 'trend50', vote: 'sell' },
      { id: 'cross', vote: 'buy' },
      { id: 'trend20', vote: 'buy' },
      { id: 'strength', vote: 'buy' },
      { id: 'pace', vote: 'sell' },
    ],
  },
  chart: {
    dates: Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 7, 21 + i)).toISOString().slice(0, 10)),
    close: Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 6) * 8),
    average50: Array.from({ length: 60 }, (_, i) => (i < 10 ? null : 101 + i * 0.05)),
    average200: Array.from({ length: 60 }, () => 98),
  },
};

test('analysts’ targets all above the price: the price is drawn where it is, not on the lowest target', async ({
  page,
}) => {
  await page.route('**/api/markets/signals', route => route.fulfill({ json: SIGNALS }));
  await page.route('**/api/markets/facts', async route => {
    const response = await route.fetch();
    const body = await response.json();
    // The last close is 105: half way from it to the highest target is the lowest one.
    const analysts = { ...body.data.analysts, targetLow: '205', targetMean: '255', targetHigh: '305' };
    await route.fulfill({ response, json: { ...body, data: { ...body.data, analysts } } });
  });
  await page.goto('/#/markets/SMPL');
  const targets = page.getByRole('region', { name: 'Analysts' }).locator('.analyst-targets');
  await expect(targets).toContainText('Targets €205.00 to €305.00');
  const spot = (kind: string) =>
    targets.locator(`.year-range-track ${kind}`).evaluate(e => {
      const track = e.parentElement!.getBoundingClientRect();
      return (e.getBoundingClientRect().left - track.left) / track.width;
    });
  expect(await spot('.range-band')).toBeCloseTo(0.5, 1);
  expect(await spot('.now')).toBeLessThan(0.05);
});

test('read from right to left, markers of one value share one place, and the ends stay on the track', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'ar'));
  await page.route('**/api/markets/signals', route => route.fulfill({ json: SIGNALS }));
  await page.route('**/api/markets/facts', async route => {
    const response = await route.fetch();
    const body = await response.json();
    // The last close is 105: the same as the mean target, and the lowest of the range.
    const analysts = { ...body.data.analysts, targetLow: '105', targetMean: '105', targetHigh: '305' };
    await route.fulfill({ response, json: { ...body, data: { ...body.data, analysts } } });
  });
  await page.goto('/#/markets/SMPL');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const track = page.locator('.analyst-targets .year-range-track');
  await expect(track).toBeVisible();
  const middle = (kind: string) =>
    track.locator(kind).evaluate(e => {
      const box = e.getBoundingClientRect();
      return box.left + box.width / 2 - e.parentElement!.getBoundingClientRect().right;
    });
  expect(Math.abs(await middle('.now'))).toBeLessThan(1);
  expect(Math.abs(await middle('.mean'))).toBeLessThan(1);
});

test('signals for a listing: the analysts’ dial, the year’s chart, and a tile per indicator with its record, never a verdict', async ({
  page,
}) => {
  // The figures are worked out on the server (tests/shared/markets/signals.test.mjs); here, how they're shown.
  await page.route('**/api/markets/signals', route => route.fulfill({ json: SIGNALS }));
  // The analysts' breakdown comes with the listing's facts (the test server's sample has 14 analysts, a buy).
  await page.route('**/api/markets/facts', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const analysts = {
      ...body.data.analysts,
      count: 12,
      views: { strongBuy: 4, buy: 6, hold: 3, sell: 1, strongSell: 0 },
    };
    await route.fulfill({
      response,
      json: {
        ...body,
        fetchedAt: '2026-10-19T08:00:00.000Z',
        stale: false,
        online: true,
        data: { ...body.data, analysts },
      },
    });
  });
  await page.goto('/#/markets/SMPL');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals', exact: true }) });
  await expect(card).toContainText('From 1258 daily closes up to Oct 19');
  // The readings themselves, with no buy or sell verdict of the app's own.
  await expect(card.getByRole('region', { name: 'Technical reading' })).toHaveCount(0);
  await expect(card.locator('.chip.vote')).toHaveCount(0);
  await expect(card.locator('.signal-tile').first()).toBeVisible();
  const analysts = card.getByRole('region', { name: 'Analysts' });
  // The breakdown counts fourteen ratings, the number the reading is said to be from.
  await expect(analysts.getByRole('img', { name: 'Analysts: Buy, from 14 of them.' })).toBeVisible();
  await expect(
    analysts.getByRole('list', { name: '4 strong buy, 6 buy, 3 hold, 1 sell, 0 strong sell' }),
  ).toContainText('10 Buy');
  await expect(analysts).toContainText('Average target €125.00');
  // Price targets are drawn here, so the facts card doesn't repeat the survey.
  await expect(
    analysts.getByRole('img', { name: /^Price targets from .+ to .+, average €125\.00, last close .+/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Key facts', exact: true }).getByText('Analyst views', { exact: true }),
  ).toHaveCount(0);
  // A recent survey's day waits behind the tip; an old one is said outright (below).
  await analysts.getByRole('button', { name: 'What is Analysts?' }).click();
  await expect(page.locator('.info-pop')).toContainText('As reported Oct 19');
  await page.keyboard.press('Escape');
  await expect(analysts).not.toContainText('may be out of date');
  const chart = card.getByRole('region', { name: 'The last year, with its averages' });
  await expect(chart).toContainText('50-day average');
  await expect(chart).toContainText('200-day average');
  const tile = (title: string) => card.locator('.signal-tile').filter({ has: page.getByText(title, { exact: true }) });
  await expect(card.locator('.signal-tile')).toHaveCount(8);
  await expect(tile('Price vs 200-day average')).toContainText('6.4%');
  await expect(tile('Price vs 200-day average')).toContainText('above its 200-day average, since Aug 3');
  await expect(tile('Price vs 200-day average')).toContainText(
    'Higher three months later in 4 of 5 earlier times, average +7.2%',
  );
  await expect(tile('Price vs 50-day average')).toContainText(
    'Only 2 earlier times with a month of prices after them: too few to say',
  );
  await expect(tile('50-day vs 200-day average')).toContainText(
    'the 50-day average is above the 200-day one, since Feb 10',
  );
  await expect(tile('Recent run')).toContainText('a weak run: the last 14 moves were mostly losses, since Oct 14');
  await expect(tile('Recent run').getByRole('img')).toHaveAccessibleName(/^24 on a scale from 0 .* to 100/);
  await expect(tile('The last month')).toContainText('-8.4%');
  await expect(tile('The last month')).toContainText('6% of its month-long moves of the last year were lower');
  await expect(tile('In the year’s range')).toContainText('-12.5%');
  await expect(tile('In the year’s range')).toContainText(
    'Earlier falls of 10% from a year’s high: Higher three months later in 1 of 3 earlier times, average -1.8%',
  );
  await expect(tile('In the year’s range').getByRole('img')).toHaveAccessibleName(
    'The last close, €105.00, between the year’s lowest close, €80.00, and its highest, €120.00',
  );
  await expect(tile('Swings')).toContainText('a year at the last month’s pace: more than its usual 18.2%');
  await expect(tile('Trading')).toContainText('1.8× usual');
  await expect(tile('Trading')).toContainText('traded far more than usual, on a falling price');
  await card.getByRole('button', { name: 'What is Signals figures?' }).click();
  await expect(page.getByText(/The analysts’ view is theirs, passed on as given/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toContainText('Not financial advice.');
});

test('the analysts’ needle sits in the step its label names, and hidden amounts stay hidden on the card', async ({
  page,
}) => {
  // Three buys and one sell of four votes score 0.5: a strong buy, at the very edge of that step.
  const reading = {
    available: true,
    label: 'strongBuy',
    score: 0.5,
    buy: 3,
    sell: 1,
    neutral: 0,
    votes: SIGNALS.reading.votes.slice(0, 4),
  };
  await page.route('**/api/markets/signals', route => route.fulfill({ json: { ...SIGNALS, reading } }));
  // The analysts' own word is "buy" although their counts barely lean that way: the needle follows the word's step.
  await page.route('**/api/markets/facts', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const analysts = {
      ...body.data.analysts,
      view: 'buy',
      views: { strongBuy: 1, buy: 4, hold: 6, sell: 3, strongSell: 1 },
    };
    // The survey is an old one the provider couldn't refresh.
    await route.fulfill({
      response,
      json: {
        ...body,
        fetchedAt: '2026-09-01T08:00:00.000Z',
        stale: true,
        online: true,
        data: { ...body.data, analysts },
      },
    });
  });
  await page.goto('/#/markets/SMPL');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals', exact: true }) });
  // The dial runs from x=10 (far left) to x=110 (far right); its fifths meet at 36° steps. The strong-buy fifth lies
  // right of x≈90.7 (for a needle 38 long), the buy fifth between x≈71.7 and x≈90.7.
  const needle = async (name: string) =>
    Number(await card.getByRole('region', { name }).locator('.dial-needle').getAttribute('x2'));
  // The server's rule count is not drawn: only the analysts' own view has a dial.
  await expect(card.locator('.signal-dial')).toHaveCount(1);
  await expect(card.getByRole('region', { name: 'Analysts' }).locator('.reading-step')).toHaveText('Buy');
  await expect(card.getByRole('region', { name: 'Analysts' })).toContainText('as reported Sep 1: may be out of date');
  await expect(card.getByRole('img', { name: /^Analysts: .*, from 15 of them\.$/ })).toBeVisible();
  const analysts = await needle('Analysts');
  expect(analysts).toBeGreaterThan(71.7);
  expect(analysts).toBeLessThan(90.7);
  // With amounts hidden, the card shows no money: not the target, not the year's range, not in the drawing's words.
  await expect(card).toContainText('€125.00');
  await amounts(page, 'Hide');
  // The app's mask keeps the currency sign and hides every digit.
  await expect(card).not.toContainText(/€\s?\d/);
  await expect(card).toContainText('Average target €•••••');
  await expect(card.getByRole('img', { name: /^Price targets from/ })).not.toHaveAccessibleName(/€\s?\d/);
  await expect(
    card.locator('.signal-tile').filter({ hasText: 'In the year’s range' }).getByRole('img'),
  ).not.toHaveAccessibleName(/€\s?\d/);
  await expect(card).toContainText('6.4%');
  await amounts(page, 'Show');
});

test('signals without a reading, analysts or a chart still show their tiles; nothing is drawn from nothing', async ({
  page,
}) => {
  // An older answer shape (no reading, chart or cross), for a listing nobody covers.
  const { reading: _reading, chart: _chart, ...older } = SIGNALS;
  const { cross: _cross, ...signals } = older.signals;
  await page.route('**/api/markets/signals', route => route.fulfill({ json: { ...older, signals } }));
  await page.route('**/api/markets/facts', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, data: { ...body.data, analysts: null } } });
  });
  await page.goto('/#/markets/SMPL');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals', exact: true }) });
  await expect(card.locator('.signal-tile')).toHaveCount(7);
  await expect(card.locator('.signal-dial')).toHaveCount(0);
  await expect(card.getByRole('region', { name: 'The last year, with its averages' })).toHaveCount(0);
  await expect(card.locator('.chip.vote')).toHaveCount(0);
});

test('a listing without recent daily prices shows no signals at all', async ({ page }) => {
  await page.route('**/api/markets/signals', route =>
    route.fulfill({ json: { symbol: null, currency: null, asOf: null, days: 0, stale: true, signals: null } }),
  );
  await page.goto('/#/markets/SMPL');
  await expect(page.getByRole('heading', { name: 'Key facts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Signals', exact: true })).toHaveCount(0);
});

test('signals on what you follow: a card a listing with its line and meters; kept first, then worked out', async ({
  page,
}) => {
  const side = (side: string, distance: number, since: string, settled = true) => ({ side, distance, since, settled });
  const line = (from: number, to: number) => Array.from({ length: 30 }, (_, i) => from + ((to - from) * i) / 29);
  const kept = {
    followed: 4,
    unread: 2,
    rows: [
      {
        symbol: 'EXON.DE',
        name: 'Example One',
        asOf: '2026-10-19',
        stale: false,
        long: side('above', 4.2, '2026-06-02'),
        short: side('above', 1.1, '2026-09-30'),
        below: -2.5,
        depth: null,
        reading: { label: 'buy', score: 0.4, buy: 3, sell: 1, neutral: 1 },
        month: 2.1,
        range: { low: 80, high: 120, close: 117 },
        line: line(100, 117),
        changed: [],
      },
    ],
  };
  const read = {
    followed: 4,
    unread: 1,
    rows: [
      {
        symbol: 'SMPL',
        name: 'Sample Shares',
        asOf: '2026-10-19',
        stale: false,
        long: side('below', -3.4, '2026-10-15'),
        short: side('below', -6.1, '2026-10-02'),
        below: -21.4,
        depth: 20,
        reading: { label: 'strongSell', score: -0.8, buy: 0, sell: 4, neutral: 1 },
        month: -9.5,
        range: { low: 90, high: 140, close: 110 },
        line: line(138, 110),
        changed: ['long', 'fall'],
      },
      { ...kept.rows[0], short: side('above', 0, '2026-09-30') },
      {
        symbol: 'OLD',
        name: 'Old Example',
        asOf: '2026-10-05',
        stale: true,
        long: side('above', 9, '2026-01-10'),
        short: null,
        below: 0,
        depth: null,
        reading: { label: 'strongBuy', score: 1, buy: 5, sell: 0, neutral: 0 },
        month: 6,
        range: { low: 50, high: 60, close: 60 },
        line: line(50, 60),
        changed: [],
      },
    ],
  };
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/markets/signals/followed', async route => {
    const reading = route.request().postDataJSON()?.read === true;
    if (reading) await held;
    await route.fulfill({ json: reading ? read : kept });
  });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals on what you follow' }) });
  const cards = card.getByRole('list', { name: 'Signals on what you follow' }).getByRole('listitem');
  await expect(card).toContainText('Working out the latest signals…');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Example One');
  release();
  // Three of the four followed listings have signals; one more is still to be worked out, and the card says so.
  await expect(card).toContainText('for 3 of the 4 listings you hold or watch');
  await expect(card).toContainText('1 more listing hasn’t been worked out yet.');
  // No buy or sell verdict, for any listing or across them.
  await expect(card).not.toContainText(/\b(strong )?(buy|sell)\b/i);
  const first = cards.first();
  await expect(first.getByRole('button', { name: 'Sample Shares' })).toBeVisible();
  await expect(card.locator('.chip.vote')).toHaveCount(0);
  await expect(first).toContainText('-9.5% last month');
  await expect(first).toContainText('200-day3.4% below');
  await expect(first).toContainText('50-day6.1% below');
  await expect(first.getByRole('img', { name: 'Sample Shares: the shape of the last year’s closes' })).toBeVisible();
  await expect(
    first.getByRole('img', { name: 'The last close is 40% of the way from the year’s lowest close to its highest' }),
  ).toBeVisible();
  await expect(first).toContainText('21.4% below the year’s high');
  await expect(first).toContainText('Crossed below its 200-day average this week');
  await expect(first).toContainText('Fell 20% below its year’s high this week');
  // Within a hair of its average is "level", not "0% above".
  await expect(cards.nth(1)).toContainText('50-daylevel');
  await expect(cards.nth(1).locator('.card-changed')).toHaveCount(0);
  await expect(cards.nth(2)).toContainText('as of Oct 5: not current');
  // By the last month's move; the one with old closes goes last either way.
  await card.getByRole('button', { name: 'Up most' }).click();
  await expect(cards.first()).toContainText('Example One');
  await expect(cards.nth(2)).toContainText('Old Example');
  await card.getByRole('button', { name: 'Down most' }).click();
  await expect(cards.first()).toContainText('Sample Shares');
  await expect(card).toContainText('Not financial advice.');
  await cards.first().getByRole('button', { name: 'Sample Shares' }).click();
  await expect(page).toHaveURL(/#\/markets\/SMPL/);
  await expect(page.getByRole('heading', { name: 'Signals on what you follow' })).toHaveCount(0);
});

test('with no signals to show, the view across listings takes no room', async ({ page }) => {
  await page.route('**/api/markets/signals/followed', route =>
    route.fulfill({ json: { followed: 4, unread: 0, rows: [] } }),
  );
  await page.goto('/#/markets');
  await expect(page.getByRole('heading', { name: 'Markets', level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Signals on what you follow' })).toHaveCount(0);
});

test('followed signals that could not be refreshed say so, even with none kept from before', async ({ page }) => {
  let broken = true;
  await page.route('**/api/markets/signals/followed', route =>
    (route.request().postDataJSON() as { read: boolean }).read && broken
      ? route.fulfill({ status: 502, json: { error: 'No answer' } })
      : route.fulfill({ json: { followed: 1, unread: 1, rows: [] } }),
  );
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals on what you follow' }) });
  const again = card.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(again).toBeVisible();
  broken = false;
  await again.click();
  await expect(card).toHaveCount(0);
});

test('a long list of followed listings starts with eight signal cards and a way to show the rest', async ({ page }) => {
  const row = (i: number) => ({
    symbol: `S${i}`,
    name: `Synthetic ${String(i).padStart(2, '0')}`,
    asOf: '2026-10-19',
    stale: false,
    long: null,
    short: null,
    below: null,
    reading: null,
    month: null,
    range: null,
    line: null,
    changed: [],
  });
  const answer = { followed: 20, unread: 0, rows: Array.from({ length: 20 }, (_, i) => row(i + 1)) };
  await page.route('**/api/markets/signals/followed', route => route.fulfill({ json: answer }));
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Signals on what you follow' }) });
  const cards = card.getByRole('list', { name: 'Signals on what you follow' }).getByRole('listitem');
  await expect(cards).toHaveCount(8);
  const more = card.getByRole('button', { name: 'Show all 20', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(cards).toHaveCount(20);
  await card.getByRole('button', { name: 'Show fewer', exact: true }).click();
  await expect(cards).toHaveCount(8);
});
