// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hand-worked tax-year figures, independent of country tax rules.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ENTERED, rangesCover, taxReport } from '../../../shared/investments/tax.mjs';

const trade = (kind, date, quantity, price, extra = {}) => ({
  kind,
  date,
  quantity,
  price,
  currency: 'USD',
  symbol: 'ABC',
  ...extra,
});
const entry = (activities, changes = {}) => ({
  account: { id: 'broker', name: 'Broker', currency: 'USD', kind: 'Investments', costBasisMethod: 'fifo' },
  activities,
  coverage: { activityFrom: '2020-01-01', activityTo: '2028-12-31' },
  ...changes,
});
const calculate = (activities, options = {}) =>
  taxReport([entry(activities)], { year: 2026, currency: 'USD', now: '2026-12-31', ...options });

test('calendar and 6 April years include both endpoints and list starting years with data', () => {
  const activities = ['2026-04-05', '2026-04-06', '2027-04-05', '2027-04-06'].map(date => ({
    kind: 'Interest',
    date,
    amount: '10.00',
    currency: 'USD',
  }));
  const report = calculate(activities, { yearStart: '04-06', now: '2028-01-01' });
  assert.equal(report.yearFrom, '2026-04-06');
  assert.equal(report.yearTo, '2027-04-05');
  assert.equal(report.total.income, '20.00');
  assert.deepEqual(report.years, [2027, 2026, 2025]);
  assert.equal(calculate(activities).total.income, '20.00');
});

test('mixed-age sale splits by matched lot, not weighted holding period; fees conserve cents', () => {
  const report = calculate([
    trade('TradeOpen', '2024-01-01', '1', '10', { fees: '1.00' }),
    trade('TradeOpen', '2026-01-01', '1', '30'),
    trade('TradeClose', '2026-02-01', '2', '20', { fees: '1.00' }),
  ]);
  assert.equal(report.total.gains, '8.50');
  assert.equal(report.total.losses, '10.50');
  assert.equal(report.total.net, '-2.00');
  assert.equal(report.total.fees, '1.00');
  assert.deepEqual(
    report.disposals.map(row => [row.period, row.realisedGain]),
    [
      ['long', '8.50'],
      ['short', '-10.50'],
    ],
  );
  assert.equal(
    calculate([trade('TradeOpen', '2025-01-01', '1', '10'), trade('TradeClose', '2026-01-01', '1', '20')]).disposals[0]
      .period,
    'long',
  );
  assert.equal(
    calculate([trade('TradeOpen', '2025-01-01', '1', '10'), trade('TradeClose', '2026-01-01', '1', '20')], {
      holdingDays: null,
    }).disposals[0].period,
    null,
  );
});

for (const [method, net] of [
  ['fifo', '30.00'],
  ['lifo', '10.00'],
  ['hifo', '10.00'],
  ['average', '20.00'],
]) {
  test(`${method} uses the account method`, () => {
    const activities = [
      trade('TradeOpen', '2024-01-01', '1', '10'),
      trade('TradeOpen', '2026-01-01', '1', '30'),
      trade('TradeClose', '2026-02-01', '1', '40'),
    ];
    const report = taxReport(
      [entry(activities, { account: { id: 'broker', name: 'Broker', currency: 'USD', costBasisMethod: method } })],
      {
        year: 2026,
        currency: 'USD',
        now: '2026-12-31',
      },
    );
    assert.equal(report.total.net, net);
  });
}

test('FX translates acquisition basis and disposal proceeds at their own dates', () => {
  const report = calculate(
    [trade('TradeOpen', '2025-01-01', '1', '100'), trade('TradeClose', '2026-01-01', '1', '120')],
    {
      currency: 'EUR',
      ratesOn: date => ({ EUR: '1', USD: date < '2026-01-01' ? '2' : '1.5' }),
    },
  );
  assert.equal(report.accounts[0].summary.net, '20.00');
  assert.equal(report.total.net, '30.00');
  assert.equal(report.disposals[0].reporting.costBasis, '50.00');
  assert.equal(report.disposals[0].reporting.proceeds, '80.00');
  const missing = calculate(
    [trade('TradeOpen', '2025-01-01', '1', '100'), trade('TradeClose', '2026-01-01', '1', '120')],
    {
      currency: 'EUR',
    },
  );
  assert.equal(missing.total.net, null);
  assert.equal(missing.accounts[0].summary.net, '20.00');
  assert.match(missing.unknowns[0].reason, /exchange rate/i);
});

test('DRIP remains income once, splits preserve basis, and withheld tax is separate', () => {
  const report = calculate([
    trade('Dividend', '2026-01-01', '2', '10', { amount: '20.00', corporateAction: { type: 'reinvestment' } }),
    trade('TradeOpen', '2026-01-01', '2', '10', { externalId: 'reinvest' }),
    trade('Adjustment', '2026-02-01', undefined, undefined, {
      corporateAction: { type: 'split', numerator: '2', denominator: '1' },
    }),
    trade('TradeClose', '2026-03-01', '4', '8'),
    { kind: 'Tax', date: '2026-01-01', amount: '-3.00', currency: 'USD', description: 'Dividend withholding' },
    { kind: 'Interest', date: '2026-01-02', amount: '5.00', currency: 'USD' },
    { kind: 'Fee', date: '2026-01-02', amount: '-2.00', currency: 'USD' },
  ]);
  assert.equal(report.total.net, '12.00');
  assert.equal(report.total.dividends, '20.00');
  assert.equal(report.total.interest, '5.00');
  assert.equal(report.total.income, '25.00');
  assert.equal(report.total.withheld, '3.00');
  assert.equal(report.total.fees, '2.00');
});

test('unknown lots, unreadable income and incomplete coverage do not become zero', () => {
  const report = calculate([
    trade('TradeClose', '2026-01-01', '1', '20'),
    { kind: 'Dividend', date: '2026-01-01', amount: null, currency: 'USD' },
  ]);
  assert.equal(report.total.net, null);
  assert.equal(report.total.dividends, null);
  assert.equal(report.total.known.net, '0.00');
  assert.ok(report.unknowns.some(row => row.reason === 'missing opening position'));
  const uncovered = taxReport([entry([], { coverage: null })], { year: 2026, currency: 'USD' });
  assert.equal(uncovered.total.income, null);
  assert.equal(uncovered.total.net, null);
  assert.ok(uncovered.unknowns.some(row => row.reason === 'Saved activity does not cover the whole reporting period.'));
  // What the source vouches for within the year is named; nothing in it, and the plain sentence stands.
  const reason = (activityFrom, activityTo) => {
    const report = taxReport([entry([], { coverage: { activityFrom, activityTo } })], {
      year: 2026,
      currency: 'USD',
      now: '2026-11-30',
    });
    assert.equal(report.total.net, null);
    return report.unknowns[0].reason;
  };
  const only = (from, to) => `Activity is known to be complete only from ${from} to ${to} in this period.`;
  const none = 'Saved activity does not cover the whole reporting period.';
  assert.equal(reason('2025-11-28', '2026-11-27'), only('2026-01-01', '2026-11-27'));
  assert.equal(reason('2026-04-01', '2027-01-01'), only('2026-04-01', '2026-11-30'));
  assert.equal(reason('2024-01-01', '2024-12-31'), none);
  assert.equal(reason('2027-01-01', '2027-12-31'), none);
  assert.equal(reason('2026-06-01', '2026-02-01'), none);
});

test('a hand-kept account counts what was entered, and is named as such beside the totals', () => {
  const account = {
    id: 'own',
    name: 'Own list',
    currency: 'USD',
    kind: 'Investments',
    costBasisMethod: 'fifo',
    source: { providerId: 'manual' },
  };
  const report = taxReport(
    [
      entry([trade('TradeOpen', '2026-02-01', '1', '10.00'), trade('TradeClose', '2026-05-01', '1', '25.00')], {
        account,
        coverage: null,
      }),
    ],
    { year: 2026, currency: 'USD', now: '2026-12-31' },
  );
  assert.equal(report.total.net, '15.00', 'the entered sale counts');
  assert.deepEqual(report.entered, ['Own list']);
  assert.equal(report.accounts[0].entered, true);
  assert.ok(!report.unknowns.some(row => /Kept by hand/.test(row.reason)), 'being kept by hand makes nothing unknown');
  assert.match(ENTERED, /^Kept by hand: figures come from/);
  // A synced account with the same gap is still unknown, and isn't named as entered.
  const synced = taxReport(
    [
      entry([trade('TradeOpen', '2026-02-01', '1', '10.00')], {
        account: { ...account, source: null },
        coverage: null,
      }),
    ],
    { year: 2026, currency: 'USD', now: '2026-12-31' },
  );
  assert.equal(synced.total.net, null);
  assert.deepEqual(synced.entered, []);
  // Nothing entered in the year: not named.
  const quiet = taxReport([entry([trade('TradeOpen', '2025-02-01', '1', '10.00')], { account, coverage: null })], {
    year: 2026,
    currency: 'USD',
    now: '2026-12-31',
  });
  assert.deepEqual(quiet.entered, []);
});

test('a jointly owned account counts only your share: quantities, gains and income', () => {
  const activities = [
    trade('TradeOpen', '2025-01-10', '2', '10.00'),
    trade('TradeClose', '2026-03-10', '2', '30.00'),
    { kind: 'Dividend', date: '2026-05-01', amount: '8.00', currency: 'USD', symbol: 'ABC' },
  ];
  const shared = taxReport(
    [
      entry(activities, {
        account: { id: 'joint', name: 'Joint', currency: 'USD', costBasisMethod: 'fifo', share: 50 },
      }),
    ],
    {
      year: 2026,
      currency: 'USD',
      now: '2026-12-31',
    },
  );
  // Whole account: 2 units, basis 20, proceeds 60, gain 40, dividend 8. Half of each is yours.
  assert.equal(shared.disposals[0].quantity, '1');
  assert.equal(shared.disposals[0].costBasis, '10.00');
  assert.equal(shared.disposals[0].proceeds, '30.00');
  assert.equal(shared.disposals[0].realisedGain, '20.00');
  assert.equal(shared.total.net, '20.00');
  assert.equal(shared.total.dividends, '4.00');
  assert.equal(shared.accounts[0].share, 50);
  // No share recorded: the whole account is yours.
  const whole = calculate(activities);
  assert.equal(whole.total.net, '40.00');
  assert.equal(whole.accounts[0].share, null);
  // A third rounds each amount half away from zero, to the cent.
  const third = taxReport(
    [
      entry(activities, {
        account: { id: 'j3', name: 'J3', currency: 'USD', costBasisMethod: 'fifo', share: 33.333333 },
      }),
    ],
    {
      year: 2026,
      currency: 'USD',
      now: '2026-12-31',
    },
  );
  assert.equal(third.total.dividends, '2.67');
  assert.equal(third.total.net, '13.33');
});

test('a cash account without saved history leaves only income unknown, not capital gains', () => {
  const broker = entry([
    trade('TradeOpen', '2025-01-10', '2', '10.00'),
    trade('TradeClose', '2026-03-10', '2', '30.00'),
  ]);
  const cash = {
    account: { id: 'cash', name: 'Everyday', currency: 'USD', kind: 'Cash' },
    activities: [],
    coverage: null,
  };
  const report = taxReport([broker, cash], { year: 2026, currency: 'USD', now: '2026-12-31' });
  assert.equal(report.total.net, '40.00', 'gains stay known');
  assert.equal(report.total.income, null, 'income from the cash account is unknown');
  // An investment account without history is still unknown throughout.
  const investments = {
    account: { id: 'inv', name: 'Unsynced', currency: 'USD', kind: 'Investments' },
    activities: [],
    coverage: null,
  };
  assert.equal(taxReport([broker, investments], { year: 2026, currency: 'USD', now: '2026-12-31' }).total.net, null);
});

// A broker that reports closed positions (open and close, units, cost and gain) rather than its trades.
const closed = (openedAt, closedAt, quantity, invested, pnl, extra = {}) => ({
  positionId: `${openedAt}-${closedAt}`,
  symbol: 'ABC',
  name: 'Example Corp',
  openedAt: `${openedAt}T10:00:00Z`,
  closedAt: `${closedAt}T15:00:00Z`,
  quantity,
  invested,
  pnl,
  direction: 'Long',
  leverage: 1,
  holding: 'asset',
  currency: 'USD',
  ...extra,
});
const paired = (trades, covered = [{ from: '2026-01-01', to: '2026-12-31' }], activities = []) =>
  taxReport([entry(activities, { brokerTrades: { trades, covered }, coverage: null })], {
    year: 2026,
    currency: 'USD',
    now: '2026-12-31',
  });

test("a broker's closed positions are its sales, paired its way, with its cost and gain", () => {
  const report = paired([
    closed('2025-01-01', '2026-02-10', '4', '400.00', '60.00'),
    closed('2026-05-01', '2026-06-01', '2', '300.00', '-25.50'),
    // Closed last year: not in this one.
    closed('2025-01-01', '2025-06-01', '1', '100.00', '10.00'),
  ]);
  assert.deepEqual(
    report.disposals.map(row => [
      row.date,
      row.acquired,
      row.quantity,
      row.costBasis,
      row.proceeds,
      row.realisedGain,
      row.method,
      row.period,
    ]),
    [
      ['2026-02-10', '2025-01-01', '4', '400.00', '460.00', '60.00', 'broker', 'long'],
      ['2026-06-01', '2026-05-01', '2', '300.00', '274.50', '-25.50', 'broker', 'short'],
    ],
  );
  const [account] = report.accounts;
  assert.equal(account.method, 'broker');
  assert.equal(account.summary.net, '34.50');
  assert.equal(account.summary.gains, '60.00');
  assert.equal(account.summary.losses, '25.50');
  assert.deepEqual(report.years, [2026, 2025]);
});

test('a CFD, a short or a position in another currency is named, not counted', () => {
  const report = paired([
    closed('2026-01-05', '2026-02-01', '1', '100.00', '20.00'),
    closed('2026-01-05', '2026-02-01', '1', '100.00', '50.00', { positionId: 'p0', leverage: 5 }),
    closed('2026-01-05', '2026-02-01', '1', '100.00', '50.00', { positionId: 'p1', direction: 'Short' }),
    closed('2026-01-05', '2026-02-01', '1', '100.00', '50.00', { positionId: 'p2', currency: 'EUR' }),
    // Stated as a CFD at 1x; and a row no source classifies isn't assumed to be the asset.
    closed('2026-01-05', '2026-02-01', '1', '100.00', '50.00', { positionId: 'p3', holding: 'cfd' }),
    closed('2026-01-05', '2026-02-01', '1', '100.00', '50.00', { positionId: 'p4', holding: undefined }),
  ]);
  assert.equal(report.disposals.length, 1);
  assert.equal(report.accounts[0].summary.net, null);
  assert.equal(report.accounts[0].summary.known.net, '20.00');
  assert.equal(report.unknowns.filter(row => row.fields.includes('net')).length, 5);
});

test('a year the closed positions are not known to cover in full stays incomplete, with what is known', () => {
  const report = paired(
    [closed('2026-01-05', '2026-11-01', '1', '100.00', '20.00')],
    [{ from: '2026-03-01', to: '2026-12-31' }],
  );
  assert.equal(report.accounts[0].summary.net, null);
  assert.match(
    report.unknowns.find(row => row.reason.startsWith('Closed positions')).reason,
    /only for 2026-03-01 to 2026-12-31/,
  );
  // Two statements that meet cover the year.
  const whole = paired(
    [closed('2026-01-05', '2026-11-01', '1', '100.00', '20.00')],
    [
      { from: '2026-07-01', to: '2026-12-31' },
      { from: '2026-01-01', to: '2026-06-30' },
    ],
  );
  assert.equal(whole.accounts[0].summary.net, '20.00');
});

test('known ranges cover a period only without a gap', () => {
  assert.equal(rangesCover([{ from: '2026-01-01', to: '2026-12-31' }], '2026-01-01', '2026-12-31'), true);
  assert.equal(
    rangesCover(
      [
        { from: '2026-01-01', to: '2026-05-31' },
        { from: '2026-06-02', to: '2026-12-31' },
      ],
      '2026-01-01',
      '2026-12-31',
    ),
    false,
  );
  assert.equal(rangesCover([], '2026-01-01', '2026-12-31'), false);
});

test('a CFD closed in an earlier year leaves this year whole', () => {
  const report = paired([
    closed('2026-01-05', '2026-02-01', '1', '100.00', '20.00'),
    closed('2022-01-05', '2022-02-01', '1', '100.00', '50.00', { leverage: 5 }),
  ]);
  assert.equal(report.accounts[0].summary.net, '20.00');
  assert.equal(report.unknowns.filter(row => row.fields.includes('net')).length, 0);
});

test('one position read from the API and from a statement is one sale', () => {
  const api = closed('2026-01-05', '2026-02-01', '3', '300.00', '30.00', { positionId: '77' });
  const statement = { ...api, closedAt: '2026-02-01T15:00:01Z', name: 'Example Corp', symbol: null };
  const report = paired([api, statement]);
  assert.equal(report.disposals.length, 1);
  assert.equal(report.accounts[0].summary.net, '30.00');
});

test('crypto dust in exponent notation is counted, and units that are nothing are named, never a crash', () => {
  const report = paired([
    closed('2026-01-05', '2026-02-01', 1e-7, '1.00', '0.50'),
    closed('2026-01-05', '2026-02-01', '0', '1.00', '0.50', { positionId: 'zero' }),
  ]);
  assert.deepEqual(
    report.disposals.map(row => row.quantity),
    ['0.0000001'],
  );
  assert.equal(report.unknowns.filter(row => row.fields.includes('net')).length, 1);
});

test('the API and a statement for one closure give one result whichever comes first; a poorer copy hides nothing', () => {
  const api = closed('2026-01-05', '2026-02-01', '3', '300.00', '20.00', {
    positionId: '9',
    holding: undefined,
    symbol: null,
  });
  const statement = closed('2026-01-05', '2026-02-01', '3', '300.00', '20.00', {
    positionId: '9',
    closedAt: '2026-02-01T15:00:07Z',
  });
  for (const order of [
    [api, statement],
    [statement, api],
  ]) {
    const report = paired(order);
    assert.equal(report.disposals.length, 1);
    assert.equal(report.accounts[0].summary.net, '20.00');
    assert.equal(report.unknowns.filter(row => row.fields.includes('net')).length, 0);
  }
  // Two closes of one position on different days are two sales.
  const parts = paired([
    closed('2026-01-05', '2026-02-01', '1', '100.00', '5.00', { positionId: '9' }),
    closed('2026-01-05', '2026-03-01', '1', '100.00', '7.00', { positionId: '9' }),
  ]);
  assert.equal(parts.disposals.length, 2);
  // A CFD stated by either copy stays a CFD.
  const cfd = paired([statement, { ...api, leverage: 2 }]);
  assert.equal(cfd.disposals.length, 0);
});

test('a position only the API reports, with nothing saying it held the asset, is named, not counted', () => {
  const report = paired([closed('2026-01-05', '2026-02-01', '1', '100.00', '20.00', { holding: undefined })]);
  assert.equal(report.disposals.length, 0);
  assert.match(report.unknowns.find(row => row.fields.includes('net')).reason, /Import the account statement/);
});

test('copies whose amounts differ only in how they are written agree; the fee note shows only with broker sales', () => {
  const statement = closed('2026-01-05', '2026-02-01', '3', '300.00', '20.00', { positionId: '5' });
  const api = { ...statement, invested: '300', pnl: '20', holding: undefined };
  const report = paired([api, statement]);
  assert.equal(report.disposals.length, 1);
  assert.equal(report.brokerNet, true);
  assert.equal(
    paired([closed('2026-01-05', '2026-02-01', '1', '1.00', '1.00', { holding: undefined })]).brokerNet,
    false,
  );
});

test('a reversed withholding and a refunded fee lower the totals instead of adding to them', () => {
  const account = { id: 'a', name: 'Broker', currency: 'USD', kind: 'Investments' };
  const tax = (date, amount, note = '') => ({
    kind: 'Tax',
    date,
    amount,
    currency: 'USD',
    symbol: 'EXA',
    description: `EXA CASH DIVIDEND - US TAX withholding${note}`,
  });
  const activities = [
    {
      kind: 'Dividend',
      date: '2026-03-10',
      amount: '100.00',
      currency: 'USD',
      symbol: 'EXA',
      description: 'EXA CASH DIVIDEND',
    },
    tax('2026-03-10', '-30.00'),
    tax('2026-03-20', '30.00', ' (reversal)'),
    tax('2026-03-20', '-15.00'),
    { kind: 'Fee', date: '2026-04-01', amount: '-10.00', currency: 'USD', description: 'Market data fee' },
    { kind: 'Fee', date: '2026-04-05', amount: '10.00', currency: 'USD', description: 'Market data fee refund' },
  ];
  const report = taxReport(
    [{ account, activities, coverage: { activityFrom: '2026-01-01', activityTo: '2026-12-31' } }],
    { year: 2026, currency: 'USD', now: '2026-12-08' },
  );
  assert.equal(report.total.known.withheld, '15.00');
  assert.equal(report.total.known.fees, '0.00');
});

test('a sale says what its symbol names only when a saved record does, so a coin never passes for a share', () => {
  const sold = (extra = {}) => [
    trade('TradeOpen', '2026-01-01', '2', '50', { symbol: 'SOL', ...extra }),
    trade('TradeClose', '2026-02-01', '2', '60', { symbol: 'SOL', ...extra }),
  ];
  const row = (activities, changes) =>
    taxReport([entry(activities, changes)], { year: 2026, currency: 'USD', now: '2026-12-31' }).disposals[0];
  const wallet = { account: { ...entry([]).account, kind: 'Crypto' } };
  assert.equal(row(sold(), wallet).realisedGain, '20.00');
  assert.deepEqual(row(sold(), wallet).logo, { symbol: 'SOL', crypto: true });
  assert.deepEqual(row(sold({ assetClass: 'Crypto' })).logo, { symbol: 'SOL', crypto: true });
  // A listed share keeps the listing and ISIN its records give; the position still held may be the one to say it.
  assert.deepEqual(row(sold({ assetClass: 'STK', isin: 'US0378331005', exchange: 'IBIS' })).logo, {
    symbol: 'SOL',
    crypto: false,
    isin: 'US0378331005',
    exchange: 'XETR',
  });
  assert.deepEqual(row(sold(), { positions: [{ symbol: 'SOL', assetClass: 'ETF' }] }).logo, {
    symbol: 'SOL',
    crypto: false,
  });
  // No class, two different ones, or something else entirely: no picture is claimed.
  assert.equal(row(sold()).logo, undefined);
  assert.equal(row(sold({ assetClass: 'STK' }), wallet).logo?.crypto, false);
  assert.equal(
    row(sold({ assetClass: 'STK' }), { positions: [{ symbol: 'SOL', assetClass: 'Crypto' }] }).logo,
    undefined,
  );
  assert.equal(row(sold({ assetClass: 'OPT' })).logo, undefined);
  // Sold out: the closed trade alone states the class, or an ISIN says it is a security. Neither changes the figures.
  const trades = [{ symbol: 'SOL', assetClass: 'STK' }];
  assert.deepEqual(row(sold(), { trades }).logo, { symbol: 'SOL', crypto: false });
  assert.equal(row(sold(), { trades }).realisedGain, '20.00');
  assert.deepEqual(row(sold({ isin: 'US0378331005' })).logo, { symbol: 'SOL', crypto: false, isin: 'US0378331005' });
  // A leveraged position in the same ticker takes nothing from what the share's own records say.
  const share = { assetClass: 'STK', isin: 'US0378331005', exchange: 'IBIS' };
  const named = { symbol: 'SOL', crypto: false, isin: 'US0378331005' };
  const beside = (...records) => ({ positions: records.map(record => ({ symbol: 'SOL', ...record })) });
  const other = { assetClass: 'STK', isin: 'US5949181045', exchange: 'XPAR' };
  assert.deepEqual(row(sold(share), beside({ ...other, assetClass: 'CFD' })).logo, { ...named, exchange: 'XETR' });
  // Two securities under one ticker: a picture would be a guess, whichever record comes first. The figures stay.
  assert.equal(row(sold(share), beside(other)).logo, undefined);
  assert.equal(row(sold(other), beside(share)).logo, undefined);
  assert.equal(row(sold(share), beside(other)).realisedGain, '20.00');
  // One security on two exchanges is still that security; without an ISIN, two exchanges may be two companies.
  assert.deepEqual(row(sold(share), beside({ ...share, exchange: 'XPAR' })).logo, named);
  assert.equal(
    row(sold({ assetClass: 'STK', exchange: 'IBIS' }), beside({ assetClass: 'STK', exchange: 'XPAR' })).logo,
    undefined,
  );
  // A coin added by hand is kept as its market; its picture goes by the coin's own letters.
  const coin = [
    trade('TradeOpen', '2026-01-01', '1', '50', { symbol: 'BTC-USD', assetClass: 'Crypto' }),
    trade('TradeClose', '2026-02-01', '1', '60', { symbol: 'BTC-USD', assetClass: 'Crypto' }),
  ];
  assert.deepEqual(row(coin).logo, { symbol: 'BTC', crypto: true });
  // A broker's own pairing states the class on its closed positions.
  const closed = {
    symbol: 'SOL',
    assetClass: 'Crypto',
    holding: 'asset',
    currency: 'USD',
    openedAt: '2026-01-01',
    closedAt: '2026-02-01',
    quantity: '2',
    invested: '100.00',
    pnl: '20.00',
  };
  const paired = row([], {
    trades: [closed],
    brokerTrades: { trades: [closed], covered: [{ from: '2026-01-01', to: '2026-12-31' }] },
  });
  assert.equal(paired.realisedGain, '20.00');
  assert.deepEqual(paired.logo, { symbol: 'SOL', crypto: true });
});
