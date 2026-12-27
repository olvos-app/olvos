// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// After a sale: the price's move 30, 90 and 365 days on, from saved closes. Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createPriceHistory } from '../../../server/markets/pricehistory.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { addDays } from '../../../shared/core/period.mjs';
import {
  AFTER_DAYS,
  afterSale,
  benchmarkFrom,
  followedSales,
  salesOf,
} from '../../../shared/investments/aftersale.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
import { until } from '../../lib/until.mjs';

const today = '2026-11-18';
/** Closes on weekdays from a start date: `priceOn(date)` gives the adjusted close. */
const series = (from, to, priceOn) => {
  const rows = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      rows.push({ date, close: String(priceOn(date) * 2), adjClose: String(priceOn(date)) });
    }
  }
  return rows;
};
const within = (rows, from, to) => rows.filter(row => row.date >= from && row.date <= to);

test('the move after a sale is measured from the close on the day sold, only once each day has passed', () => {
  // Sold on a Sunday at 100 (Friday's close); 110 a month on, 120 three months on, 90 at the latest close.
  const soldOn = '2026-05-03';
  const closes = series('2026-04-20', '2026-11-17', date =>
    date <= soldOn ? 100 : date <= addDays(soldOn, 30) ? 110 : date <= addDays(soldOn, 90) ? 120 : 90,
  );
  const asked = [];
  const result = afterSale({
    sales: [{ name: 'Synthetic Corp', symbol: 'SYN', currency: 'EUR', soldOn }],
    prices: (sale, from, to) => {
      asked.push([sale.symbol, from, to]);
      return { status: 'ready', rows: within(closes, from, to) };
    },
    today,
  });
  assert.deepEqual(asked, [['SYN', '2026-04-27', '2026-11-17']]);
  assert.deepEqual(result.rows, [
    {
      name: 'Synthetic Corp',
      symbol: 'SYN',
      soldOn,
      status: 'ready',
      after: { 30: 10, 90: 20, 365: null },
      latest: { move: -10, date: '2026-11-17' },
    },
  ]);
  assert.deepEqual(result.summary, [
    { days: 30, known: 1, higher: 1, average: 10 },
    { days: 90, known: 1, higher: 1, average: 20 },
    { days: 365, known: 0, higher: 0, average: null },
  ]);
  assert.deepEqual(AFTER_DAYS, [30, 90, 365]);
});

test('a rise too small to show still counts as higher; figures are rounded only for showing', () => {
  const soldOn = '2026-05-04';
  const rows = series('2026-04-20', '2026-11-17', date => (date <= soldOn ? 100 : 100.04));
  const result = afterSale({
    sales: [{ name: 'Barely up', symbol: 'TINY', currency: 'EUR', soldOn }],
    prices: (sale, from, to) => ({ status: 'ready', rows: within(rows, from, to) }),
    today,
  });
  assert.equal(result.rows[0].after[30], 0);
  assert.deepEqual(result.summary[0], { days: 30, known: 1, higher: 1, average: 0 });
});

test('adjusted closes are used, so a split after the sale is not read as a fall', () => {
  // Raw closes halve on a 2-for-1 split; the adjusted ones don't.
  const rows = series('2026-01-01', '2026-11-17', () => 50).map(row => ({
    ...row,
    close: row.date < '2026-03-01' ? '100' : '50',
  }));
  const result = afterSale({
    sales: [{ name: 'Split Synthetic', symbol: 'SPL', currency: 'USD', soldOn: '2026-02-10' }],
    prices: (sale, from, to) => ({ status: 'ready', rows: within(rows, from, to) }),
    today,
  });
  assert.deepEqual(result.rows[0].after, { 30: 0, 90: 0, 365: null });
});

test('sales the same day count once; today’s and unpriced sales are said plainly; the summary averages what is known', () => {
  const up = series('2025-01-01', '2026-11-17', date => (date <= '2025-06-02' ? 100 : 130));
  const down = series('2025-01-01', '2026-11-17', date => (date <= '2025-06-02' ? 100 : 80));
  const flat = series('2025-01-01', '2026-11-17', () => 100);
  const book = { UP: up, DOWN: down, FLAT: flat };
  const result = afterSale({
    sales: [
      { name: 'Up', symbol: 'UP', currency: 'EUR', soldOn: '2025-06-02' },
      { name: 'Up again the same day', symbol: 'UP', currency: 'EUR', soldOn: '2025-06-02' },
      { name: 'Down', symbol: 'DOWN', currency: 'EUR', soldOn: '2025-06-02' },
      { name: 'Flat', symbol: 'FLAT', currency: 'EUR', soldOn: '2025-06-02' },
      { name: 'Being fetched', symbol: 'WAIT', currency: 'EUR', soldOn: '2026-03-02' },
      { name: 'Unknown to the price service', symbol: 'NONE', currency: 'EUR', soldOn: '2026-03-02' },
      { name: 'Prices start after the sale', symbol: 'LATE', currency: 'EUR', soldOn: '2026-03-02' },
      { name: 'Sold today', symbol: 'UP', currency: 'EUR', soldOn: today },
    ],
    prices: (sale, from, to) =>
      sale.symbol === 'WAIT'
        ? { status: 'waiting', rows: [] }
        : sale.symbol === 'NONE'
          ? { status: 'missing', rows: [] }
          : sale.symbol === 'LATE'
            ? {
                status: 'ready',
                rows: within(
                  series('2026-06-01', '2026-11-17', () => 10),
                  from,
                  to,
                ),
              }
            : { status: 'ready', rows: within(book[sale.symbol], from, to) },
    today,
  });
  assert.deepEqual(
    result.rows.map(row => [row.name, row.status, row.after[365]]),
    [
      ['Being fetched', 'waiting', null],
      ['Unknown to the price service', 'missing', null],
      ['Prices start after the sale', 'missing', null],
      ['Up', 'ready', 30],
      ['Down', 'ready', -20],
      ['Flat', 'ready', 0],
    ],
  );
  assert.equal(result.waiting, 1);
  // Higher counts only a rise; flat is not "higher". The average is over the three known.
  assert.deepEqual(result.summary[2], { days: 365, known: 3, higher: 1, average: 3.3 });
  assert.equal(result.rows.find(row => row.name === 'Prices start after the sale').latest, null);
});

test('only sales whose listing can be followed are taken: long, unleveraged shares and funds in the period', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(a => a.id === 'ibkr'),
      id: 'broker',
      name: 'Synthetic broker',
      currency: 'USD',
      amount: '1000.00',
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-03-31T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    store.sources.put({ id: 'sample', providerId: 'sample' }, {});
    const trade = (symbol, closedAt, extra = {}) => ({
      externalId: `${symbol}-${closedAt}`,
      symbol,
      name: `${symbol} Synthetic`,
      openedAt: '2026-01-05T10:00:00Z',
      closedAt,
      pnl: '10.00',
      invested: '100.00',
      assetClass: 'Stock',
      ...extra,
    });
    store.sources.putDetails('sample', {
      version: 1,
      fetchedAt: '2026-03-31T09:00:00Z',
      positions: [],
      trades: [
        trade('LONG', '2026-03-02T10:00:00Z', { direction: 'Long', leverage: 1 }),
        trade('PLAIN', '2026-03-03T10:00:00Z', { assetClass: 'STK' }),
        // What it is isn't said by the source: not taken for a share.
        trade('UNSAID', '2026-03-03T11:00:00Z', { assetClass: undefined }),
        trade('BLANK', '2026-03-03T12:00:00Z', { assetClass: ' ' }),
        trade('OPTION', '2026-03-03T13:00:00Z', { assetClass: 'OPT' }),
        // A class the source gave that names nothing we know is still unknown.
        trade('OTHER', '2026-03-03T14:00:00Z', { assetClass: 'Other' }),
        trade('ODD', '2026-03-03T15:00:00Z', { assetClass: 'Structured note' }),
        trade('MIXED', '2026-03-03T16:00:00Z', { assetClass: 'Stock', sourceAssetClass: 'CFD' }),
        trade('EUROS', '2026-03-04T10:00:00Z', { currency: 'EUR' }),
        trade('SHORT', '2026-03-05T10:00:00Z', { direction: 'Short' }),
        trade('LEVER', '2026-03-06T10:00:00Z', { direction: 'Long', leverage: 5 }),
        trade('CFD', '2026-03-07T10:00:00Z', { assetClass: 'CFD' }),
        // A coin is followed as its market against the currency it was sold for, never by its bare letters.
        trade('BTC', '2026-03-08T10:00:00Z', { assetClass: 'Crypto', closePrice: 64000.5 }),
        trade('eth', '2026-03-08T11:00:00Z', { assetClass: 'Crypto', currency: 'EUR' }),
        // Sold for another coin: there is no market in money to follow.
        trade('DOT', '2026-03-08T11:30:00Z', { assetClass: 'Crypto', currency: 'USDT' }),
        // Not a plain coin symbol, a coin held short, or a coin said to be something else too: left out.
        trade('BTC/USDT', '2026-03-08T12:00:00Z', { assetClass: 'Crypto' }),
        trade('SOL', '2026-03-08T13:00:00Z', { assetClass: 'Crypto', direction: 'Short' }),
        trade('ADA', '2026-03-08T14:00:00Z', { assetClass: 'Crypto', sourceAssetClass: 'CFD' }),
        // Not shares, funds or coins: their symbols aren't market listings, whatever shares the same letters.
        trade('GOLD', '2026-03-10T10:00:00Z', { assetClass: 'Commodity' }),
        trade('EURUSD', '2026-03-11T10:00:00Z', { assetClass: 'Forex' }),
        trade('SPX500', '2026-03-12T10:00:00Z', { assetClass: 'Index' }),
        trade('BUND', '2026-03-13T10:00:00Z', { assetClass: 'Bond' }),
        // Results reported in the account's currency; the listing trades in another, which is what names it.
        trade('NATIVE', '2026-03-14T10:00:00Z', { currency: 'EUR', quoteCurrency: 'USD' }),
        { ...trade('TRACKER', '2026-03-15T10:00:00Z'), name: 'Synthetic World UCITS ETF' },
        trade('EARLY', '2026-01-20T10:00:00Z'),
        { ...trade('', '2026-03-09T10:00:00Z'), symbol: undefined },
      ],
      copies: [],
      // The buy knows the ISIN the closed trade leaves out.
      activities: [{ kind: 'TradeOpen', symbol: 'NATIVE', date: '2026-01-02', isin: 'FR0000121014' }],
      balances: [],
      coverage: {},
      warnings: [],
    });
    const analytics = createAnalytics(store, { today: () => '2026-04-01' });
    assert.deepEqual(analytics.sales({ from: '2026-03-01', to: '2026-03-31' }), [
      {
        accountId: 'broker',
        name: 'LONG Synthetic',
        symbol: 'LONG',
        logo: { symbol: 'LONG', crypto: false },
        currency: 'USD',
        soldOn: '2026-03-02',
      },
      {
        accountId: 'broker',
        name: 'PLAIN Synthetic',
        symbol: 'PLAIN',
        logo: { symbol: 'PLAIN', crypto: false },
        currency: 'USD',
        soldOn: '2026-03-03',
      },
      {
        accountId: 'broker',
        name: 'EUROS Synthetic',
        symbol: 'EUROS',
        logo: { symbol: 'EUROS', crypto: false },
        currency: 'EUR',
        soldOn: '2026-03-04',
      },
      {
        accountId: 'broker',
        name: 'BTC Synthetic',
        symbol: 'BTC-USD',
        logo: { symbol: 'BTC', crypto: true },
        currency: 'USD',
        soldOn: '2026-03-08',
        soldFor: 64000.5,
      },
      {
        accountId: 'broker',
        name: 'eth Synthetic',
        symbol: 'ETH-EUR',
        logo: { symbol: 'ETH', crypto: true },
        currency: 'EUR',
        soldOn: '2026-03-08',
      },
      {
        accountId: 'broker',
        name: 'NATIVE Synthetic',
        symbol: 'NATIVE',
        logo: { symbol: 'NATIVE', crypto: false, isin: 'FR0000121014' },
        currency: 'USD',
        soldOn: '2026-03-14',
      },
      {
        accountId: 'broker',
        name: 'Synthetic World UCITS ETF',
        symbol: 'TRACKER',
        logo: { symbol: 'TRACKER', crypto: false },
        currency: 'USD',
        soldOn: '2026-03-15',
      },
    ]);
  });
});

test('a coin whose market close is nowhere near the price it was sold at is some other coin: nothing is said', () => {
  const closes = series('2025-01-01', '2026-11-17', () => 100);
  const prices = (sale, from, to) => ({ status: 'ready', rows: within(closes, from, to) });
  const sale = soldFor => ({
    name: 'Coin',
    symbol: 'COIN-USD',
    currency: 'USD',
    soldOn: '2026-05-07',
    ...(soldFor ? { soldFor } : {}),
  });
  const status = soldFor => afterSale({ sales: [sale(soldFor)], prices, today }).rows[0].status;
  // Within half to double of the day's close (the sale happened some time that day): followed.
  assert.deepEqual([status(100), status(60), status(190), status(undefined)], ['ready', 'ready', 'ready', 'ready']);
  // A hundredth or a hundred times the close: a namesake. Its moves are not shown, and not counted.
  assert.deepEqual([status(1), status(10000)], ['missing', 'missing']);
  const namesake = afterSale({ sales: [sale(1)], prices, today });
  assert.deepEqual(namesake.rows[0].after, { 30: null, 90: null, 365: null });
  assert.equal(
    namesake.summary.every(s => s.known === 0),
    true,
  );
});

test('past sixty sales the older ones are counted as left out, not silently dropped; awaited prices show nothing yet', () => {
  const closes = series('2025-01-01', '2026-11-17', () => 100);
  const sales = Array.from({ length: 70 }, (_, i) => ({
    name: `Sale ${i}`,
    symbol: `S${i}`,
    currency: 'EUR',
    soldOn: addDays('2026-01-05', i),
  }));
  const many = afterSale({
    sales,
    prices: (sale, from, to) => ({ status: 'ready', rows: within(closes, from, to) }),
    today,
  });
  assert.equal(many.rows.length, 60);
  assert.equal(many.omitted, 10);
  assert.equal(many.rows[0].name, 'Sale 69');
  assert.equal(many.rows.at(-1).name, 'Sale 10');
  const { followed, omitted } = followedSales(sales, today);
  assert.deepEqual(
    followed.map(sale => sale.name),
    many.rows.map(row => row.name),
  );
  assert.equal(omitted, 10);
  assert.equal(
    afterSale({ sales: sales.slice(0, 5), prices: () => ({ status: 'ready', rows: [] }), today }).omitted,
    0,
  );
  const waiting = afterSale({
    sales: [{ name: 'Half fetched', symbol: 'HALF', currency: 'EUR', soldOn: '2026-05-07' }],
    prices: (sale, from, to) => ({ status: 'waiting', rows: within(closes, from, to) }),
    today,
  });
  assert.deepEqual(waiting.rows[0].status, 'waiting');
  assert.equal(waiting.waiting, 1);
});

test('a sale’s prices are awaited until fetched as far back as the sale, and the fetch starts at once', async () => {
  await withStore(async store => {
    let asked = 0;
    let release = () => {};
    let held = Promise.resolve();
    const days = ['2026-04-27', '2026-05-07', '2026-06-08', '2026-10-01', '2026-11-16'];
    const priceHistory = createPriceHistory(store, {
      now: () => new Date('2026-11-18T12:00:00Z'),
      pause: 0,
      fetchImpl: async url => {
        asked++;
        await held;
        if (String(url).includes('NONE')) return new Response('{}', { status: 404 });
        const from = Number(new URL(url).searchParams.get('period1')) * 1000;
        const kept = days.filter(day => Date.parse(day) >= from - 86_400_000);
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  meta: { currency: 'USD' },
                  timestamp: kept.map(day => Date.parse(day) / 1000),
                  indicators: { quote: [{ close: kept.map(() => 50) }], adjclose: [{ adjclose: kept.map(() => 50) }] },
                  events: {},
                },
              ],
            },
          }),
        );
      },
    });
    store.save(emptyWorkspace());
    const sources = createSources(store, {
      prices: { enabled: () => true, quotes: async () => ({}) },
      priceHistory,
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-11-01' }) },
    });
    const settled = async symbol => {
      await until(() => !priceHistory.pending(symbol, 'USD'), `the history of ${symbol}`);
    };
    // First asked: nothing saved, the fetch starts by itself, and the answer is "awaited".
    held = new Promise(resolve => (release = resolve));
    assert.deepEqual(sources.pricesAfterSale({ symbol: 'SYN', currency: 'USD' }, '2026-10-01', '2026-11-17'), {
      status: 'waiting',
      rows: [],
    });
    assert.equal(priceHistory.pending('SYN', 'USD'), true);
    release();
    await settled('SYN');
    assert.ok(asked > 0, 'the history was asked for without waiting for the scheduler');
    const recent = sources.pricesAfterSale({ symbol: 'SYN', currency: 'USD' }, '2026-10-01', '2026-11-17');
    assert.equal(recent.status, 'ready');
    assert.deepEqual(
      recent.rows.map(row => row.date),
      ['2026-10-01', '2026-11-16'],
    );
    // An earlier sale needs older history: awaited again, not "missing", although recent prices are saved.
    held = new Promise(resolve => (release = resolve));
    assert.deepEqual(sources.pricesAfterSale({ symbol: 'SYN', currency: 'USD' }, '2026-05-01', '2026-11-17'), {
      status: 'waiting',
      rows: [],
    });
    release();
    await settled('SYN');
    const older = sources.pricesAfterSale({ symbol: 'SYN', currency: 'USD' }, '2026-05-01', '2026-11-17');
    assert.equal(older.status, 'ready');
    assert.equal(older.rows[0].date, '2026-05-07');
    // Two sales of one listing: the range of both is asked for before any fetch, so the fetch reaches the earlier one.
    const twice = [
      { symbol: 'TWO', currency: 'USD', soldOn: '2026-10-05' },
      { symbol: 'TWO', currency: 'USD', soldOn: '2026-05-10' },
    ];
    const from = sale => addDays(sale.soldOn, -6);
    held = Promise.resolve();
    sources.trackSales(twice, from);
    assert.equal(sources.pricesAfterSale(twice[0], from(twice[0]), '2026-11-17').status, 'waiting');
    await settled('TWO');
    const early = sources.pricesAfterSale(twice[1], from(twice[1]), '2026-11-17');
    assert.equal(early.status, 'ready');
    assert.equal(early.rows[0].date, '2026-05-07');
    // History asked for from an earlier date while a fetch is under way: that fetch doesn't settle it.
    const askedBefore = asked;
    held = new Promise(resolve => (release = resolve));
    assert.equal(
      sources.pricesAfterSale({ symbol: 'MID', currency: 'USD' }, '2026-10-01', '2026-11-17').status,
      'waiting',
    );
    await until(() => asked > askedBefore, 'the shorter fetch');
    priceHistory.track('MID', 'USD', '2026-05-01');
    release();
    await until(() => store.prices.get('MID', 'USD').status === 'ready', 'the shorter history saved');
    assert.equal(
      priceHistory.pending('MID', 'USD'),
      true,
      'the shorter fetch finished, but the request is not covered',
    );
    held = Promise.resolve();
    assert.equal(
      sources.pricesAfterSale({ symbol: 'MID', currency: 'USD' }, '2026-05-01', '2026-11-17').status,
      'waiting',
    );
    await settled('MID');
    assert.equal(
      sources.pricesAfterSale({ symbol: 'MID', currency: 'USD' }, '2026-05-01', '2026-11-17').rows[0].date,
      '2026-05-07',
    );
    // Prices entered by hand are all there is: read from the account that holds the fund, never awaited, and no price
    // service is asked. A shared history of the same code is not read for it.
    const { accountId } = await sources.holdings.add({
      symbol: 'HAND',
      name: 'Synthetic hand fund',
      assetClass: 'Fund',
      currency: 'USD',
      quantity: 1,
      price: 10,
      date: '2026-05-01',
    });
    await sources.holdings.setPrice({ symbol: 'HAND', currency: 'USD', price: 10, date: '2026-05-03' });
    await sources.holdings.setPrice({ symbol: 'HAND', currency: 'USD', price: 12, date: '2026-06-03' });
    const askedBeforeHand = asked;
    const sale = { accountId, symbol: 'HAND', currency: 'USD', soldOn: '2026-05-03' };
    sources.trackSales([sale], from);
    const byHand = sources.pricesAfterSale(sale, from(sale), '2026-11-17');
    assert.equal(byHand.status, 'ready');
    assert.deepEqual(
      byHand.rows.map(row => [row.date, row.close]),
      [
        ['2026-05-03', '10'],
        ['2026-06-03', '12'],
      ],
    );
    assert.equal(priceHistory.pending('HAND', 'USD'), false);
    assert.equal(asked, askedBeforeHand);
    const before = asked;
    assert.equal(
      sources.pricesAfterSale({ symbol: 'SYN', currency: 'XXX' }, '2026-05-01', '2026-11-17').status,
      'missing',
    );
    assert.equal(
      createSources(store, { prices: { enabled: () => false }, priceHistory }).pricesAfterSale(
        { symbol: 'SYN', currency: 'USD' },
        '2026-05-01',
        '2026-11-17',
      ).status,
      'missing',
    );
    assert.equal(asked, before);
  });
});

test('with a benchmark, each sale has its move over the same days, and the summary how often the price did better', () => {
  const soldOn = '2026-05-03';
  // The sold price: 100, then 110 a month on, 120 three months on. The benchmark: 50, then 52.5 (+5%), then 66 (+32%).
  const closes = series('2026-04-20', '2026-11-17', date =>
    date <= soldOn ? 100 : date <= addDays(soldOn, 30) ? 110 : 120,
  );
  const index = series('2026-04-20', '2026-11-17', date =>
    date <= soldOn ? 50 : date <= addDays(soldOn, 30) ? 52.5 : 66,
  );
  const sales = [{ name: 'Synthetic Corp', symbol: 'SYN', currency: 'EUR', soldOn }];
  const result = afterSale({
    sales,
    prices: (sale, from, to) => ({ status: 'ready', rows: within(closes, from, to) }),
    today,
    benchmark: { status: 'ready', rows: index },
  });
  assert.deepEqual(result.rows[0].after, { 30: 10, 90: 20, 365: null });
  assert.deepEqual(result.rows[0].benchmark, { 30: 5, 90: 32, 365: null });
  assert.deepEqual(
    result.summary.map(s => [s.days, s.compared, s.ahead]),
    [
      [30, 1, 1],
      [90, 1, 0],
      [365, 0, 0],
    ],
  );
  assert.equal(result.benchmark, 'ready');
  assert.equal(benchmarkFrom(sales, today), '2026-04-27');
  const waiting = afterSale({
    sales,
    prices: (sale, from, to) => ({ status: 'ready', rows: within(closes, from, to) }),
    today,
    benchmark: { status: 'loading', rows: [] },
  });
  assert.equal(waiting.benchmark, 'loading');
  assert.equal('benchmark' in waiting.rows[0], false);
});

test('the benchmark is compared in each sale’s own currency, and only over the same stretch of days', () => {
  const soldOn = '2026-05-03';
  const closes = series('2026-04-20', '2026-11-17', date => (date <= soldOn ? 100 : 110));
  const index = series('2026-04-20', '2026-11-17', date => (date <= soldOn ? 50 : 52.5));
  const sale = currency => ({ name: 'Synthetic Corp', symbol: 'SYN', currency, soldOn });
  const prices = (s, from, to) => ({ status: 'ready', rows: within(closes, from, to) });
  // A currency with no benchmark rows (no exchange rates for every day) is not compared.
  const noRates = afterSale({
    sales: [sale('GBP')],
    prices,
    today,
    benchmark: { status: 'ready', byCurrency: { GBP: null } },
  });
  assert.deepEqual(noRates.rows[0].benchmark, { 30: null, 90: null, 365: null });
  assert.equal(noRates.summary[0].compared, 0);
  const inEur = afterSale({
    sales: [sale('EUR')],
    prices,
    today,
    benchmark: { status: 'ready', byCurrency: { EUR: index } },
  });
  assert.equal(inEur.rows[0].benchmark[30], 5);
  // A benchmark whose history stops days earlier would measure a shorter stretch: that stretch isn't compared.
  const lagging = within(index, '2026-04-20', addDays(addDays(soldOn, 30), -6));
  const late = afterSale({
    sales: [sale('EUR')],
    prices,
    today,
    benchmark: { status: 'ready', byCurrency: { EUR: lagging } },
  });
  assert.equal(late.rows[0].benchmark[30], null);
});

test('a holding’s sales: by any of its listings, a coin by its market too, and nothing else', () => {
  const sale = (symbol, currency) => ({ name: symbol, symbol, currency, soldOn: '2026-05-03' });
  const sales = [
    sale('VWCE', 'EUR'),
    sale('VWCE.DE', 'EUR'),
    sale('BTC-EUR', 'EUR'),
    sale('BTCX', 'USD'),
    sale('AAPL', 'USD'),
  ];
  const names = list => list.map(s => s.symbol);
  assert.deepEqual(names(salesOf(sales, ['VWCE', 'VWCE.DE'])), ['VWCE', 'VWCE.DE']);
  // A coin held as BTC (or btc) is sold and followed as BTC-EUR; other letters starting alike are not it.
  assert.deepEqual(names(salesOf(sales, ['btc'])), ['BTC-EUR']);
  assert.deepEqual(names(salesOf(sales, ['MSFT'])), []);
  assert.equal(salesOf(sales, undefined).length, 5);
  assert.equal(salesOf(sales, [42, '']).length, 5);
});
