// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Finding assets and their charts: the local catalogue, listings, currencies, and prices that can't be had.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fillsRange,
  newsPicture,
  normalizeChart,
  normalizeFinancials,
  normalizeNews,
  normalizeSearch,
  normalizeSimilar,
  normalizeSpark,
  parseUsList,
  parseXetraList,
} from '../../../server/markets/marketformats.mjs';
import {
  alternatives,
  completedPoints,
  createMarkets,
  isinName,
  sameListing,
} from '../../../server/markets/markets.mjs';
import { addDays } from '../../../shared/core/period.mjs';
import { marketFactsFixture } from '../../fixtures/marketfacts.mjs';
import { withStore } from '../../lib/store.mjs';

// Synthetic responses in the shape of the public search and chart endpoints; no real prices.
const searchBody = {
  quotes: [
    { symbol: 'EXON.DE', shortname: 'Example Overnight Rate ETF', quoteType: 'ETF', exchDisp: 'XETRA' },
    { symbol: 'EXON.MI', longname: 'Example Overnight Rate ETF', quoteType: 'ETF', exchDisp: 'Milan' },
    { symbol: 'EXO', shortname: 'Example Option', quoteType: 'OPTION' },
    { symbol: 'bad symbol!', shortname: 'Nope', quoteType: 'EQUITY' },
  ],
};
const chartBody = (symbol, currency = 'EUR') => ({
  chart: {
    result: [
      {
        meta: {
          symbol,
          currency,
          longName: 'Example Overnight Rate ETF',
          fullExchangeName: 'XETRA',
          instrumentType: 'ETF',
          regularMarketPrice: 140.5,
          chartPreviousClose: 130,
          fiftyTwoWeekHigh: 141,
          fiftyTwoWeekLow: 129,
          regularMarketTime: 1792497600,
          gmtoffset: 3600,
        },
        timestamp: [1790000000, 1791000000, 1792000000],
        indicators: { quote: [{ close: [131, null, 140] }] },
        events: {
          dividends: { 1790500000: { amount: 0.5, date: 1790500000 }, odd: { amount: -1, date: 1790600000 }, none: {} },
        },
      },
    ],
  },
});

async function withMarkets(fn, { fetchImpl, enabled = () => true } = {}) {
  return withStore(async store => {
    const calls = [];
    const fake =
      fetchImpl ??
      (async url => {
        calls.push(url);
        const u = new URL(url);
        if (u.pathname.includes('/search')) return new Response(JSON.stringify(searchBody));
        const symbol = decodeURIComponent(u.pathname.split('/').pop());
        if (symbol === 'GONE' || symbol === 'GONEX' || symbol === 'GONE.L') return new Response('', { status: 404 });
        return new Response(JSON.stringify(chartBody(symbol, symbol.endsWith('.L') ? 'GBp' : 'EUR')));
      });
    await fn(createMarkets(store, { fetchImpl: fake, enabled }), store, calls);
  });
}

test('search results keep only assets the app can show, with clean names', () => {
  assert.deepEqual(normalizeSearch(searchBody), [
    { symbol: 'EXON.DE', name: 'Example Overnight Rate ETF', kind: 'ETF', exchange: 'XETRA' },
    { symbol: 'EXON.MI', name: 'Example Overnight Rate ETF', kind: 'ETF', exchange: 'Milan' },
  ]);
  assert.equal(normalizeSearch({}), null);
});

test('a chart gives the price, the change base, the year range and closes; pence become pounds', () => {
  const chart = normalizeChart(chartBody('EXON.DE'));
  assert.deepEqual(
    [chart.price, chart.start, chart.yearHigh, chart.yearLow, chart.currency, chart.kind],
    [140.5, 130, 141, 129, 'EUR', 'ETF'],
  );
  assert.deepEqual(
    chart.points.map(p => p.close),
    [131, 140],
    'days without a close are skipped',
  );
  assert.deepEqual(
    chart.dividends,
    [{ date: '2026-09-27', amount: 0.5 }],
    'dividends per unit, dated by the service, odd ones dropped',
  );
  const pence = normalizeChart(chartBody('EXL.L', 'GBp'));
  assert.deepEqual([pence.currency, pence.price], ['GBP', 1.405]);
  assert.deepEqual(pence.dividends, [{ date: '2026-09-27', amount: 0.005 }], 'pence become pounds for dividends too');
  const bare = chartBody('EXON.DE');
  delete bare.chart.result[0].events;
  assert.deepEqual(normalizeChart(bare).dividends, []);
  assert.equal(
    normalizeChart({ chart: { result: [{ meta: { symbol: 'X', currency: 'XYZ', regularMarketPrice: 1 } }] } }),
    null,
  );
  // The latest session's daily bar comes without a close for a while; the price given apart is for the same day, so it
  // is that day's close (in minor units too). A bar without a close on any other day stays left out.
  const day = 86_400;
  const open = (currency, marketTime) => {
    const body = chartBody('EXON.DE', currency);
    const result = body.chart.result[0];
    result.meta.dataGranularity = '1d';
    result.timestamp = [1792000000 - 2 * day, 1792000000 - day, 1792000000];
    result.indicators.quote[0].close = [131, null, null];
    result.meta.regularMarketTime = marketTime;
    return normalizeChart(body);
  };
  assert.deepEqual(
    open('EUR', 1792000000 + 3600).points.map(p => p.close),
    [131, 140.5],
  );
  assert.equal(open('EUR', 1792000000 + 3600).points.at(-1).date, open('EUR', 1792000000 + 3600).at.slice(0, 10));
  assert.deepEqual(
    open('GBp', 1792000000 + 3600).points.map(p => p.close),
    [1.31, 1.405],
  );
  // The price is from another day (a holiday bar, a stale answer): nothing is filled in.
  assert.deepEqual(
    open('EUR', 1792000000 + 3 * day).points.map(p => p.close),
    [131],
  );
  assert.deepEqual(
    open('EUR', undefined).points.map(p => p.close),
    [131],
  );
  // The session the service counts as current, for telling a close from a price in passing.
  const withSession = chartBody('EXON.DE');
  withSession.chart.result[0].meta.currentTradingPeriod = {
    regular: { start: 1792000000, end: 1792000000 + 8 * 3600, gmtoffset: 3600 },
  };
  assert.deepEqual(normalizeChart(withSession).session, {
    day: new Date((1792000000 + 3600) * 1000).toISOString().slice(0, 10),
    starts: new Date(1792000000 * 1000).toISOString(),
    ends: new Date((1792000000 + 8 * 3600) * 1000).toISOString(),
  });
  assert.equal(normalizeChart(chartBody('EXON.DE')).session, null);
  const bars = [
    { date: '2026-11-16', close: 1 },
    { date: '2026-11-17', close: 2 },
  ];
  const ends = '2026-11-17T21:00:00.000Z';
  const closes = chart => completedPoints(chart, new Date('2026-11-17T22:00:00Z')).map(p => p.date);
  // Read after the session ended: its bar is a close. Read while it was under way (even if looked at later): not yet.
  assert.deepEqual(
    closes({ points: bars, session: { day: '2026-11-17', ends }, fetchedAt: '2026-11-17T21:05:00.000Z' }),
    ['2026-11-16', '2026-11-17'],
  );
  assert.deepEqual(
    closes({ points: bars, session: { day: '2026-11-17', ends }, fetchedAt: '2026-11-17T20:30:00.000Z' }),
    ['2026-11-16'],
  );
  assert.deepEqual(closes({ points: bars, session: { day: '2026-11-17', ends } }), ['2026-11-16', '2026-11-17']);
  // The last bar is from before the current session (a new day has begun, no bar for it yet): a close.
  assert.deepEqual(
    closes({
      points: bars,
      session: { day: '2026-11-18', ends: '2026-11-18T21:00:00.000Z' },
      fetchedAt: '2026-11-18T10:00:00.000Z',
    }),
    ['2026-11-16', '2026-11-17'],
  );
  // No word on the session: a last bar from the day of the reading is left out, an older one kept.
  assert.deepEqual(closes({ points: bars, session: null, fetchedAt: '2026-11-17T22:00:00.000Z' }), ['2026-11-16']);
  assert.deepEqual(closes({ points: bars, session: null, fetchedAt: '2026-11-18T07:00:00.000Z' }), [
    '2026-11-16',
    '2026-11-17',
  ]);
  assert.deepEqual(closes({ points: [], session: null }), []);
  // Within the day, bars are minutes, not days: an empty last bar is not a close.
  const minutes = chartBody('EXON.DE');
  minutes.chart.result[0].meta.dataGranularity = '5m';
  minutes.chart.result[0].indicators.quote[0].close = [131, 132, null];
  minutes.chart.result[0].meta.regularMarketTime = 1792000000;
  assert.deepEqual(
    normalizeChart(minutes).points.map(p => p.close),
    [131, 132],
  );
});

test('search asks the service once, then answers from the local catalogue, also when offline', async () => {
  await withMarkets(async (markets, store, calls) => {
    const first = await markets.search({ q: 'exon' });
    assert.deepEqual(
      first.results.map(r => r.symbol),
      ['EXON.DE', 'EXON.MI'],
    );
    assert.equal(calls.length, 1);
    await markets.search({ q: 'exon' });
    assert.equal(calls.length, 1, 'the same text within a week is answered locally');
    // The catalogue is searched by symbol and name.
    assert.equal(store.catalogue.find('overnight', 5).length, 2);
  });
  await withMarkets(
    async markets => {
      const offline = await markets.search({ q: 'exon' });
      assert.deepEqual([offline.results, offline.online], [[], false]);
    },
    {
      fetchImpl: async () => {
        throw Error('offline');
      },
    },
  );
  await withMarkets(
    async (markets, store, calls) => {
      store.catalogue.put([{ symbol: 'EXON.DE', name: 'Example Overnight Rate ETF', kind: 'ETF' }], 1);
      const off = await markets.search({ q: 'EXON' });
      assert.deepEqual(
        [off.results.length, off.online, calls.length],
        [1, false, 0],
        'prices off: local only, nothing asked',
      );
    },
    { enabled: () => false },
  );
});

test('a chart is fetched once an hour, completes the catalogue, and says when an asset has no prices', async () => {
  await withMarkets(async (markets, store, calls) => {
    const chart = await markets.chart({ symbol: 'exon.de', range: '1y' });
    assert.deepEqual([chart.symbol, chart.price, chart.stale], ['EXON.DE', 140.5, false]);
    assert.equal(store.catalogue.get('EXON.DE').currency, 'EUR');
    await markets.chart({ symbol: 'EXON.DE', range: '1y' });
    assert.equal(calls.length, 1, 'cached for an hour');
    await markets.chart({ symbol: 'EXON.DE', range: '5y' });
    assert.match(calls[1], /range=5y&interval=1wk/);
    await assert.rejects(markets.chart({ symbol: 'GONE' }), /No prices/);
    // A bare broker symbol with no prices is retried under its exchange's listing (XLON → .L), then the currency's.
    const london = await markets.chart({ symbol: 'GONEX', exchange: 'XLON', currency: 'USD' });
    assert.equal(london.symbol, 'GONEX.L');
    assert.ok(
      calls.some(url => url.includes('/GONEX.L?')),
      'tried the London listing',
    );
    await assert.rejects(markets.chart({ symbol: 'GONE', exchange: 'XLON' }), /No prices/);
    // A broker's own session mark is not part of the listing: "EXON.DE.RTH" has no meaning to the price service, but a
    // US listing written "TICKER.RTH" is the ticker itself.
    const before = calls.length;
    await assert.rejects(markets.chart({ symbol: 'GONE.RTH' }), /No prices/);
    assert.ok(
      calls.slice(before).every(url => !url.includes('RTH')),
      'asked for the listing, not the mark',
    );
    await assert.rejects(markets.chart({ symbol: 'EXON.DE', range: '3d' }), /range/);
    await assert.rejects(markets.chart({ symbol: '<script>' }), /Choose an asset/);
  });
  await withMarkets(async markets => await assert.rejects(markets.chart({ symbol: 'EXON.DE' }), /turned off/), {
    enabled: () => false,
  });
});

test('erasing everything clears the catalogue', async () => {
  await withMarkets(async (markets, store) => {
    await markets.search({ q: 'exon' });
    assert.equal(store.catalogue.count(), 2);
    store.erase();
    assert.equal(store.catalogue.count(), 0);
  });
});

// Synthetic snippets in the shape of the free exchange lists (made-up companies).
const NASDAQ = [
  'Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares',
  'EXMP|Example Corp - Common Stock|Q|N|N|100|N|N',
  'EXFD|Example Growth ETF|G|N|N|100|Y|N',
  'ZZZT|Test Issue Inc|Q|Y|N|100|N|N',
  'File Creation Time: 1103202608:01|||||||',
].join('\n');
const OTHER = [
  'ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol',
  'EXB.B|Example Holdings Class B|N|EXB.B|N|100|N|EXB.B',
  'EXP$A|Example Preferred|N|EXPpA|N|100|N|EXP-A',
].join('\n');
const XETRA = [
  'Market:;XETR',
  'Date Last Update:;03.11.2026',
  'Product Status;Instrument Status;Instrument;ISIN;Mnemonic;Instrument Type;Currency',
  'Active;Active;EXAMPLE OV.RATE 1C;LU0000000001;EXON;ETF;EUR',
  'Active;Active;EXAMPLE AG;DE0000000002;EXAG;CS;EUR',
  'Active;Inactive;OLD AG;DE0000000003;OLDA;CS;EUR',
  'Active;Active;SOME WARRANT;DE0000000004;EXWR;WAR;EUR',
].join('\n');

test('exchange lists become catalogue entries in the price service’s symbols', async () => {
  assert.deepEqual(
    parseUsList(NASDAQ, 'NASDAQ').map(a => [a.symbol, a.name, a.kind]),
    [
      ['EXMP', 'Example Corp', 'Stock'],
      ['EXFD', 'Example Growth ETF', 'ETF'],
    ],
  );
  assert.deepEqual(
    parseUsList(OTHER).map(a => [a.symbol, a.exchange]),
    [['EXB-B', 'NYSE']],
    'class shares use a dash; preferred shares are left out',
  );
  assert.deepEqual(
    parseXetraList(XETRA).map(a => [a.symbol, a.kind, a.isin]),
    [
      ['EXON.DE', 'ETF', 'LU0000000001'],
      ['EXAG.DE', 'Stock', 'DE0000000002'],
    ],
  );
});

test('preloading fills the catalogue weekly, keeps names already found, and finds by ISIN', async () => {
  const page = '<a href="/resource/blob/1/abc/data/t7-xetr-allTradableInstruments.csv">All</a>';
  const lists = {
    'nasdaqlisted.txt': NASDAQ,
    'otherlisted.txt': OTHER,
    Downloads: page,
    't7-xetr-allTradableInstruments.csv': XETRA,
  };
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const name = new URL(url).pathname.split('/').pop();
    if (name === 'search') return new Response(JSON.stringify(searchBody));
    return lists[name] ? new Response(lists[name]) : new Response('', { status: 404 });
  };
  await withMarkets(
    async (markets, store) => {
      await markets.search({ q: 'exon' }); // the search's fuller name comes first
      const first = await markets.preload();
      assert.deepEqual(first.counts, { nasdaq: 2, other: 1, xetra: 2 });
      assert.equal(store.catalogue.get('EXON.DE').name, 'Example Overnight Rate ETF', 'a name already found is kept');
      assert.equal(store.catalogue.get('EXON.DE').isin, 'LU0000000001');
      assert.equal(store.catalogue.find('lu0000000001', 5)[0].symbol, 'EXON.DE');
      const before = calls.length;
      assert.equal((await markets.preload()).skipped, 'fresh');
      assert.equal(calls.length, before, 'nothing is downloaded again within a week');
    },
    { fetchImpl },
  );
  await withMarkets(async markets => assert.equal((await markets.preload()).skipped, 'off'), {
    fetchImpl,
    enabled: () => false,
  });
});

test('full names for held ISINs: asked once a month, the fund’s long name kept, and nothing asked with prices off', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    const q = new URL(url).searchParams.get('q');
    const quotes =
      q === 'IE0000000001'
        ? [
            {
              symbol: 'EXFW.L',
              shortname: 'EXAMPLE FUNDS PLC EXAMPLE',
              longname: 'Example All-World UCITS ETF USD Acc',
              quoteType: 'ETF',
            },
          ]
        : [];
    return new Response(JSON.stringify({ quotes }));
  };
  await withMarkets(
    async (markets, store) => {
      const run = await markets.nameIsins(['IE0000000001', 'IE0000000002', 'not-an-isin', 'IE0000000001'], {
        pause: 0,
      });
      assert.deepEqual(run, { named: 1, asked: 2 });
      assert.equal(isinName(store, 'IE0000000001'), 'Example All-World UCITS ETF USD Acc');
      assert.equal(isinName(store, 'IE0000000002'), null, 'nothing found is remembered too');
      await markets.nameIsins(['IE0000000001', 'IE0000000002'], { pause: 0 });
      assert.equal(calls.length, 2, 'not asked again within a month');
    },
    { fetchImpl },
  );
  await withMarkets(async markets => assert.equal((await markets.nameIsins(['IE0000000001'])).skipped, 'off'), {
    fetchImpl,
    enabled: () => false,
  });
});

test('market candles keep reported OHLC in the same currency and omit incomplete or invalid ranges', () => {
  const body = chartBody('EXL.L', 'GBp');
  body.chart.result[0].indicators.quote[0] = {
    close: [131, 135, 140],
    open: [130, null, 139],
    high: [132, 136, 138],
    low: [129, 134, 137],
  };
  const chart = normalizeChart(body);
  assert.deepEqual(chart.points[0], { date: chart.points[0].date, close: 1.31, open: 1.3, high: 1.32, low: 1.29 });
  assert.equal(chart.points[1].open, undefined, 'missing open is not replaced by close');
  assert.equal(chart.points[2].open, undefined, 'high below close is not a valid candle');
});

// Today's quotes in the shape of the public batch endpoint: one chart-shaped response per symbol.
const sparkBody = symbols => ({
  spark: {
    result: symbols.map(symbol => ({
      symbol,
      response: [
        {
          meta: {
            symbol,
            currency: symbol === 'EXL.L' ? 'GBp' : 'USD',
            regularMarketPrice: 102,
            chartPreviousClose: 100,
            regularMarketTime: 1792500000,
            gmtoffset: 0,
          },
          timestamp: [1792490000, 1792495000, 1792500000],
          indicators: { quote: [{ close: [100.5, null, 102] }] },
        },
      ],
    })),
  },
});

test('a batch of today’s quotes keeps the price, the previous close and the day’s closes; pence become pounds', () => {
  const quotes = normalizeSpark(sparkBody(['^EXI', 'EXL.L']));
  assert.deepEqual(quotes['^EXI'], {
    symbol: '^EXI',
    name: null,
    kind: null,
    currency: 'USD',
    price: 102,
    previous: 100,
    at: new Date(1792500000 * 1000).toISOString(),
    date: new Date(1792500000 * 1000).toISOString().slice(0, 10),
    session: null,
    closes: [100.5, 102],
  });
  assert.deepEqual([quotes['EXL.L'].currency, quotes['EXL.L'].price, quotes['EXL.L'].previous], ['GBP', 1.02, 1]);
  // An entry whose response names another symbol, or has no usable price, is left out.
  const mixed = sparkBody(['EXA', 'EXB']);
  mixed.spark.result[0].response[0].meta.symbol = 'OTHER';
  mixed.spark.result[1].response[0].meta.regularMarketPrice = -1;
  assert.deepEqual(normalizeSpark(mixed), {});
  assert.equal(normalizeSpark({ nope: true }), null);
});

test('a day’s move is measured only from a reported previous close, never from the day’s first price', () => {
  const body = sparkBody(['^EXI', '^EXJ']);
  const bare = body.spark.result[0].response[0].meta;
  delete bare.chartPreviousClose;
  body.spark.result[1].response[0].meta.chartPreviousClose = null;
  body.spark.result[1].response[0].meta.previousClose = 101;
  const quotes = normalizeSpark(body);
  assert.equal(quotes['^EXI'].previous, null, 'no reported close: no move, not one from the first bar (100.5)');
  assert.equal(quotes['^EXI'].price, 102);
  assert.equal(quotes['^EXJ'].previous, 101, 'the close before the session counts when it is reported');
  bare.chartPreviousClose = 0;
  assert.equal(normalizeSpark(body)['^EXI'].previous, null);
});

test('a quote carries its day where it trades, and a missing or impossible time is no time', () => {
  // 23:30 UTC on 19 October is already 20 October an hour east.
  const late = chartBody('EXON.DE');
  late.chart.result[0].meta.regularMarketTime = Date.UTC(2026, 9, 19, 23, 30) / 1000;
  const chart = normalizeChart(late);
  assert.equal(chart.at, '2026-10-19T23:30:00.000Z');
  assert.equal(chart.date, '2026-10-20');
  for (const time of [null, 0, -5, 'soon']) {
    const body = chartBody('EXON.DE');
    body.chart.result[0].meta.regularMarketTime = time;
    const none = normalizeChart(body);
    assert.equal(none.at, null, `regularMarketTime ${time}`);
    assert.equal(none.date, null, `regularMarketTime ${time}`);
  }
  const spark = sparkBody(['^EXI']);
  spark.spark.result[0].response[0].meta.regularMarketTime = null;
  assert.deepEqual([normalizeSpark(spark)['^EXI'].at, normalizeSpark(spark)['^EXI'].date], [null, null]);
});

test('today’s quotes are asked together, kept a few minutes, and shown stale when the service fails', async () => {
  await withStore(async store => {
    let clock = Date.UTC(2026, 9, 20, 15);
    let failing = false;
    const calls = [];
    const fetchImpl = async url => {
      calls.push(url);
      if (failing) return new Response('', { status: 500 });
      const symbols = new URL(url).searchParams.get('symbols').split(',');
      return new Response(JSON.stringify(sparkBody(symbols.filter(s => s !== 'NONE'))));
    };
    let on = true;
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(clock), enabled: () => on });
    const first = await markets.spark({ symbols: ['^exi', 'EXA', 'EXA', 'NONE', 'bad symbol!'] });
    assert.deepEqual(Object.keys(first.quotes).sort(), ['EXA', 'NONE', '^EXI']);
    assert.equal(first.quotes.NONE, null);
    assert.equal(first.quotes.EXA.stale, false);
    assert.equal(calls.length, 1, 'one request for the batch');
    assert.match(calls[0], /symbols=%5EEXI,EXA,NONE&range=1d&interval=15m/);
    await markets.spark({ symbols: ['EXA', '^EXI'] });
    assert.equal(calls.length, 1, 'kept a few minutes');
    clock += 10 * 60_000;
    failing = true;
    const stale = await markets.spark({ symbols: ['EXA'] });
    assert.deepEqual([stale.online, stale.quotes.EXA.price, stale.quotes.EXA.stale], [false, 102, true]);
    // Over the server's limit, the rest is ignored; with prices off nothing is asked and what's kept is shown.
    failing = false;
    const many = Array.from({ length: 50 }, (_, i) => `EX${i}`);
    await markets.spark({ symbols: many });
    assert.equal(calls.length, 4, 'forty symbols in two requests');
    on = false;
    const off = await markets.spark({ symbols: ['EXA', 'EXZ'] });
    assert.deepEqual([off.online, off.quotes.EXA.price, off.quotes.EXZ], [false, 102, null]);
    assert.equal(calls.length, 4);
  });
});

test('held symbols are priced on the listing in their own currency, found once and kept', async () => {
  await withStore(async store => {
    let clock = Date.UTC(2026, 9, 20, 15);
    const calls = [];
    // The service knows these listings only: a bare London fund has none of its own, SAP is listed in dollars and euros.
    const listed = { 'VUAA.L': 'USD', SAP: 'USD', 'SAP.DE': 'EUR', 'BTC-EUR': 'EUR', AAPL: 'USD' };
    const fetchImpl = async url => {
      const symbols = new URL(url).searchParams.get('symbols').split(',');
      calls.push(symbols);
      const body = sparkBody(symbols.filter(s => listed[s]));
      for (const result of body.spark.result) result.response[0].meta.currency = listed[result.symbol];
      return new Response(JSON.stringify(body));
    };
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(clock) });
    const items = [
      { symbol: 'vuaa', exchange: 'XLON', currency: 'USD' },
      { symbol: 'SAP', exchange: null, currency: 'EUR' },
      { symbol: 'BTC', currency: 'EUR', crypto: true },
      { symbol: 'AAPL', currency: 'USD' },
      { symbol: 'NONE', currency: 'USD' },
      { symbol: 'bad symbol!' },
      { symbol: 'IE00B3XXRP09', currency: 'EUR' },
    ];
    const first = await markets.held({ items });
    assert.deepEqual(Object.keys(first.quotes), ['VUAA', 'SAP', 'BTC', 'AAPL', 'NONE']);
    assert.deepEqual(
      ['VUAA', 'SAP', 'BTC', 'AAPL'].map(s => first.quotes[s]?.symbol),
      ['VUAA.L', 'SAP.DE', 'BTC-EUR', 'AAPL'],
    );
    assert.equal(first.quotes.NONE, null);
    assert.equal(first.online, true);
    // The listings found are kept: an hour later only today's prices are asked again, the miss isn't.
    clock += 60 * 60_000;
    calls.length = 0;
    await markets.held({ items });
    assert.deepEqual(calls.flat().sort(), ['AAPL', 'BTC-EUR', 'SAP.DE', 'VUAA.L']);
    // The next day the miss is tried again.
    clock += 24 * 60 * 60_000;
    calls.length = 0;
    await markets.held({ items: [{ symbol: 'NONE', currency: 'USD' }] });
    assert.ok(calls.flat().includes('NONE'));
  });
});

test('one ticker held on two exchanges is two listings, each with its own quote', async () => {
  await withStore(async store => {
    const listed = { 'TWIN.L': 'GBP', 'TWIN.DE': 'EUR' };
    const fetchImpl = async url => {
      const body = sparkBody(
        new URL(url).searchParams
          .get('symbols')
          .split(',')
          .filter(s => listed[s]),
      );
      for (const result of body.spark.result) result.response[0].meta.currency = listed[result.symbol];
      return new Response(JSON.stringify(body));
    };
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(Date.UTC(2026, 9, 20, 15)) });
    const { quotes, byListing } = await markets.held({
      items: [
        { symbol: 'TWIN', exchange: 'XLON', currency: 'GBP' },
        { symbol: 'TWIN', exchange: 'XETR', currency: 'EUR' },
      ],
    });
    assert.equal(byListing['TWIN|XLON|GBP']?.symbol, 'TWIN.L');
    assert.equal(byListing['TWIN|XETR|EUR']?.symbol, 'TWIN.DE');
    assert.equal(quotes.TWIN.symbol, 'TWIN.L', 'the first asked about');
  });
});

test('a held fund is never priced from another fund that uses the same ticker elsewhere', async () => {
  await withStore(async store => {
    // The bare ticker is another fund in the holding's own currency; the holding's fund is the London listing.
    const listed = {
      SYNQ: ['USD', 'Other Provider Ultra Equal Weight'],
      'SYNQ.L': ['GBp', 'Example Issuer SYNQ Tech-100 UCITS ETF'],
      LONE: ['USD', 'Unrelated Leveraged Shares'],
    };
    const fetchImpl = async url => {
      const symbols = new URL(url).searchParams.get('symbols').split(',');
      const body = sparkBody(symbols.filter(s => listed[s]));
      for (const result of body.spark.result) {
        result.response[0].meta.currency = listed[result.symbol][0];
        result.response[0].meta.longName = listed[result.symbol][1];
      }
      return new Response(JSON.stringify(body));
    };
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(Date.UTC(2026, 9, 20, 15)) });
    const result = await markets.held({
      items: [
        { symbol: 'SYNQ', name: 'Example Issuer SYNQ Tech-100 UCITS ETF', exchange: null, currency: 'USD' },
        { symbol: 'LONE', name: 'Example Issuer Bond UCITS ETF', currency: 'USD' },
      ],
    });
    assert.equal(
      result.quotes.SYNQ?.symbol,
      'SYNQ.L',
      'the listing whose name is the fund, though in another currency',
    );
    assert.equal(result.quotes.LONE, null, 'no listing rather than another fund');
    // A holding's chart (and so its signals) is the fund's listing too, once its name is given.
    const chartBody = symbol => {
      const body = sparkBody([symbol]).spark.result[0].response[0];
      body.meta.currency = listed[symbol][0];
      body.meta.longName = listed[symbol][1];
      return { chart: { result: [body] } };
    };
    const charted = createMarkets(store, {
      fetchImpl: async url => {
        const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop());
        return listed[symbol] ? new Response(JSON.stringify(chartBody(symbol))) : new Response('{}', { status: 404 });
      },
      now: () => new Date(Date.UTC(2026, 9, 20, 15)),
    });
    const named = await charted.chart({
      symbol: 'SYNQ',
      range: '1m',
      currency: 'USD',
      name: 'Example Issuer SYNQ Tech-100 UCITS ETF',
    });
    assert.equal(named.symbol, 'SYNQ.L');
    const bare = await charted.chart({ symbol: 'SYNQ', range: '1m', currency: 'USD' });
    assert.equal(bare.symbol, 'SYNQ', 'without a name, the ticker as asked');
    // Accents, apostrophes and names of only generic words don't keep a holding from its listing.
    assert.ok(sameListing('NESTLE SA-REG', 'Nestlé S.A.'));
    assert.ok(sameListing("L'OREAL", 'L’Oréal S.A.'));
    assert.ok(sameListing('SOCIETE GENERALE', 'Société Générale Société anonyme'));
    assert.ok(sameListing('UCITS ETF', 'Example Fund'));
    assert.ok(!sameListing('Example Issuer SYNQ Tech-100 UCITS ETF', 'Other Provider Ultra Equal Weight'));
    // The exchange codes a broker reports find that exchange's listing first.
    assert.equal(alternatives('SYNQ', 'EBS', 'USD')[0], 'SYNQ.SW');
    assert.equal(alternatives('SYNQ', 'LSEETF', 'USD')[0], 'SYNQ.L');
    assert.equal(alternatives('SYNQ', 'IBIS', 'EUR')[0], 'SYNQ.DE');
  });
});

test('the dates coming up for held listings: results, ex-dividend and payment days, soonest first', async () => {
  await withStore(async store => {
    const asked = [];
    const fetchImpl = async url => {
      const symbol = decodeURIComponent(new URL(url).pathname.split('/').pop());
      asked.push(symbol);
      if (symbol === 'GONE') return new Response('', { status: 500 });
      return new Response(JSON.stringify(marketFactsFixture(symbol === 'SMPL2' ? 'SMPL' : symbol)));
    };
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(Date.UTC(2026, 9, 20, 12)) });
    const { events, online } = await markets.calendar({ symbols: ['smpl', 'SMPL', 'GONE', 'EXCN-EUR', 'bad symbol!'] });
    assert.equal(online, true);
    assert.deepEqual(
      events.map(e => [e.listing, e.kind, e.date, e.to]),
      [
        ['SMPL', 'exDividend', '2026-11-27', null],
        ['SMPL', 'dividend', '2026-12-04', null],
        ['SMPL', 'results', '2026-12-11', '2026-12-18'],
      ],
    );
    // Each listing is asked once, and kept: asking again sends nothing.
    assert.deepEqual(asked.sort(), ['EXCN-EUR', 'GONE', 'SMPL']);
    asked.length = 0;
    await markets.calendar({ symbols: ['SMPL', 'EXCN-EUR'] });
    assert.deepEqual(asked, []);
  });
});

test('reported financials become yearly and quarterly rows in one currency, oldest first', () => {
  const line = (type, rows) => ({ meta: { type: [type] }, [type]: rows });
  const row = (asOfDate, raw, currencyCode = 'USD') => ({ asOfDate, currencyCode, reportedValue: { raw } });
  const body = {
    timeseries: {
      result: [
        line('annualTotalRevenue', [row('2025-12-31', 1000), row('2024-12-31', 900), null, row('bad', 1)]),
        line('annualNetIncome', [row('2024-12-31', -50), row('2025-12-31', 'x')]),
        line('quarterlyFreeCashFlow', [row('2025-09-30', 30), row('2025-06-30', 20, 'EUR')]),
        line('annualSomethingElse', [row('2025-12-31', 5)]),
      ],
    },
  };
  assert.deepEqual(normalizeFinancials(body), {
    currency: 'USD',
    annual: [
      { date: '2024-12-31', revenue: 900, netIncome: -50 },
      { date: '2025-12-31', revenue: 1000 },
    ],
    quarterly: [{ date: '2025-09-30', freeCashFlow: 30 }],
  });
  assert.equal(normalizeFinancials({ timeseries: { result: [] } }), null);
  assert.equal(normalizeFinancials({}), null);
});

test('headlines keep https links about the listing; similar listings are valid symbols other than itself', () => {
  const news = normalizeNews(
    {
      news: [
        {
          title: ' Example\nheadline ',
          publisher: 'Wire',
          link: 'https://example.com/a',
          providerPublishTime: 1792490000,
          relatedTickers: ['EXA'],
        },
        {
          title: 'Other listing',
          publisher: 'Wire',
          link: 'https://example.com/b',
          providerPublishTime: 1792490000,
          relatedTickers: ['EXB'],
        },
        { title: 'Plain link', link: 'http://example.com/c', providerPublishTime: 1792490000 },
        { title: 'Credentials', link: 'https://user:pw@example.com/d', providerPublishTime: 1792490000 },
        { title: 'No time', link: 'https://example.com/e' },
      ],
    },
    'EXA',
  );
  assert.deepEqual(news, [
    {
      title: 'Example headline',
      publisher: 'Wire',
      link: 'https://example.com/a',
      at: new Date(1792490000 * 1000).toISOString(),
    },
  ]);
  assert.equal(normalizeNews({}, 'EXA'), null);
  const similar = normalizeSimilar(
    {
      finance: {
        result: [
          {
            recommendedSymbols: [
              { symbol: 'exb' },
              { symbol: 'EXA' },
              { symbol: 'bad one' },
              { symbol: 'EXB' },
              { symbol: 'EXC' },
            ],
          },
        ],
      },
    },
    'EXA',
  );
  assert.deepEqual(similar, ['EXB', 'EXC']);
});

test('intraday charts keep the time of each price, in the exchange’s local time', () => {
  const body = chartBody('EXON.DE');
  body.chart.result[0].meta.dataGranularity = '5m';
  body.chart.result[0].meta.gmtoffset = 3600;
  const chart = normalizeChart(body);
  assert.ok(chart.points.every(p => /^\d{2}:\d{2}$/.test(p.time)));
  assert.equal(normalizeChart(chartBody('EXON.DE')).points[0].time, undefined);
});

test('details are asked by part and kept for their own time; a failing part leaves the others', async () => {
  await withStore(async store => {
    let clock = Date.UTC(2026, 9, 20, 15);
    let newsDown = false;
    const calls = [];
    const fetchImpl = async url => {
      calls.push(url);
      const u = new URL(url);
      if (u.pathname.includes('/fundamentals-timeseries/')) {
        return new Response(
          JSON.stringify({
            timeseries: {
              result: [
                {
                  meta: { type: ['annualTotalRevenue'] },
                  annualTotalRevenue: [{ asOfDate: '2025-12-31', currencyCode: 'USD', reportedValue: { raw: 10 } }],
                },
              ],
            },
          }),
        );
      }
      if (u.pathname.includes('/recommendationsbysymbol/')) {
        return new Response(JSON.stringify({ finance: { result: [{ recommendedSymbols: [{ symbol: 'EXB' }] }] } }));
      }
      if (newsDown) return new Response('', { status: 500 });
      return new Response(
        JSON.stringify({ news: [{ title: 'Hello', link: 'https://example.com/h', providerPublishTime: 1792490000 }] }),
      );
    };
    let on = true;
    const markets = createMarkets(store, { fetchImpl, now: () => new Date(clock), enabled: () => on });
    const first = await markets.details({ symbol: 'exa' });
    assert.deepEqual(
      [first.symbol, first.online, first.financials.annual.length, first.news.length, first.similar],
      ['EXA', true, 1, 1, ['EXB']],
    );
    assert.equal(calls.length, 3);
    assert.ok(
      calls.some(url =>
        url.includes(
          '/timeseries/EXA?type=annualTotalRevenue,annualNetIncome,annualFreeCashFlow,quarterlyTotalRevenue',
        ),
      ),
    );
    await markets.details({ symbol: 'EXA' });
    assert.equal(calls.length, 3, 'all kept');
    clock += 40 * 60_000;
    newsDown = true;
    const later = await markets.details({ symbol: 'EXA' });
    assert.equal(calls.length, 4, 'only the news was due');
    assert.deepEqual([later.online, later.news.length, later.financials.annual.length], [false, 1, 1]);
    on = false;
    clock += 10 * 86_400_000;
    const off = await markets.details({ symbol: 'EXA' });
    assert.deepEqual([off.online, off.similar], [false, ['EXB']]);
    assert.equal(calls.length, 4, 'nothing asked with prices off');
    await assert.rejects(markets.details({ symbol: '<x>' }), /Choose an asset/);
  });
});

test('a chart keeps each session’s volume when the service reports it, and leaves it out when not', () => {
  const body = chartBody('EXON.DE');
  body.chart.result[0].indicators.quote[0].volume = [12000, null, 15500.4];
  const chart = normalizeChart(body);
  assert.deepEqual(
    chart.points.map(p => p.volume),
    [12000, 15500],
  );
  // Without volumes (as for many funds and indices), no point carries one.
  assert.ok(normalizeChart(chartBody('EXON.DE')).points.every(p => !('volume' in p)));
});

test('a headline carries its story’s small picture only from the service’s own image host', async () => {
  const item = (title, thumbnail) => ({
    title,
    publisher: 'Synthetic Wire',
    link: `https://example.com/news/${title}`,
    providerPublishTime: 1793000000,
    relatedTickers: ['SMPL'],
    ...(thumbnail ? { thumbnail } : {}),
  });
  const news = normalizeNews(
    {
      news: [
        item('a', {
          resolutions: [
            { url: 'https://s.yimg.com/uu/api/res/1.2/big.jpg', width: 1200, height: 800 },
            { url: 'https://s.yimg.com/uu/api/res/1.2/small.jpg', width: 140, height: 140 },
          ],
        }),
        item('b', { resolutions: [{ url: 'https://elsewhere.example.com/x.jpg', width: 140, height: 140 }] }),
        item('c'),
      ],
    },
    'SMPL',
  );
  assert.deepEqual(
    news.map(n => n.image ?? null),
    ['https://s.yimg.com/uu/api/res/1.2/small.jpg', null, null],
  );
  for (const bad of [
    'http://s.yimg.com/a.jpg',
    'https://s.yimg.com.evil.example/a.jpg',
    'https://user@s.yimg.com/a.jpg',
    'https://s.yimg.com:8443/a.jpg',
    'x',
  ]) {
    assert.equal(newsPicture(bad), false, bad);
  }
});

const dayBars = (days, meta = {}, hour = 9) => ({
  chart: {
    result: [
      {
        meta: {
          symbol: 'EXON.DE',
          currency: 'EUR',
          regularMarketPrice: 110,
          dataGranularity: '30m',
          regularMarketTime: Date.UTC(2026, 9, 20, 15) / 1000,
          ...meta,
        },
        timestamp: days.map((day, i) => Date.UTC(2026, 9, day, hour, i) / 1000),
        indicators: { quote: [{ close: days.map((_, i) => 100 + i) }] },
      },
    ],
  },
});
const sessionOn = day => ({
  currentTradingPeriod: {
    regular: { start: Date.UTC(2026, 9, day, 7) / 1000, end: Date.UTC(2026, 9, day, 15) / 1000 },
  },
});

test('a chart states what its change is measured from: the close before its first day, or its first price', () => {
  const from = (range, days, meta) => normalizeChart(dayBars(days, meta), range).baseline;
  const week = [14, 15, 16, 19, 20];
  assert.deepEqual(from('5d', week, { chartPreviousClose: 90, previousClose: 108 }), {
    kind: 'before',
    date: '2026-10-14',
    price: 90,
    whole: true,
  });
  // The same price as the first bar is still a close before it: no figure decides what it is.
  assert.equal(from('5d', week, { chartPreviousClose: 100 }).kind, 'before');
  // Yesterday's close is the close before today's bars and no others.
  assert.deepEqual(from('5d', week, { previousClose: 108, ...sessionOn(20) }), {
    kind: 'first',
    date: '2026-10-14',
    time: '09:00',
    price: 100,
    whole: true,
  });
  assert.equal(from('5d', [20, 20], { previousClose: 108, ...sessionOn(20) }).kind, 'first', 'bars on one day only');
  assert.equal(from('5d', [16, 16], { previousClose: 108, ...sessionOn(20) }).kind, 'first');
  assert.deepEqual(from('1d', [20, 20], { previousClose: 108, ...sessionOn(20) }).price, 108);
  assert.equal(from('1d', [16, 16], { previousClose: 108, ...sessionOn(20) }).kind, 'first', 'another session’s');
  assert.equal(from('1d', [19, 20], { previousClose: 108, ...sessionOn(19) }).kind, 'first', 'bars on two days');
  assert.equal(from('1d', [20, 20], { previousClose: 108 }).kind, 'first', 'no session, so not known to be its own');
  // Days, weeks and months start from their own first price.
  const year = from('1y', week, { chartPreviousClose: 90 });
  assert.deepEqual([year.kind, year.date, year.price, year.whole], ['first', '2026-10-14', 100, false]);
  assert.equal(normalizeChart(dayBars(week, { chartPreviousClose: 90 })).baseline, null, 'no range, no statement');
  const pence = normalizeChart(dayBars([20, 20], { chartPreviousClose: 9000, currency: 'GBp' }), '1d').baseline;
  assert.equal(pence.price, 90);
  assert.equal(normalizeChart(dayBars(week, { dataGranularity: '1wk' }), '5y').interval, '1wk');
});

test('bars fill a range when they start where it does, give or take days without trading', () => {
  const today = '2026-10-20';
  for (const [range, whole, short] of [
    ['5d', '2026-10-14', '2026-10-19'],
    ['1m', '2026-09-21', '2026-10-05'],
    ['6m', '2026-04-20', '2026-06-01'],
    ['ytd', '2026-01-02', '2026-03-02'],
    ['1y', '2025-10-27', '2026-09-20'],
    ['5y', '2021-10-25', '2024-01-01'],
  ]) {
    const days = from => {
      const dates = [];
      for (let day = from; day <= today; day = addDays(day, range === '5y' ? 7 : 1)) dates.push(day);
      return dates;
    };
    assert.equal(fillsRange(range, days(whole), today), true, `${range} from ${whole}`);
    assert.equal(fillsRange(range, days(short), today), false, `${range} from ${short}`);
    // Its start and end alone are no cover: a long gap between leaves it short.
    const thin = days(whole).filter((day, i, all) => i < 2 || i > all.length - 3);
    assert.equal(fillsRange(range, thin, today), false, `${range} with a gap`);
  }
  assert.equal(fillsRange('5d', ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-19', '2026-10-20'], today), true);
  assert.equal(
    fillsRange('5d', ['2026-10-14', '2026-10-15', '2026-10-19', '2026-10-20'], today),
    false,
    'four sessions',
  );
  assert.equal(fillsRange('5d', ['2026-10-12', '2026-10-16'], today), false, 'a Monday and a Friday');
  assert.equal(fillsRange('1y', [], today), false);
  assert.equal(fillsRange('max', [today], today), true, 'all there is is never short');
  assert.equal(fillsRange('1d', [today], today), true);
});

test('a close before the first bar is named only when that day’s bars are the first the service sent', () => {
  const body = dayBars([12, 13, 14, 15, 16], { chartPreviousClose: 90 });
  const closes = body.chart.result[0].indicators.quote[0].close;
  assert.equal(normalizeChart(body, '5d').baseline.kind, 'before');
  // Monday's bars came without prices: the close before Monday is not the close before Tuesday.
  closes[0] = null;
  const tuesday = normalizeChart(body, '5d').baseline;
  assert.deepEqual([tuesday.kind, tuesday.date, tuesday.price, tuesday.whole], ['first', '2026-10-13', 101, false]);
  // Within one day, a first bar without a price leaves the day's session as it was.
  const day = dayBars([20, 20, 20], { chartPreviousClose: 90 });
  day.chart.result[0].indicators.quote[0].close[0] = null;
  assert.deepEqual(normalizeChart(day, '1d').baseline.price, 90);
});

test('a saved chart is kept when the service has none for it, and a retry asks past a saved miss', async () => {
  const old = {
    symbol: 'EXON.DE',
    currency: 'EUR',
    price: 110,
    start: 108,
    points: [{ date: '2026-10-16', close: 100 }],
  };
  let answer = 404;
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    return answer === 404
      ? new Response('', { status: 404 })
      : new Response(JSON.stringify(chartBody(decodeURIComponent(new URL(url).pathname.split('/').pop()))));
  };
  await withMarkets(
    async (markets, store) => {
      store.cache.put('market-chart:v3:EXON.DE:1y', { chart: old, fetchedAt: new Date().toISOString() });
      for (let i = 0; i < 2; i++) {
        const kept = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
        assert.deepEqual([kept.points, kept.baseline, kept.stale], [old.points, null, true], 'not replaced by a miss');
      }
      assert.equal(calls.length, 2, 'and asked about again each time');
      // A miss saved for a listing is the answer for an hour, unless the person asks again.
      await assert.rejects(markets.chart({ symbol: 'GONE.DE', range: '1y' }), { status: 404 });
      answer = 200;
      await assert.rejects(markets.chart({ symbol: 'GONE.DE', range: '1y' }), { status: 404 });
      assert.equal(calls.length, 3);
      const back = await markets.chart({ symbol: 'GONE.DE', range: '1y', retry: true });
      assert.deepEqual([back.symbol, back.stale, calls.length], ['GONE.DE', false, 4]);
      // A retry of what is saved and fresh is no new request.
      await markets.chart({ symbol: 'GONE.DE', range: '1y', retry: true });
      assert.equal(calls.length, 4);
    },
    { fetchImpl },
  );
});

test('an answer with too few bars to draw never replaces the bars saved for that range', async () => {
  const saved = {
    symbol: 'EXON.DE',
    currency: 'EUR',
    price: 110,
    start: 108,
    points: [
      { date: '2026-10-15', close: 100 },
      { date: '2026-10-16', close: 101 },
    ],
  };
  // A price, but no bars.
  const quoteOnly = () => {
    const body = chartBody('EXON.DE');
    body.chart.result[0].timestamp = [];
    body.chart.result[0].indicators = { quote: [{ close: [] }] };
    return new Response(JSON.stringify(body));
  };
  for (const [kind, fetchedAt, extra] of [
    ['saved before the baseline was stated', new Date().toISOString(), {}],
    ['stated, and no longer fresh', new Date(Date.now() - 2 * 3_600_000).toISOString(), { baseline: null }],
  ]) {
    await withMarkets(
      async (markets, store) => {
        store.cache.put('market-chart:v3:EXON.DE:1y', { chart: { ...saved, ...extra }, fetchedAt });
        const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
        assert.equal(read.points.length, 2, kind);
        assert.equal(read.stale, true, kind);
        assert.equal(store.cache.get('market-chart:v3:EXON.DE:1y').chart.points.length, 2, kind);
      },
      { fetchImpl: async () => quoteOnly() },
    );
  }
});

test('an answer that covers less of the range than the bars saved leaves them, with its newer price', async () => {
  const day = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const year = Array.from({ length: 360 }, (_, i) => ({ date: day(359 - i), close: 100 + i / 10 }));
  // The latest days only, or the whole year again, as the service would send them.
  const days = n => {
    const body = chartBody('EXON.DE');
    const result = body.chart.result[0];
    result.meta.dataGranularity = '1d';
    result.timestamp = Array.from({ length: n }, (_, i) =>
      Math.floor(Date.parse(`${day(n - 1 - i)}T12:00:00Z`) / 1000),
    );
    result.indicators = { quote: [{ close: result.timestamp.map((_, i) => 120 + i / 100) }] };
    return new Response(JSON.stringify(body));
  };
  for (const [kind, fetchedAt, extra] of [
    ['saved before the baseline was stated', new Date().toISOString(), {}],
    ['stated, and no longer fresh', new Date(Date.now() - 2 * 3_600_000).toISOString(), { baseline: null }],
  ]) {
    await withMarkets(
      async (markets, store) => {
        const saved = { symbol: 'EXON.DE', currency: 'EUR', price: 110, start: 100, points: year, ...extra };
        store.cache.put('market-chart:v3:EXON.DE:1y', { chart: saved, fetchedAt });
        const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
        assert.deepEqual([read.points.length, read.points[0].date, read.stale], [360, day(359), true], kind);
        assert.equal(read.price, 140.5, `${kind}: the price is the newer one`);
        assert.equal(store.cache.get('market-chart:v3:EXON.DE:1y').chart.points.length, 360, kind);
      },
      { fetchImpl: async () => days(2) },
    );
  }
  // The whole year again replaces what was saved.
  await withMarkets(
    async (markets, store) => {
      const stale = new Date(Date.now() - 2 * 3_600_000).toISOString();
      store.cache.put('market-chart:v3:EXON.DE:1y', {
        chart: { symbol: 'EXON.DE', currency: 'EUR', price: 110, start: 100, points: year, baseline: null },
        fetchedAt: stale,
      });
      const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
      assert.deepEqual([read.points.length, read.points[0].close, read.stale], [355, 120, false]);
    },
    { fetchImpl: async () => days(355) },
  );
});

test('a thin answer for another listing or currency leaves the bars saved whole, price and all', async () => {
  const day = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const year = Array.from({ length: 360 }, (_, i) => ({ date: day(359 - i), close: 100 + i / 10 }));
  const saved = {
    symbol: 'EXON.DE',
    currency: 'EUR',
    price: 110,
    start: 100,
    points: year,
    baseline: { kind: 'first', date: day(359), time: null, price: 100, whole: true },
    interval: '1d',
    at: '2026-10-20T09:00:00.000Z',
    date: '2026-10-20',
  };
  // A price alone (no bars), in dollars at 170.
  const thin = (symbol, currency) => {
    const body = chartBody(symbol, currency);
    body.chart.result[0].meta.regularMarketPrice = 170;
    body.chart.result[0].timestamp = [];
    body.chart.result[0].indicators = { quote: [{ close: [] }] };
    return new Response(JSON.stringify(body));
  };
  for (const [symbol, currency] of [
    ['EXON.DE', 'USD'],
    ['EXON.L', 'EUR'],
  ]) {
    await withMarkets(
      async (markets, store) => {
        const stale = new Date(Date.now() - 2 * 3_600_000).toISOString();
        store.cache.put('market-chart:v3:EXON.DE:1y', { chart: saved, fetchedAt: stale });
        const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
        assert.deepEqual(
          [read.symbol, read.currency, read.price, read.at, read.date, read.baseline.price, read.points.length],
          ['EXON.DE', 'EUR', 110, saved.at, saved.date, 100, 360],
          `${symbol} in ${currency}`,
        );
        assert.equal(read.stale, true);
      },
      { fetchImpl: async () => thin(symbol, currency) },
    );
  }
  // The same listing and currency brings its newer price, time and day.
  await withMarkets(
    async (markets, store) => {
      store.cache.put('market-chart:v3:EXON.DE:1y', {
        chart: saved,
        fetchedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      });
      const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
      assert.deepEqual([read.currency, read.price, read.points.length], ['EUR', 170, 360]);
      assert.equal(read.date, new Date((1792497600 + 3600) * 1000).toISOString().slice(0, 10));
    },
    { fetchImpl: async () => thin('EXON.DE', 'EUR') },
  );
  // The same listing with a time older than the saved one, or none, leaves them whole too.
  for (const time of [1792400000, null]) {
    await withMarkets(
      async (markets, store) => {
        store.cache.put('market-chart:v3:EXON.DE:1y', {
          chart: saved,
          fetchedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        });
        const read = await markets.chart({ symbol: 'EXON.DE', range: '1y' });
        assert.deepEqual([read.price, read.at, read.date], [110, saved.at, saved.date], `time ${time}`);
      },
      {
        fetchImpl: async () => {
          const body = await thin('EXON.DE', 'EUR').json();
          body.chart.result[0].meta.regularMarketTime = time;
          return new Response(JSON.stringify(body));
        },
      },
    );
  }
});

test('a chart saved before its price’s day was stated says it is unknown, and is read again when it can be', async () => {
  const legacy = {
    symbol: 'EXON.DE',
    currency: 'EUR',
    price: 110,
    start: 100,
    points: [
      { date: '2026-10-16', close: 100 },
      { date: '2026-10-19', close: 110 },
    ],
    baseline: { kind: 'first', date: '2026-10-16', time: null, price: 100, whole: true },
    interval: '1d',
    // A time once read from a missing one.
    at: '1970-01-01T00:00:00.000Z',
  };
  let calls = 0;
  await withMarkets(
    async (markets, store) => {
      store.cache.put('market-chart:v3:EXON.DE:5d', { chart: legacy, fetchedAt: new Date().toISOString() });
      const kept = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
      assert.equal(calls, 1, 'just saved, but asked again for what it lacks');
      assert.deepEqual([kept.at, kept.date, kept.stale, kept.points.length], [null, null, true, 2]);
    },
    {
      fetchImpl: async () => {
        calls++;
        return new Response('', { status: 500 });
      },
    },
  );
  await withMarkets(async (markets, store) => {
    store.cache.put('market-chart:v3:EXON.DE:5d', { chart: legacy, fetchedAt: new Date().toISOString() });
    const read = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
    assert.ok(read.date && read.at && Date.parse(read.at) > 0);
  });
});

test('a chart saved before the baseline was stated says none, and is read again when it can be', async () => {
  let online = true;
  const old = {
    symbol: 'EXON.DE',
    currency: 'EUR',
    price: 110,
    start: 108,
    points: [{ date: '2026-10-16', close: 100 }],
  };
  const saved = { chart: old, fetchedAt: new Date().toISOString() };
  await withMarkets(
    async (markets, store, calls) => {
      store.cache.put('market-chart:v3:EXON.DE:5d', saved);
      // Just saved, but asked about again for what it lacks.
      const read = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
      assert.equal(calls.length, 1);
      assert.equal(read.baseline.kind, 'before');
      const again = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
      assert.deepEqual([calls.length, again.baseline.kind], [1, 'before'], 'now kept with it');
      store.cache.put('market-chart:v3:EXON.DE:5d', saved);
      online = false;
      const offline = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
      assert.deepEqual([offline.baseline, offline.interval, offline.stale], [null, null, true]);
      assert.equal(offline.points.length, 1);
    },
    { enabled: () => online },
  );
  await withMarkets(
    async (markets, store) => {
      store.cache.put('market-chart:v3:EXON.DE:5d', saved);
      const kept = await markets.chart({ symbol: 'EXON.DE', range: '5d' });
      assert.deepEqual([kept.baseline, kept.stale], [null, true], 'the service not answering');
    },
    { fetchImpl: async () => new Response('', { status: 500 }) },
  );
});
