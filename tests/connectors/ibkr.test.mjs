// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interactive Brokers' Flex statements: base currency, cancelled trades, and sections left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { flexDate, toDetails } from '../../server/connectors/ibkr/flex.mjs';
import ibkr from '../../server/connectors/ibkr/index.mjs';
import { validateRecord } from '../../server/storage/history.mjs';
import { withStore } from '../lib/store.mjs';
import * as fixture from './ibkr.fixture.mjs';

const ctx = (extra = {}) => ({
  credentials: ibkr.validate(fixture.fields),
  fetch: fixture.fetch,
  now: () => new Date('2026-10-28T12:00:00Z'),
  flexDelayMs: 1,
  ...extra,
});

test('IBKR Flex: account value in base currency, positions and trades converted, cash activity classified', async () => {
  const snapshot = await ibkr.read(ctx());
  assert.deepEqual(
    snapshot.accounts.map(a => [a.externalId, a.currency, a.amount, a.asOf.slice(0, 10)]),
    [['U1234567:EUR', 'EUR', '11300.55', '2026-10-27']],
  );

  const details = await ibkr.details(ctx());
  const vti = details.positions.find(p => p.symbol === 'VTI');
  assert.deepEqual(
    [vti.invested, vti.pnl, vti.currency],
    ['4500.00', '900.00', 'EUR'],
    'USD position converted with fxRateToBase',
  );
  assert.equal(details.positions.length, 2, 'lot-level rows are not double counted');
  assert.ok(details.positionsAsOf);
  assert.ok(details.accountExternalId);
  assert.equal(details.trades.length, 1, 'only closing trades');
  assert.deepEqual(
    [details.trades[0].pnl, details.trades[0].fees, details.trades[0].direction],
    ['270.00', '-0.90', 'Long'],
  );
  // Results are in the account's EUR; what was traded and the currency its listing trades in are kept as reported.
  assert.deepEqual(
    [details.trades[0].currency, details.trades[0].quoteCurrency, details.trades[0].assetClass],
    ['EUR', 'USD', 'STK'],
  );
  assert.deepEqual(
    details.activities.filter(a => !['TradeOpen', 'TradeClose'].includes(a.kind)).map(a => [a.kind, a.amount]),
    [
      ['Deposit', '1000.00'],
      ['Dividend', '18.00'],
      ['Tax', '-2.70'],
    ],
    'summary rows skipped',
  );
  assert.deepEqual(
    details.balances.map(b => [b.date, b.accounts[0].total]),
    [
      ['2026-09-30', '10000.00'],
      ['2026-10-27', '11300.55'],
    ],
  );
});

test('IBKR Flex: waits while the statement is generated and explains documented errors', async () => {
  fixture.behaviour.generating = 2;
  const snapshot = await ibkr.read(ctx());
  assert.equal(snapshot.accounts.length, 1);
  await assert.rejects(
    ibkr.read(ctx({ credentials: { token: '999999999999', queryId: '987654' } })), // secret-scan: allow (synthetic IBKR token: digits only)
    /token is not valid/,
  );
  await assert.rejects(
    ibkr.read(ctx({ credentials: { token: fixture.fields.token, queryId: '111' } })),
    /Query ID is not valid/,
  );
  assert.throws(() => ibkr.validate({ token: 'abc', queryId: '1' }), /digits only/);
});

test('Flex date formats', () => {
  assert.equal(flexDate('20261015;153000'), '2026-10-15T15:30:00.000Z');
  assert.equal(flexDate('2026-10-15, 15:30:00'), '2026-10-15T15:30:00.000Z');
  assert.equal(flexDate('10/15/2026'), '2026-10-15T00:00:00.000Z');
  assert.equal(flexDate('garbage'), null);
});

test('IBKR never manufactures cash or an empty-positions proof from an omitted report section', async () => {
  const statement = {
    accountId: 'TEST',
    fromDate: '20261001',
    toDate: '20261027',
    AccountInformation: { currency: 'USD' },
    EquitySummaryInBase: {
      EquitySummaryByReportDateInBase: [{ currency: 'USD', reportDate: '20261027', total: '100.00' }],
    },
  };
  const details = toDetails(statement, ctx());
  assert.equal(details.balances[0].accounts[0].cash, null);
  assert.equal(details.positionsEvidenceComplete, false);
  const explicit = toDetails(
    {
      ...statement,
      OpenPositions: {},
      EquitySummaryInBase: {
        EquitySummaryByReportDateInBase: [
          { ...statement.EquitySummaryInBase.EquitySummaryByReportDateInBase[0], cash: '100.00' },
        ],
      },
    },
    ctx(),
  );
  assert.equal(explicit.positionsEvidenceComplete, true);
  assert.equal(explicit.balances[0].accounts[0].cash, '100.00');
});

test('IBKR: a row without a rate keeps its own currency, and a cancelled trade goes with its original', () => {
  const trade = extra => ({
    assetCategory: 'STK',
    symbol: 'EXA',
    conid: '1',
    currency: 'USD',
    dateTime: '20261005;100000',
    quantity: '10',
    tradePrice: '5',
    proceeds: '-50',
    buySell: 'BUY',
    levelOfDetail: 'EXECUTION',
    ...extra,
  });
  const statement = {
    accountId: 'TEST',
    fromDate: '20261001',
    toDate: '20261027',
    AccountInformation: { currency: 'EUR' },
    Trades: {
      Trade: [
        trade({ tradeID: '1', transactionID: '11' }),
        trade({
          tradeID: '2',
          transactionID: '12',
          quantity: '-10',
          proceeds: '50',
          buySell: 'BUY (Ca.)',
          origTradeID: '1',
        }),
        trade({ tradeID: '3', transactionID: '13' }),
      ],
    },
    CashTransactions: {
      CashTransaction: [
        { transactionID: '20', type: 'Dividends', currency: 'USD', dateTime: '20261006', amount: '7' },
        {
          transactionID: '21',
          type: 'Dividends',
          currency: 'USD',
          fxRateToBase: '0.9',
          dateTime: '20261006',
          amount: '10',
        },
      ],
    },
  };
  const rows = toDetails(statement, ctx()).activities;
  assert.deepEqual(
    rows.map(a => [a.externalId, a.kind, a.amount, a.currency]),
    [
      ['execution:13', 'TradeOpen', '-50.00', 'USD'],
      ['20', 'Dividend', '7.00', 'USD'],
      ['21', 'Dividend', '9.00', 'EUR'],
    ],
  );
  // The original was saved by an earlier sync: it can't be taken back, so the cancellation stays visible.
  const later = toDetails(statement, {
    ...ctx(),
    previous: { activities: [{ externalId: 'execution:11' }] },
  }).activities;
  assert.equal(later.find(a => a.externalId === 'execution:12').corporateAction.type, 'unknown');
  assert.ok(later.some(a => a.externalId === 'execution:11'));
});

test('IBKR: a sale that broke even is a closed trade, and one without a result is said to be missing', () => {
  const sale = (tradeID, extra) => ({
    tradeID,
    assetCategory: 'STK',
    symbol: 'EXA',
    currency: 'EUR',
    dateTime: '20261005;100000',
    quantity: '-10',
    tradePrice: '5',
    cost: '-50',
    proceeds: '50',
    buySell: 'SELL',
    openCloseIndicator: 'C',
    levelOfDetail: 'EXECUTION',
    ...extra,
  });
  const statement = {
    accountId: 'TEST',
    fromDate: '20261001',
    toDate: '20261027',
    AccountInformation: { currency: 'EUR' },
    Trades: {
      Trade: [
        sale('1', { fifoPnlRealized: '0' }),
        sale('2', {}),
        sale('3', { fifoPnlRealized: '0', openCloseIndicator: 'O' }),
        sale('4', { fifoPnlRealized: '0', levelOfDetail: 'CLOSED_LOT' }),
      ],
    },
  };
  const { trades, activities, coverage, warnings } = toDetails(statement, ctx());
  assert.deepEqual(
    trades.map(t => [t.externalId, t.pnl]),
    [['1', '0.00']],
  );
  assert.equal(coverage.closedTradesComplete, false);
  assert.ok(warnings.some(w => /without a result/.test(w)));
  statement.Trades.Trade.splice(1, 1);
  const whole = toDetails(statement, ctx());
  assert.deepEqual([whole.trades.length, whole.coverage.closedTradesComplete, whole.warnings.length], [1, true, 2]);
  assert.ok(activities.some(a => a.externalId === 'execution:1' && a.kind === 'TradeClose'));
  assert.doesNotThrow(() => trades.forEach(t => validateRecord('trade', t)));
  // One taken back in the same statement counts in neither list.
  const pnl = { fifoPnlRealized: '30' };
  statement.Trades.Trade = [
    sale('5', pnl),
    sale('6', { ...pnl, buySell: 'SELL (Ca.)', quantity: '10', origTradeID: '5' }),
    sale('7', pnl),
  ];
  const taken = toDetails(statement, ctx());
  assert.deepEqual([taken.trades.length, taken.activities.length], [1, 1]);
});

test('IBKR: a row saved under the wrong currency for want of a rate is put right by the next read', () =>
  withStore(store => {
    const row = { transactionID: '20', type: 'Dividends', currency: 'USD', dateTime: '20261006', amount: '7' };
    const sold = {
      tradeID: '5',
      assetCategory: 'STK',
      symbol: 'EXA',
      currency: 'USD',
      dateTime: '20261005;100000',
      quantity: '-10',
      tradePrice: '5',
      cost: '40',
      proceeds: '50',
      buySell: 'SELL',
      openCloseIndicator: 'C',
      fifoPnlRealized: '10',
      ibCommission: '-1',
      levelOfDetail: 'EXECUTION',
    };
    const statement = {
      accountId: 'TEST',
      fromDate: '20261001',
      toDate: '20261027',
      AccountInformation: { currency: 'EUR' },
      Trades: { Trade: [sold] },
      CashTransactions: { CashTransaction: [row] },
    };
    const { trades, activities } = toDetails(statement, { now: () => new Date('2026-10-28T12:00:00Z') });
    const dividend = activities.find(a => a.kind === 'Dividend');
    assert.deepEqual([trades[0].currency, dividend.currency], ['USD', 'USD']);
    const id = store.history.ensure('ibkr', 'ibkr:TEST', 'Sample');
    store.history.ingest(id, {
      trades: [{ ...trades[0], currency: 'EUR' }],
      activities: [{ ...dividend, currency: 'EUR' }],
    });
    assert.equal(store.history.ingest(id, { trades, activities: [dividend] }), 0, 'no conflict');
    for (const kind of ['trade', 'activity']) {
      assert.deepEqual(
        store.history.records(id, kind).map(r => r.record.currency),
        ['USD'],
      );
    }
    // Any other difference is still a conflict, and so is the same one from another source.
    const saved = { ...dividend, externalId: '21', currency: 'EUR' };
    store.history.ingest(id, { activities: [saved] });
    assert.equal(store.history.ingest(id, { activities: [{ ...saved, currency: 'USD', amount: '8.00' }] }), 1);
    const other = store.history.ensure('alpaca', 'alpaca:TEST', 'Sample');
    store.history.ingest(other, { activities: [saved] });
    assert.equal(store.history.ingest(other, { activities: [{ ...saved, currency: 'USD' }] }), 1);
  }));
