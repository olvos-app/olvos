// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One account read as figures: what its change is made of, its portfolios, holdings, gains and history pages.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  accountReturnData,
  downsample,
  explainChange,
  historyPage,
  holdings,
  inAccount,
  portfolios,
  realizedByPortfolio,
  unvaluedPositions,
} from '../../../server/accounts/accountinsights.mjs';
import { cashMovementCoverage, completeCashPeriod } from '../../../server/storage/coverage.mjs';
import {
  combineChanges,
  earnedOf,
  missingFromTotal,
  portfoliosAcross,
  realizedAcross,
  scaleChange,
  sortedBy,
} from '../../../shared/accounts/combined.mjs';
import { ownedIn } from '../../../shared/core/domain.mjs';

const balance = (date, total) => ({ date, accounts: [{ currency: 'USD', total, invested: '0', pnl: '0', cash: '0' }] });
const details = () => ({
  balances: [balance('2026-09-30', '1000.00'), balance('2026-10-15', '1500.00'), balance('2026-10-27', '1600.00')],
  trades: [
    { closedAt: '2026-10-05T10:00:00Z', pnl: '40.00', currency: 'USD', copyName: 'Alice', name: 'A', symbol: 'A' },
    { closedAt: '2026-10-06T10:00:00Z', pnl: '-10.00', currency: 'USD', copyName: 'Alice', name: 'B', symbol: 'B' },
    { closedAt: '2026-09-01T10:00:00Z', pnl: '999.00', currency: 'USD', copyName: null, name: 'C', symbol: 'C' },
  ],
  activities: [
    { date: '2026-10-09T10:00:00Z', kind: 'Deposit', amount: '500.00', currency: 'USD', description: 'Card' },
    { date: '2026-10-10T10:00:00Z', kind: 'Dividend', amount: '5.00', currency: 'USD', description: 'MSFT' },
    { date: '2026-10-11T10:00:00Z', kind: 'Tax', amount: '-1.00', currency: 'USD', description: 'SDRT' },
    { date: '2026-10-12T10:00:00Z', kind: 'TradeOpen', amount: '-100.00', currency: 'USD', description: 'Buy' },
  ],
  imports: [{ period: { from: '2026-10-01', to: '2026-10-27' } }],
  positions: [
    {
      symbol: 'MU',
      name: 'Micron',
      assetClass: 'Stock',
      invested: '100.00',
      pnl: '10.00',
      currency: 'USD',
      copyName: 'Alice',
    },
    {
      symbol: 'MU',
      name: 'Micron',
      assetClass: 'Stock',
      invested: '50.00',
      pnl: '-5.00',
      currency: 'USD',
      copyName: null,
    },
    { symbol: 'TSM', name: 'TSMC', invested: '200.00', pnl: '0.00', currency: 'USD', copyName: 'Bob' },
  ],
  copies: [{ name: 'Alice', cash: '20.00' }],
});

const half = { id: 'half', name: 'Half', currency: 'EUR', amount: '1000.00', share: 50 };
const dollarSource = { id: 'whole', name: 'Whole', currency: 'USD', amount: '1000.00' };
const rate = { USD: 0.5, EUR: 1 };
const convert = (amount, currency) => (currency in rate ? Number(amount) * rate[currency] : null);

const change = (currency, extra = {}) => ({
  currency,
  start: '100.00',
  end: '200.00',
  netDeposits: '10.00',
  realized: '-20.00',
  income: '4.00',
  fees: '2.00',
  taxes: '1.00',
  adjustments: '0.00',
  unrealized: '6.00',
  startDate: '2026-01-01',
  coverage: { from: '2026-01-01', to: '2026-01-31' },
  cashMovementsComplete: true,
  ...extra,
});

const eur = { currency: 'EUR' };
const position = (extra = {}) => ({ invested: '100', pnl: '10', currency: 'EUR', ...extra });

test('change is explained by deposits, realized P/L, income and taxes; the rest is unrealized', () => {
  const c = explainChange(details(), { from: '2026-10-01', to: '2026-10-27', currency: 'USD', today: '2026-10-28' });
  assert.equal(c.start, '1000.00');
  assert.equal(c.startDate, '2026-09-30');
  assert.equal(c.startEstimated, false);
  assert.equal(c.end, '1600.00');
  assert.equal(c.change, '600.00');
  assert.equal(c.netDeposits, '500.00');
  assert.equal(c.realized, '30.00');
  assert.equal(c.income, '5.00');
  assert.equal(c.taxes, '-1.00');
  // 600 − 500 − 30 − 5 + 1 = 66; trade open/close rows never count as flows.
  assert.equal(c.unrealized, '66.00');
  assert.equal(c.cashMovementsComplete, true);
});

test("movements in another currency count at the rate of their day, or today's, and the rest are named", () => {
  const d = details();
  d.activities.push(
    // Rates are per euro: on 10 October 1 EUR bought 1.20 USD; the latest rate is 1.10.
    { date: '2026-10-10T12:00:00Z', kind: 'Dividend', amount: '10.00', currency: 'EUR', description: 'ASML' },
    // No rate saved for this day: today's rate (1.10) is used.
    { date: '2026-10-20T12:00:00Z', kind: 'Interest', amount: '10.00', currency: 'EUR', description: 'Cash' },
    // No rate for this currency at all: named, not guessed.
    { date: '2026-10-21T12:00:00Z', kind: 'Fee', amount: '-3.00', currency: 'GBP', description: 'Stamp duty' },
  );
  const ratesOn = date => (date === '2026-10-10' ? { EUR: '1', USD: '1.20' } : { EUR: '1' });
  const c = explainChange(d, {
    from: '2026-10-01',
    to: '2026-10-27',
    currency: 'USD',
    today: '2026-10-28',
    rates: { EUR: '1', USD: '1.10' },
    ratesOn,
  });
  // 5.00 USD + 12.00 (10 EUR at 1.20) + 11.00 (10 EUR at 1.10)
  assert.equal(c.income, '28.00');
  assert.equal(c.fees, null, 'a fee without a rate leaves the total of fees unknown');
  assert.equal(c.unconverted, 1);
  // The unconverted fee stays in the remainder, 600 − 500 − 30 − 28 + 1 = 43, which is then not all market movement.
  assert.deepEqual([c.unrealized, c.unsplit], [null, '43.00']);
});

test('without any exchange rates, movements in another currency are counted as unconverted', () => {
  const d = details();
  d.activities.push({
    date: '2026-10-10T12:00:00Z',
    kind: 'Dividend',
    amount: '10.00',
    currency: 'EUR',
    description: 'ASML',
  });
  const c = explainChange(d, { from: '2026-10-01', to: '2026-10-27', currency: 'USD', today: '2026-10-28' });
  assert.equal(c.income, null, 'part of the income has no rate, so its total isn’t known');
  assert.equal(c.unconverted, 1);
});

test('a live end value is used for periods that reach today, and gaps in cash movements are reported', () => {
  const c = explainChange(details(), {
    from: '2026-10-01',
    to: '2026-10-31',
    currency: 'USD',
    currentValue: '1700.00',
    today: '2026-10-29',
  });
  assert.equal(c.end, '1700.00');
  assert.equal(c.endDate, '2026-10-29');
  assert.equal(c.cashMovementsComplete, false);
  assert.deepEqual(cashMovementCoverage(details()), { from: '2026-10-01', to: '2026-10-27' });
});

test('a holding the account counts at cost is worth its cost, and the others keep their gains rather than show as cash', () => {
  const position = (symbol, invested, pnl, extra = {}) => ({
    symbol,
    currency: 'GBP',
    invested,
    pnl,
    copyName: null,
    ...extra,
  });
  const rows = portfolios(
    { positions: [position('PRICED', '70.00', '6.00'), position('UNPRICED', '30.00', null, { valueUnknown: true })] },
    { currency: 'GBP', accountValue: '106.00' },
  );
  assert.deepEqual(
    rows.map(r => [r.name, r.value, r.pnl, r.cash]),
    [['Direct', '106.00', null, '0.00']],
  );
});

test("a gain a source didn't give leaves the portfolio unknown, and the rest is never called cash", () => {
  // A broker position with an amount and no gain: what it is worth today isn't known.
  const unknown = { symbol: 'SYN', currency: 'USD', invested: '100.00', pnl: null, copyName: null };
  const shape = rows => rows.map(r => [r.name, r.value, r.cash]);
  // More in the account than is known: the rest isn't known to be cash.
  assert.deepEqual(shape(portfolios({ positions: [unknown] }, { currency: 'USD', accountValue: '130.00' })), [
    ['Not valued', '130.00', '0.00'],
    ['Direct', null, '0.00'],
  ]);
  // Less than the amount paid: the portfolio isn't shown as worth more than the account.
  assert.deepEqual(shape(portfolios({ positions: [unknown] }, { currency: 'USD', accountValue: '80.00' })), [
    ['Not valued', '80.00', '0.00'],
    ['Direct', null, '0.00'],
  ]);
  // A copied portfolio with one unknown gain and its own cash: unknown as a whole; a known direct one keeps its worth.
  const rows = portfolios(
    {
      positions: [
        { symbol: 'A', currency: 'USD', invested: '100.00', pnl: '20.00', copyName: 'Synthetic investor' },
        { ...unknown, copyName: 'Synthetic investor' },
        { symbol: 'B', currency: 'USD', invested: '50.00', pnl: '5.00', copyName: null },
      ],
      copies: [{ name: 'Synthetic investor', cash: '10.00' }],
    },
    { currency: 'USD', accountValue: '300.00' },
  );
  assert.deepEqual(shape(rows), [
    ['Not valued', '245.00', '0.00'],
    ['Direct', '55.00', '0.00'],
    ['Synthetic investor', null, '10.00'],
  ]);
  // With no account value to go by, nothing is made up as a remainder.
  assert.deepEqual(shape(portfolios({ positions: [unknown] }, { currency: 'USD', accountValue: null })), [
    ['Direct', null, '0.00'],
  ]);
  // Unknown worth counts as not valued, so a mix built from these holdings says it is incomplete.
  assert.equal(unvaluedPositions({ positions: [unknown] }, { currency: 'USD' }), 1);
  // Crypto without the mark that says its amount is today's value still counts at that amount.
  assert.deepEqual(
    shape(
      portfolios(
        { positions: [{ ...unknown, assetClass: 'Crypto', openPrice: null }] },
        { currency: 'USD', accountValue: '100.00' },
      ),
    ),
    [['Direct', '100.00', '0.00']],
  );
  assert.equal(
    unvaluedPositions({ positions: [{ ...unknown, assetClass: 'Crypto', openPrice: null }] }, { currency: 'USD' }),
    0,
  );
  // An amount that is already today's value (a crypto wallet) is believed.
  assert.deepEqual(
    shape(
      portfolios({ positions: [{ ...unknown, investedIsValue: true }] }, { currency: 'USD', accountValue: '100.00' }),
    ),
    [['Direct', '100.00', '0.00']],
  );
});

test('portfolios add up to the account value with leftover cash shown separately', () => {
  const rows = portfolios(details(), { currency: 'USD', accountValue: '500.00' });
  assert.deepEqual(
    rows.map(r => [r.name, r.value]),
    [
      ['Bob', '200.00'],
      ['Alice', '130.00'],
      ['Cash', '125.00'],
      ['Direct', '45.00'],
    ],
  );
  assert.equal(
    rows.reduce((s, r) => s + Number(r.value), 0),
    500,
  );
  // The remainder is marked, so the app can name it in the reader's language and never mistakes a portfolio called Cash.
  assert.deepEqual(
    rows.filter(r => r.rest).map(r => [r.name, r.rest]),
    [['Cash', 'cash']],
  );
});

test('holdings combine the same instrument across portfolios', () => {
  const rows = holdings(details(), { currency: 'USD' });
  assert.equal(rows[0].symbol, 'TSM');
  const mu = rows.find(r => r.symbol === 'MU');
  assert.equal(mu.value, '155.00');
  assert.equal(mu.positions, 2);
  assert.deepEqual(mu.portfolios.sort(), ['Alice', 'Direct']);
  assert.deepEqual(mu.strategies.sort(), ['copied', 'direct']);
  assert.notEqual(mu.assetClass, 'Copy');
});

test('realized P/L per portfolio only counts trades closed in the period', () => {
  const rows = realizedByPortfolio(details(), { from: '2026-10-01', to: '2026-10-31', currency: 'USD' });
  assert.deepEqual(rows, [{ name: 'Alice', pnl: '30.00', trades: 2, wins: 1, unknown: 0 }]);
});

test('history pages filter by kind, period, group and text', () => {
  const cash = historyPage(details(), { kind: 'activity', from: '2026-10-01', to: '2026-10-31' });
  assert.equal(cash.total, 3);
  const trading = historyPage(details(), { kind: 'activity', group: 'trading', from: '2026-10-01', to: '2026-10-31' });
  assert.equal(trading.total, 1);
  const search = historyPage(details(), { kind: 'trades', from: '2026-01-01', to: '2026-12-31', query: 'alice' });
  assert.equal(search.total, 2);
  assert.throws(() => historyPage(details(), { kind: 'nope' }));
});

test('downsampling keeps the first and last points', () => {
  const points = Array.from({ length: 1000 }, (_, i) => i);
  const sampled = downsample(points, 10);
  assert.equal(sampled.length, 10);
  assert.equal(sampled[0], 0);
  assert.equal(sampled.at(-1), 999);
});

test('downsampling a dated series keeps every month’s last day', () => {
  const points = [];
  for (let d = new Date(Date.UTC(2025, 9, 1)); d <= new Date(Date.UTC(2026, 9, 20)); d.setUTCDate(d.getUTCDate() + 1)) {
    points.push({ date: d.toISOString().slice(0, 10) });
  }
  const sampled = downsample(points, 20);
  const dates = sampled.map(p => p.date);
  assert.ok(dates.includes('2026-09-30'));
  assert.ok(dates.includes('2025-12-31'));
  assert.ok(dates.includes('2026-02-28'));
  assert.equal(dates[0], '2025-10-01');
  assert.equal(dates.at(-1), '2026-10-20');
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(new Set(dates).size, dates.length);
  // Thinned still: twenty samples and at most one more per month.
  assert.ok(sampled.length <= 20 + 13);
});

test('a connector can declare its cash movements complete for a window', () => {
  const d = {
    ...details(),
    imports: [],
    activities: [],
    coverage: { activityFrom: '2025-10-28', activityTo: '2026-10-28' },
  };
  assert.deepEqual(cashMovementCoverage(d), { from: '2025-10-28', to: '2026-10-28' });
  assert.equal(
    explainChange(d, {
      from: '2026-10-01',
      to: '2026-10-31',
      currency: 'USD',
      currentValue: '1700.00',
      today: '2026-10-28',
    }).cashMovementsComplete,
    true,
  );
});

test('returns only use dates where deposits are known', async () => {
  const balances = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'].map((date, i) => ({
    date,
    accounts: [{ currency: 'USD', total: String(1000 + i * 100) }],
  }));
  const account = { currency: 'USD' };
  const activity = (date, kind, amount) => ({ date, kind, amount, currency: 'USD', description: kind });
  const full = {
    balances,
    coverage: { activityFrom: '2026-01-01', activityTo: '2026-04-01' },
    activities: [
      activity('2026-02-15', 'Deposit', '50.00'),
      activity('2026-02-16', 'Dividend', '5.00'),
      activity('2026-02-17', 'CopyTransfer', '7.00'),
    ],
  };
  const range = { from: '2026-01-01', to: '2026-04-01', account, currency: 'USD', rates: null };
  const data = accountReturnData(full, range);
  assert.equal(data.partial, false);
  assert.deepEqual(
    data.flows,
    [{ date: '2026-02-15', amount: 50 }],
    'only money in or out: dividends and internal moves are not flows',
  );

  const late = { ...full, coverage: { activityFrom: '2026-03-01', activityTo: '2026-04-01' } };
  const clipped = accountReturnData(late, range);
  assert.equal(clipped.partial, true);
  assert.equal(clipped.values[0].date, '2026-03-01');
  assert.equal(
    accountReturnData({ ...full, coverage: { activityFrom: '2026-04-01', activityTo: '2026-04-01' } }, range).reason,
    'deposits',
  );
  assert.equal(accountReturnData({ balances: [], activities: [] }, range).reason, 'no-values');

  assert.equal(completeCashPeriod({ activities: [activity('2020-01-01', 'Dividend', '1.00')] }), null);
  const statements = list => ({ imports: list.map(period => ({ period })) });
  assert.deepEqual(
    completeCashPeriod(
      statements([
        { from: '2026-01-01', to: '2026-01-31' },
        { from: '2026-10-01', to: '2026-10-27' },
      ]),
    ),
    { from: '2026-10-01', to: '2026-10-27' },
  );
  assert.deepEqual(
    completeCashPeriod(
      statements([
        { from: '2026-01-01', to: '2026-01-31' },
        { from: '2026-02-01', to: '2026-02-28' },
      ]),
    ),
    { from: '2026-01-01', to: '2026-02-28' },
  );

  const eur = accountReturnData(full, { ...range, currency: 'EUR', rates: { EUR: '1', USD: '2' } });
  assert.equal(eur.values[0].value, 500);
  assert.equal(accountReturnData(full, { ...range, currency: 'EUR', rates: null }).reason, 'no-rate');
});

test('amount sorting covers the whole list in one currency, with unknown amounts last', () => {
  const position = (name, invested, pnl, currency = 'EUR') => ({ name, invested, pnl, currency });
  const details = {
    positions: [
      position('small', '10', '0'),
      position('dollars', '100', '0', 'USD'),
      position('lost', '500', '0', 'XXX'),
      position('big', '60', '5'),
    ],
  };
  const rates = { USD: '1', EUR: '2' };
  const query = { kind: 'positions', currency: 'EUR', rates, pageSize: 10 };
  const names = sort => historyPage(details, { ...query, sort }).rows.map(r => r.name);
  assert.deepEqual(names('amount-desc').at(-1), 'lost');
  assert.deepEqual(names('amount-asc').at(-1), 'lost');
  assert.equal(names('amount-desc')[0], 'dollars');
  assert.equal(names('amount-asc')[0], 'small');
  const unpriced = { positions: [position('known', '10', '0'), position('no price', '1000', null)] };
  assert.equal(historyPage(unpriced, { ...query, sort: 'amount-desc' }).rows[0].name, 'known');
  const trades = {
    trades: [
      { name: 'win', pnl: '5', closedAt: '2026-01-01', currency: 'EUR' },
      { name: 'loss', pnl: '-5', closedAt: '2026-01-02', currency: 'EUR' },
      { name: 'unknown', pnl: null, closedAt: '2026-01-03', currency: 'EUR' },
    ],
  };
  assert.deepEqual(
    historyPage(trades, { kind: 'trades', currency: 'EUR', sort: 'amount-asc' }).rows.map(r => r.name),
    ['loss', 'win', 'unknown'],
  );
  const page = historyPage(
    { positions: Array.from({ length: 30 }, (_, i) => position(`p${i}`, String(i), '0')) },
    { ...query, sort: 'amount-desc', page: 1, pageSize: 10 },
  );
  assert.equal(page.rows[0].name, 'p19', 'sorted before paging');
});

test('change: holdings with no saved value start from their estimated value, marked as estimated', () => {
  const c = explainChange(
    { balances: [], activities: [], trades: [] },
    {
      from: '2026-11-01',
      to: '2026-11-30',
      currency: 'EUR',
      currentValue: '1100.00',
      today: '2026-11-21',
      estimates: [
        { date: '2026-11-20', total: 100000 },
        { date: '2026-11-21', total: 110000 },
      ],
    },
  );
  assert.equal(c.start, '1000.00');
  assert.equal(c.startDate, '2026-11-20');
  assert.equal(c.startEstimated, true);
  assert.equal(c.change, '100.00');
  // With no record of deposits, the change isn't known to be the market's.
  assert.deepEqual([c.unrealized, c.unsplit], [null, '100.00']);
  const none = explainChange(
    { balances: [], activities: [], trades: [] },
    { from: '2026-11-01', to: '2026-11-30', currency: 'EUR', today: '2026-11-21' },
  );
  assert.equal(none.start, null, 'nothing saved and nothing estimated stays unknown');
});

test('change: holdings kept by hand count a later buy as money put in and a sale as money taken out', () => {
  const buy = (date, amount, kind = 'TradeOpen') => ({ kind, date, amount, currency: 'EUR', symbol: 'ABC' });
  const options = {
    from: '2026-11-01',
    to: '2026-11-30',
    currency: 'EUR',
    currentValue: '1550.00',
    today: '2026-11-21',
    exact: true,
    estimates: [
      { date: '2026-11-10', total: 50000 },
      { date: '2026-11-21', total: 155000 },
    ],
  };
  const c = explainChange(
    {
      balances: [],
      trades: [],
      activities: [
        buy('2026-11-10', '-500.00'),
        buy('2026-11-15', '-1000.00'),
        buy('2026-11-18', '20.00', 'TradeClose'),
      ],
    },
    options,
  );
  assert.equal(c.start, '500.00', 'the start holds the buy made on its day');
  assert.equal(c.startEstimated, true, 'the start is later than the period start');
  assert.equal(c.netDeposits, '980.00', 'the later buy is money put in, the sale money taken out');
  assert.equal(c.deposits, '1000.00');
  assert.equal(c.withdrawals, '-20.00');
  assert.equal(c.unrealized, '70.00');
  const statement = explainChange(
    { balances: [], trades: [], activities: [buy('2026-11-15', '-1000.00')] },
    { ...options, exact: false },
  );
  assert.equal(statement.netDeposits, '0.00', 'only typed-in holdings count trades as money moved');
});

test('an account opened inside the period explains only what came after a first value it can place', () => {
  // A saved value has a day but no time: the deposit on the first value's day may be in it or not, so the start is the
  // first value on a day without movements.
  const details = {
    balances: [
      ['2026-03-10', '1000'],
      ['2026-03-15', '1500'],
      ['2026-03-31', '1570'],
    ].map(([date, total]) => ({ date, accounts: [{ currency: 'EUR', total }] })),
    activities: [
      { kind: 'Deposit', amount: '500.00', currency: 'EUR', date: '2026-03-10T15:00:00Z' },
      { kind: 'Deposit', amount: '20.00', currency: 'EUR', date: '2026-03-20' },
    ],
    coverage: { activityFrom: '2026-03-10', activityTo: '2026-03-31' },
    positions: [],
    trades: [],
  };
  const c = explainChange(details, { from: '2026-01-01', to: '2026-03-31', currency: 'EUR', today: '2026-03-31' });
  assert.deepEqual(
    [c.start, c.startDate, c.change, c.netDeposits, c.unrealized],
    ['1500.00', '2026-03-15', '70.00', '20.00', '50.00'],
    'neither a first deposit nor a later one is read as market movement',
  );
  assert.equal(c.cashMovementsComplete, true, 'movements are known for everything it explains');
});

test('a first value is placed only inside the period, and every day with money moving leaves the start unknown', () => {
  const at = (rows, activities) => ({
    balances: rows.map(([date, total]) => ({ date, accounts: [{ currency: 'EUR', total }] })),
    activities,
    coverage: { activityFrom: rows[0][0], activityTo: rows.at(-1)[0] },
    positions: [],
    trades: [],
  });
  // A value after the period's end is never its start.
  const later = at(
    [
      ['2026-10-10', '1000'],
      ['2026-10-20', '1500'],
      ['2026-10-31', '1600'],
      ['2026-11-03', '1700'],
    ],
    [
      { kind: 'Deposit', amount: '1000.00', currency: 'EUR', date: '2026-10-10' },
      { kind: 'Deposit', amount: '500.00', currency: 'EUR', date: '2026-10-20' },
      { kind: 'Interest', amount: '1.00', currency: 'EUR', date: '2026-10-31' },
    ],
  );
  const october = explainChange(later, { from: '2026-10-01', to: '2026-10-31', currency: 'EUR', today: '2026-11-05' });
  assert.equal(october.startDate, '2026-10-31', 'interest alone leaves a day clear');
  assert.equal(october.change, '0.00');
  // Interest every day is no reason to give up; a deposit on every saved day is.
  const daily = at(
    [
      ['2026-11-01', '10000'],
      ['2026-11-02', '10100'],
      ['2026-11-03', '10200'],
    ],
    [
      { kind: 'Deposit', amount: '10000.00', currency: 'EUR', date: '2026-11-01' },
      { kind: 'Interest', amount: '1.00', currency: 'EUR', date: '2026-11-02' },
      { kind: 'Deposit', amount: '50.00', currency: 'EUR', date: '2026-11-02' },
      { kind: 'Deposit', amount: '50.00', currency: 'EUR', date: '2026-11-03' },
    ],
  );
  const all = explainChange(daily, { from: '2000-01-01', to: '2026-11-03', currency: 'EUR', today: '2026-11-03' });
  assert.deepEqual([all.start, all.change, all.unrealized], [null, null, null], 'unknown, never a change of nothing');
});

test('returns start after coins or shares moved in without cash, and convert a deposit in another currency', async () => {
  // The coins came in the afternoon of the 3rd, after that day's value was saved.
  const balances = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'].map((date, i) => ({
    date,
    accounts: [{ currency: 'USD', total: String([1000, 1000, 1000, 5500, 5500][i]) }],
  }));
  const range = { from: '2026-03-01', to: '2026-03-05', account: { currency: 'USD' }, currency: 'USD', rates: null };
  const coverage = { activityFrom: '2026-01-01', activityTo: '2026-03-05' };
  const moved = {
    date: '2026-03-03',
    kind: 'Transfer',
    amount: '0.00',
    currency: 'USD',
    symbol: 'BTC',
    quantity: '0.05',
  };
  const inKind = accountReturnData({ balances, coverage, activities: [moved] }, range);
  assert.equal(inKind.values[0].date, '2026-03-04', 'known only from the day after the transfer');
  assert.deepEqual(
    inKind.values.map(v => v.value),
    [5500, 5500],
  );
  assert.equal(inKind.partial, true);
  const euros = { date: '2026-03-03', kind: 'Deposit', amount: '4000.00', currency: 'EUR', description: 'Deposit' };
  const rates = { USD: '1.125', EUR: '1' };
  const converted = accountReturnData({ balances, coverage, activities: [euros] }, { ...range, rates });
  assert.deepEqual(converted.flows, [{ date: '2026-03-03', amount: 4500 }]);
  // At the deposit's own day's rate when there is one, as the values were then.
  const ratesOn = date => (date === '2026-03-03' ? { USD: '1.1', EUR: '1' } : null);
  const onTheDay = accountReturnData({ balances, coverage, activities: [euros] }, { ...range, rates, ratesOn });
  assert.deepEqual(onTheDay.flows, [{ date: '2026-03-03', amount: 4400 }]);
  assert.equal(accountReturnData({ balances, coverage, activities: [euros] }, range).reason, 'no-rate');
  // A period starting the day after the transfer doesn't take the transfer day's value, from before the coins, as base.
  const next = accountReturnData({ balances, coverage, activities: [moved] }, { ...range, from: '2026-03-04' });
  assert.deepEqual(
    next.values.map(v => v.date),
    ['2026-03-04', '2026-03-05'],
  );
});

test('positions with no rate or no price are counted as unvalued, never valued at what was paid', async () => {
  const position = (currency, pnl, extra = {}) => ({ symbol: 'X', invested: '100.00', pnl, currency, ...extra });
  const details = {
    positions: [
      position('EUR', '5.00'),
      position('USD', '1.00'),
      position('EUR', null, { valueUnknown: true }),
      // A coin reported at today's value with no gain known is valued, not missing.
      position('EUR', null, { investedIsValue: true }),
    ],
  };
  // No USD rate and a position its source has no price for: two can't be valued.
  assert.equal(unvaluedPositions(details, { currency: 'EUR', rates: null }), 2);
  // With the rate, only the one without a price is left.
  assert.equal(unvaluedPositions(details, { currency: 'EUR', rates: { EUR: '1', USD: '1.1' } }), 1);
  assert.equal(unvaluedPositions({}, { currency: 'EUR' }), 0);
});

test("a holding's own value follows the same rule: unknown without a gain unless its amount is its worth", () => {
  const position = (symbol, invested, pnl, extra = {}) => ({
    symbol,
    currency: 'GBP',
    invested,
    pnl,
    copyName: null,
    ...extra,
  });
  const valueOf = (positions, symbol) =>
    holdings({ positions }, { currency: 'GBP' }).find(h => h.symbol === symbol).value;
  // A broker's amount with no gain: what it is worth isn't known, whatever the account total says.
  assert.equal(valueOf([position('SYN', '100.00', null)], 'SYN'), null);
  // A known gain beside a position counted at cost: each keeps its own worth (70.00 + 6.00 + 30.00).
  assert.equal(
    valueOf([position('SAME', '70.00', '6.00'), position('SAME', '30.00', null, { valueUnknown: true })], 'SAME'),
    '106.00',
  );
  // A known gain beside one with no gain and nothing saying what it's worth: the holding's value is unknown.
  assert.equal(valueOf([position('MIX', '70.00', '6.00'), position('MIX', '30.00', null)], 'MIX'), null);
  // A coin whose amount is its value today, and one saved before that was marked.
  assert.equal(valueOf([position('BTC', '50.00', null, { investedIsValue: true })], 'BTC'), '50.00');
  assert.equal(valueOf([position('ETH', '20.00', null, { assetClass: 'Crypto' })], 'ETH'), '20.00');
  // Known holdings come first and an unknown one is still listed, with what was paid.
  const rows = holdings(
    { positions: [position('SYN', '100.00', null), position('KNOWN', '10.00', '1.00')] },
    { currency: 'GBP' },
  );
  assert.deepEqual(
    rows.map(r => [r.symbol, r.value, r.invested]),
    [
      ['KNOWN', '11.00', '10.00'],
      ['SYN', null, '100.00'],
    ],
  );
});

test('a position with no rate to the account currency is listed with unknown cost and worth, never dropped', () => {
  const position = (currency, extra = {}) => ({
    symbol: 'SYN',
    isin: 'XS0000000001',
    currency,
    invested: '100.00',
    pnl: '0.00',
    copyName: null,
    ...extra,
  });
  const rates = { USD: '1' };
  // The same instrument held in USD and in GBP with no GBP rate: one row, both positions, nothing known about its total.
  const [both] = holdings({ positions: [position('USD'), position('GBP')] }, { currency: 'USD', rates });
  assert.deepEqual([both.positions, both.value, both.invested, both.pnl], [2, null, null, null]);
  // Held only in GBP: still listed, last, with its identity.
  const rows = holdings(
    { positions: [position('GBP'), { ...position('USD'), symbol: 'KNOWN', isin: null }] },
    { currency: 'USD', rates },
  );
  assert.deepEqual(
    rows.map(r => [r.symbol, r.value, r.invested]),
    [
      ['KNOWN', '100.00', '100.00'],
      ['SYN', null, null],
    ],
  );
  assert.equal(rows[1].isin, 'XS0000000001');
  // Once the rate is there it is valued like any other.
  const [later] = holdings({ positions: [position('GBP')] }, { currency: 'USD', rates: { USD: '1', GBP: '0.8' } });
  assert.equal(later.value, '125.00');
});

test('a copied portfolio carries its investor picture, and only a copied one does', async () => {
  const position = (copyName, invested) => ({
    copyName,
    invested,
    pnl: '0.00',
    currency: 'USD',
    assetClass: 'Stocks',
  });
  const rows = portfolios(
    {
      positions: [position(null, '100.00'), position('Sample investor', '50.00'), position('Other investor', '25.00')],
      copies: [
        { name: 'Sample investor', cash: '5.00', avatar: 'https://images.example.com/a.png' },
        { name: 'Other investor', cash: '0.00' },
      ],
    },
    { currency: 'USD', accountValue: '180.00' },
  );
  const by = Object.fromEntries(rows.map(r => [r.name, r]));
  assert.equal(by['Sample investor'].avatar, 'https://images.example.com/a.png');
  assert.equal('avatar' in by['Other investor'], false);
  assert.equal('avatar' in by.Direct, false);
});

const WINDOW = { from: '2026-10-01', to: '2026-10-20', today: '2026-10-20', currency: 'EUR', report: 'EUR' };
const valued = end => [
  { date: '2026-09-30', accounts: [{ currency: 'EUR', total: '1000.00' }] },
  { date: '2026-10-20', accounts: [{ currency: 'EUR', total: end }] },
];
const whole = { activityFrom: '2026-10-01', activityTo: '2026-10-20' };
const inEuro = (amount, currency) => (currency === 'EUR' ? Number(amount) : null);
/** The parts of a combined change always add up to it. */
const addsUp = c =>
  Math.abs(c.change - (c.netDeposits + c.realized + c.income + c.costs + c.adjustments + (c.unrealized ?? c.unsplit))) <
  0.005;

test('a closed trade in another currency counts in the account’s, so the parts still add up', () => {
  const trade = { closedAt: '2026-10-10', pnl: '100.00', currency: 'USD' };
  const details = { balances: valued('1100.00'), coverage: whole, activities: [], trades: [trade] };
  const change = explainChange(details, { ...WINDOW, rates: { EUR: 1, USD: 2 } });
  assert.deepEqual([change.realized, change.unrealized, change.unsplit], ['50.00', '50.00', null]);
  assert.ok(addsUp(combineChanges([change], inEuro)));
  // Another number of decimals: 10,000 yen at 200 a euro is 50 euros.
  const yen = { ...details, trades: [{ ...trade, pnl: '10000', currency: 'JPY' }] };
  assert.equal(explainChange(yen, { ...WINDOW, rates: { EUR: 1, JPY: 200 } }).realized, '50.00');
  // Without a rate neither the result nor what is left is known, and it is counted as not converted.
  const unknown = explainChange(details, { ...WINDOW, rates: { EUR: 1 } });
  assert.deepEqual([unknown.realized, unknown.unrealized, unknown.unconverted], [null, null, 1]);
  assert.equal(combineChanges([unknown], inEuro).realized, null);
});

test('scattered activity or separated statements never pass for a complete record of deposits', () => {
  const dividends = ['2026-10-01', '2026-10-20'].map(date => ({ date, kind: 'Dividend', amount: '1.00' }));
  const statement = (from, to, more = {}) => ({ period: { from, to }, ...more });
  const cases = {
    'two dividends': { activities: dividends },
    'a gap': { imports: [statement('2026-10-01', '2026-10-03'), statement('2026-10-18', '2026-10-20')] },
    'rows left out': { imports: [statement('2026-10-01', '2026-10-20', { partial: true })] },
  };
  for (const [name, details] of Object.entries(cases)) {
    const change = explainChange({ balances: valued('1500.00'), ...details }, { ...WINDOW, rates: { EUR: 1 } });
    const combined = combineChanges([change], inEuro);
    assert.equal(change.cashMovementsComplete, false, name);
    assert.equal(change.unrealized, null, name);
    assert.equal(earnedOf(combined), null, name);
    assert.ok(addsUp(combined), name);
  }
  // Statements that touch or overlap are one record, and an earlier stretch still covers an earlier period.
  const joined = [
    statement('2026-10-01', '2026-10-10'),
    statement('2026-10-11', '2026-10-15'),
    statement('2026-10-14', '2026-10-20'),
  ];
  const change = explainChange({ balances: valued('1500.00'), imports: joined }, { ...WINDOW, rates: { EUR: 1 } });
  assert.deepEqual([change.cashMovementsComplete, change.unrealized, change.unsplit], [true, '500.00', null]);
  const later = [...joined, statement('2026-12-01', '2026-12-10')];
  const kept = explainChange({ balances: valued('1500.00'), imports: later }, { ...WINDOW, rates: { EUR: 1 } });
  assert.equal(kept.cashMovementsComplete, true);
});

test('a deposit without a rate is never called market movement', () => {
  const deposit = { date: '2026-10-10', kind: 'Deposit', amount: '500.00', currency: 'USD' };
  const details = { balances: valued('1500.00'), coverage: whole, activities: [deposit] };
  const change = explainChange(details, { ...WINDOW, rates: { EUR: 1 } });
  assert.deepEqual([change.unrealized, change.unsplit, change.unconverted], [null, '500.00', 1]);
  // Beside a source that is fully known, the total keeps one unsplit remainder and still adds up.
  const known = explainChange({ balances: valued('1010.00'), coverage: whole }, { ...WINDOW, rates: { EUR: 1 } });
  const both = combineChanges([change, known], inEuro);
  assert.deepEqual([both.unrealized, both.unsplit], [null, 510]);
  assert.ok(addsUp(both));
});

test('coins moved in without cash are money moved by an unknown amount, never earnings', () => {
  const moved = {
    date: '2026-10-10',
    kind: 'Transfer',
    amount: '0.00',
    currency: 'EUR',
    quantity: '0.01',
    symbol: 'BTC',
  };
  const details = { balances: valued('1500.00'), coverage: whole, activities: [moved] };
  const change = explainChange(details, { ...WINDOW, rates: { EUR: 1 } });
  assert.deepEqual([change.unrealized, change.unsplit, change.unknownFlows], [null, '500.00', 1]);
  assert.equal(earnedOf(combineChanges([change], inEuro)), null);
});

test('movements need to be known only up to the day the value describes', () => {
  const details = { balances: valued('1500.00').slice(0, 1), coverage: { ...whole, activityTo: '2026-10-19' } };
  const options = { ...WINDOW, currentValue: '1500.00', rates: { EUR: 1 } };
  const read = explainChange(details, { ...options, valueDate: '2026-10-19' });
  assert.deepEqual([read.cashMovementsComplete, read.unrealized], [true, '500.00']);
  assert.equal(read.endDate, '2026-10-19', 'the value’s own day, not today');
  // A value newer than the movements is still not fully known, and says up to when it is.
  const newer = explainChange(details, options);
  assert.deepEqual([newer.unrealized, newer.unsplit, newer.knownUpTo], [null, '500.00', '2026-10-19']);
  // Known only from later on: nothing to say about an end that isn't missing.
  const late = { ...details, coverage: { activityFrom: '2026-10-05', activityTo: '2026-10-20' } };
  assert.equal(explainChange(late, options).knownUpTo, null);
  const both = combineChanges([newer, explainChange({ balances: valued('1100.00') }, options)], inEuro);
  assert.equal(both.coverageTo, null, 'a source that knows nothing isn’t known up to another’s day');
});

test('a part with an amount no rate converts is unknown as a whole, and nothing goes missing from the rest', () => {
  const rates = { EUR: 1, USD: 2 };
  const closes = [
    { closedAt: '2026-10-10', pnl: '100.00', currency: 'USD' },
    { closedAt: '2026-10-11', pnl: '4000', currency: 'JPY' },
  ];
  const details = { balances: valued('1500.00'), coverage: whole, activities: [], trades: closes };
  const change = explainChange(details, { ...WINDOW, rates });
  assert.deepEqual([change.realized, change.unsplit, change.unconverted], [null, '500.00', 1]);
  // Every deposit is known, so what was earned still is.
  assert.equal(earnedOf(combineChanges([change], inEuro)), 500);
  const paid = ['50.00 EUR', '4000 JPY'].map(text => {
    const [amount, currency] = text.split(' ');
    return { date: '2026-10-10', kind: 'Dividend', amount, currency };
  });
  const income = explainChange({ ...details, trades: [], activities: paid }, { ...WINDOW, rates });
  assert.deepEqual([income.income, income.unsplit], [null, '500.00']);
  // A buy only moves value inside the account: without a rate it leaves everything known.
  const buy = { date: '2026-10-10', kind: 'TradeOpen', amount: '-1000.00', currency: 'NGN' };
  const bought = explainChange({ ...details, trades: [], activities: [buy] }, { ...WINDOW, rates });
  assert.deepEqual([bought.unrealized, bought.unconverted], ['500.00', 0]);
});

test('a value from before the period, or before a deposit, never makes a loss or passes for a full record', () => {
  const only = (date, total) => [{ date, accounts: [{ currency: 'EUR', total }] }];
  const deposit = (date, amount) => ({ date, kind: 'Deposit', amount, currency: 'EUR' });
  const options = { ...WINDOW, to: '2026-10-31', today: '2026-11-20', rates: { EUR: 1 } };
  for (const date of ['2026-09-19', '2026-10-05']) {
    const details = { balances: only(date, '1000.00'), activities: [deposit('2026-10-10', '500.00')] };
    const change = explainChange(details, options);
    assert.deepEqual([change.cashMovementsComplete, change.unrealized, change.unsplit], [false, null, '-500.00'], date);
    assert.equal(earnedOf(combineChanges([change], inEuro)), null, date);
  }
  // A source that stopped syncing: its live value is old, so nothing is known of the period.
  const stopped = explainChange(
    { balances: only('2026-09-19', '1000.00') },
    { ...options, today: '2026-10-31', currentValue: '1000.00', valueDate: '2026-09-19' },
  );
  assert.deepEqual([stopped.cashMovementsComplete, stopped.unrealized], [false, null]);
  // Every movement known, but the last value is from the day before a deposit.
  const later = {
    balances: [...only('2026-09-30', '1000.00'), ...only('2026-10-28', '1000.00')],
    coverage: { activityFrom: '2026-10-01', activityTo: '2026-10-31' },
    activities: [deposit('2026-10-29', '1000.00')],
  };
  const change = explainChange(later, options);
  assert.deepEqual([change.unrealized, change.unknownFlows], [null, 1]);
  assert.equal(earnedOf(combineChanges([change], inEuro)), null);
});

test('money added with an amount no rate converts is unknown, not the sum of the rest', () => {
  const activities = [
    { date: '2026-10-10', kind: 'Deposit', amount: '200.00', currency: 'EUR' },
    { date: '2026-10-11', kind: 'Deposit', amount: '5000.00', currency: 'NGN' },
  ];
  const change = explainChange(
    { balances: valued('1500.00'), coverage: whole, activities },
    { ...WINDOW, rates: { EUR: 1 } },
  );
  assert.deepEqual([change.netDeposits, change.deposits, change.unsplit], [null, null, '500.00']);
});

test('a typed buy after the last known value is not a loss, and an entry of nothing needs no rate', () => {
  const buy = { date: '2026-10-20', kind: 'TradeOpen', amount: '-500.00', currency: 'EUR', symbol: 'NEW' };
  const estimates = ['2026-09-30', '2026-10-19'].map(date => ({ date, total: 100000 }));
  const options = { ...WINDOW, to: '2026-10-31', today: '2026-12-01', rates: { EUR: 1 }, exact: true, estimates };
  const change = explainChange({ balances: [], activities: [buy] }, options);
  assert.deepEqual([change.netDeposits, change.unrealized, change.unsplit], ['500.00', null, '-500.00']);
  const split = { date: '2026-10-10', kind: 'Adjustment', amount: '0.00', currency: 'NGN' };
  const held = { balances: valued('1500.00'), coverage: whole, activities: [split] };
  const known = explainChange(held, { ...WINDOW, rates: { EUR: 1 } });
  assert.deepEqual([known.adjustments, known.unrealized, known.unconverted], ['0.00', '500.00', 0]);
});

test('money moved after an old start value but before the period is money moved, never a market gain', () => {
  const activity = (date, kind, amount) => ({ externalId: date, date, kind, amount, currency: 'EUR' });
  const old = {
    balances: [
      { date: '2026-09-01', accounts: [{ currency: 'EUR', total: '1000.00' }] },
      { date: '2026-10-31', accounts: [{ currency: 'EUR', total: '1510.00' }] },
    ],
    activities: [
      activity('2026-09-10', 'Deposit', '500.00'),
      activity('2026-09-12', 'Dividend', '4.00'),
      activity('2026-10-12', 'Dividend', '6.00'),
    ],
    trades: [],
    coverage: { activityFrom: '2026-01-01', activityTo: '2026-10-31' },
  };
  const window = { from: '2026-10-01', to: '2026-10-31', currency: 'EUR', today: '2026-10-31', report: 'EUR' };
  const change = explainChange(old, { ...window, rates: { EUR: 1 } });
  assert.deepEqual(
    [change.startDate, change.change, change.netDeposits, change.income, change.unrealized],
    ['2026-09-01', '510.00', '500.00', '10.00', '0.00'],
  );
  assert.equal(change.incomeIn.amount, '6.00', 'the period’s own dividends, as the list beside it shows');
  const combined = combineChanges([change], Number);
  assert.equal(combined.income, 6);
  assert.equal(combined.parts.income, 10, 'and the ones that add up to the change');
  // Known only from the period's first day: what moved before it isn't known, so nothing is called a gain.
  const partly = { ...old, coverage: { activityFrom: '2026-10-01', activityTo: '2026-10-31' } };
  assert.equal(explainChange(partly, window).unrealized, null);
});

test('an amount with more decimals than its currency has still converts, rounded to it first', async () => {
  const rates = { EUR: '1', USD: '1.25' };
  assert.equal(inAccount('12.34567', 'USD', 'EUR', rates), 988);
  assert.equal(inAccount((0.1 + 0.2) * 10, 'USD', 'EUR', rates), 240);
  assert.equal(inAccount('12.34', 'SEK', 'EUR', rates), null);
});

test('portfolios are your share, so they add up to the account value shown', () => {
  const insights = {
    half: {
      currency: 'EUR',
      portfolios: [
        { name: 'Direct', copied: false, value: '1000.00', invested: '800.00', pnl: '200.00', positions: 1 },
      ],
    },
  };
  const [row] = portfoliosAcross([half], a => insights[a.id], convert);
  assert.deepEqual([row.value, row.invested, row.pnl], [500, 400, 100]);
});

test('negative gains scale, and a source without a rate keeps its row, unknown, never zero', () => {
  const insights = {
    half: {
      currency: 'EUR',
      portfolios: [
        { name: 'Direct', copied: false, value: '500.00', invested: '800.00', pnl: '-300.00', positions: 1 },
      ],
    },
    lost: {
      currency: 'XXX',
      portfolios: [{ name: 'Direct', copied: false, value: '500.00', invested: '500.00', pnl: null, positions: 1 }],
    },
  };
  const rows = portfoliosAcross([half, { ...dollarSource, id: 'lost', currency: 'XXX' }], a => insights[a.id], convert);
  assert.deepEqual(
    rows.map(r => [r.source.id, r.value, r.invested, r.pnl]),
    [
      ['half', 250, 400, -150],
      ['lost', null, null, null],
    ],
  );
  const [byHand] = portfoliosAcross([{ ...dollarSource, currency: 'XXX' }], () => null, convert);
  assert.deepEqual([byHand.value, byHand.invested], [null, null]);
});

test('a total of portfolios names those it is missing, not one its account holds as not valued', () => {
  const direct = { name: 'Direct', copied: false, value: null, invested: '100.00', pnl: null, positions: 1 };
  const rest = { name: 'Not valued', rest: 'not-valued', copied: false, value: '130.00', invested: '0', positions: 0 };
  const insights = {
    held: { currency: 'EUR', portfolios: [rest, { ...direct, pnl: null }] },
    unheld: { currency: 'EUR', portfolios: [direct] },
    lost: { currency: 'XXX', portfolios: [rest, direct] },
  };
  const accounts = Object.entries(insights).map(([id, { currency }]) => ({ ...dollarSource, id, currency }));
  const missing = missingFromTotal(portfoliosAcross(accounts, a => insights[a.id], convert));
  assert.deepEqual(
    missing.map(r => [r.source.id, r.name]),
    [
      ['unheld', 'Direct'],
      ['lost', 'Not valued'],
      ['lost', 'Direct'],
    ],
  );
});

test('a portfolio whose worth is unknown keeps its row, and its account is never shown as cash at any share', () => {
  for (const share of [0, 50, 100]) {
    const account = { ...half, share };
    const insights = {
      half: {
        currency: 'EUR',
        portfolios: [
          { name: 'Not valued', copied: false, value: '130.00', invested: '0', pnl: null, positions: 0, cash: '0' },
          { name: 'Direct', copied: false, value: null, invested: '100.00', pnl: null, positions: 1, cash: '0' },
        ],
      },
    };
    const rows = portfoliosAcross([account], a => insights[a.id], convert);
    assert.deepEqual(
      rows.map(r => [r.name, r.value]),
      [
        ['Not valued', 1.3 * share],
        ['Direct', null],
      ],
    );
  }
});

test('a manual account has no known gain', () => {
  const [row] = portfoliosAcross([dollarSource], () => null, convert);
  assert.equal(row.pnl, null);
  assert.equal(row.value, 500);
});

test('realized gains are your share, and unknown ones are counted separately', () => {
  const insights = {
    half: { currency: 'EUR', realizedByPortfolio: [{ name: 'Direct', pnl: '100.00', trades: 2, wins: 1, unknown: 1 }] },
    whole: { currency: 'USD', realizedByPortfolio: [{ name: 'Direct', pnl: '-40.00', trades: 1, wins: 0 }] },
    lost: { currency: 'XXX', realizedByPortfolio: [{ name: 'Direct', pnl: '999.00', trades: 1, wins: 1 }] },
  };
  const [row] = realizedAcross(
    [half, dollarSource, { ...dollarSource, id: 'lost', currency: 'XXX' }],
    a => insights[a.id],
    convert,
  );
  assert.deepEqual([row.pnl, row.trades, row.unknown], [30, 3, 2]);
});

test('a portfolio with only unknown gains is unknown, not zero', () => {
  const insights = {
    lost: { currency: 'XXX', realizedByPortfolio: [{ name: 'Direct', pnl: '0.00', trades: 0, wins: 0, unknown: 2 }] },
  };
  const [row] = realizedAcross([{ ...dollarSource, id: 'lost' }], a => insights[a.id], convert);
  assert.deepEqual([row.pnl, row.trades, row.unknown], [null, 0, 2]);
});

test('a position in another currency is scaled at its own currency’s precision', () => {
  const joint = { currency: 'EUR', share: 50 };
  assert.equal(ownedIn(joint, '100.01', 'USD'), '50.01', 'rounded half up in cents');
  assert.equal(ownedIn(joint, '1001', 'JPY'), '501', 'yen have no minor unit');
  assert.equal(ownedIn(joint, '-20.00', 'GBP'), '-10.00');
  assert.equal(ownedIn({ currency: 'EUR' }, '100.01', 'USD'), '100.01', 'a whole account is untouched');
  assert.equal(ownedIn(joint, '100', 'XXX'), '100', 'an unknown currency is left for conversion to reject');
  assert.equal(ownedIn(joint, '80.00'), '40.00', 'defaults to the account currency');
});

test('a change is scaled to your share', () => {
  const scaled = scaleChange(half, change('EUR'));
  assert.deepEqual(
    [scaled.start, scaled.end, scaled.realized, scaled.unrealized],
    ['50.00', '100.00', '-10.00', '3.00'],
  );
});

test('a missing rate leaves combined change parts unknown, not zero', () => {
  const combined = combineChanges([change('EUR'), change('XXX')], convert);
  assert.equal(combined.change, null);
  assert.equal(combined.netDeposits, null);
  assert.equal(combined.realized, null);
  assert.equal(combined.costs, null);
});

test('unconverted movements add up across sources, and a scaled change keeps its count', () => {
  const combined = combineChanges(
    [change('EUR', { unconverted: 2 }), change('EUR', { unconverted: 1 }), change('EUR')],
    convert,
  );
  assert.equal(combined.unconverted, 3);
  assert.equal(scaleChange(half, change('EUR', { unconverted: 2 })).unconverted, 2);
});

test('an unconverted position is not mistaken for cash', () => {
  const rows = portfolios(
    { positions: [position(), position({ currency: 'XXX' })] },
    { ...eur, accountValue: '300.00', rates: null },
  );
  const names = rows.map(r => r.name);
  assert.ok(!names.includes('Cash'), names.join());
  assert.equal(rows.find(r => r.name === 'Not valued').value, '190.00');
  assert.equal(rows.find(r => r.name === 'Not valued').rest, 'not-valued');
});

test('real cash is still cash', () => {
  const rows = portfolios({ positions: [position()] }, { ...eur, accountValue: '300.00', rates: null });
  assert.equal(rows.find(r => r.name === 'Cash').value, '190.00');
});

test('realized gains convert other currencies, and an unknown gain is not a zero', () => {
  const closedAt = '2026-01-10T10:00:00Z';
  const sourceDetails = {
    trades: [
      { closedAt, currency: 'EUR', pnl: '10.00' },
      { closedAt, currency: 'EUR', pnl: null },
      { closedAt, currency: 'XXX', pnl: '5.00' },
    ],
  };
  const [row] = realizedByPortfolio(sourceDetails, { from: '2026-01-01', to: '2026-01-31', ...eur, rates: null });
  assert.deepEqual([row.pnl, row.trades, row.wins, row.unknown], ['10.00', 1, 1, 2]);
});

test('return values and flows are your share, so a 50% account weighs half when combined', () => {
  const balance = (date, total) => ({ date, accounts: [{ currency: 'EUR', total }] });
  const sourceDetails = {
    balances: [balance('2026-01-01', '100'), balance('2026-01-31', '120')],
    activities: [{ kind: 'Deposit', currency: 'EUR', amount: '10', date: '2026-01-10' }],
    coverage: { activityFrom: '2026-01-01', activityTo: '2026-01-31' },
  };
  const data = accountReturnData(sourceDetails, {
    from: '2026-01-01',
    to: '2026-01-31',
    account: { ...half },
    currency: 'EUR',
    rates: null,
  });
  assert.equal(data.values[0].value, 50);
  assert.deepEqual(
    data.flows.map(flow => flow.amount),
    [5],
  );
});

test('sorting keeps unknown values last in both directions', () => {
  const rows = [{ k: 1 }, { k: null }, { k: 3 }];
  assert.deepEqual(
    sortedBy(rows, 'k', 'desc').map(r => r.k),
    [3, 1, null],
  );
  assert.deepEqual(
    sortedBy(rows, 'k', 'asc').map(r => r.k),
    [1, 3, null],
  );
});
test('sorting happens over the full source history before pagination', async () => {
  const positions = Array.from({ length: 30 }, (_, i) => ({
    name: `Asset ${String(30 - i).padStart(2, '0')}`,
    openedAt: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`,
  }));
  const result = historyPage({ positions }, { kind: 'positions', sort: 'name-asc', pageSize: 10 });
  assert.equal(result.rows[0].name, 'Asset 01');
  assert.equal(result.rows.at(-1).name, 'Asset 10');
  assert.equal(positions[0].name, 'Asset 30');
});

test('an amount that is today’s value, with no purchase cost known, is never what was invested', () => {
  const position = (symbol, extra) => ({
    symbol,
    currency: 'GBP',
    invested: '50.00',
    pnl: null,
    copyName: null,
    ...extra,
  });
  const details = {
    positions: [
      position('LOW', { invested: '40.00', pnl: '1.00' }),
      position('BTC', { investedIsValue: true }),
      // Crypto counts as today's value without the mark too.
      position('ETH', { assetClass: 'Crypto', invested: '60.00' }),
      position('SYN', { invested: '90.00' }),
    ],
  };
  const rows = holdings(details, { currency: 'GBP' });
  const figures = symbol => {
    const { value, invested } = rows.find(h => h.symbol === symbol);
    return [value, invested];
  };
  assert.deepEqual(
    [figures('BTC'), figures('ETH'), figures('SYN')],
    [
      ['50.00', null],
      ['60.00', null],
      [null, '90.00'],
    ],
  );
  // The list of positions ranks each by its value and says which amounts are one.
  const page = historyPage(details, { kind: 'positions', sort: 'amount-desc', currency: 'GBP' });
  assert.deepEqual(
    page.rows.map(p => [p.symbol, p.investedIsValue === true]),
    [
      ['ETH', true],
      ['BTC', true],
      ['LOW', false],
      ['SYN', false],
    ],
  );
});
