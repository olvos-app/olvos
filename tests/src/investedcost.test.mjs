// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What was invested in a holding on a past day, from its real lot ledger.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildLots } from '../../shared/investments/lots.mjs';
import { investedCost } from '../../src/lib/investedCost.mjs';

const trade = (kind, date, quantity, price, more = {}) => ({
  kind,
  symbol: 'ACME',
  date,
  currency: 'USD',
  quantity,
  price,
  ...more,
});
const buy = (...rest) => trade('TradeOpen', ...rest);
const sell = (...rest) => trade('TradeClose', ...rest);
const ledger = (trades, method = 'fifo', symbol = 'ACME') =>
  buildLots(trades, { method, currency: 'USD' }).find(row => row.symbol === symbol);

test('each past day counts what its own lots cost, not a share of what a later sale cost in all', () => {
  const holding = ledger([
    buy('2026-01-01', '10', '10'),
    buy('2026-01-11', '10', '30'),
    sell('2026-01-31', '20', '35'),
  ]);
  const on = date => investedCost(holding, 'ACME', 'fifo', date);
  assert.deepEqual(
    ['2025-12-31', '2026-01-01', '2026-01-05', '2026-01-11', '2026-01-30', '2026-01-31'].map(on),
    [0, 100, 100, 400, 400, 0],
  );
});

test('a sale of part of a lot leaves the rest at its own cost', () => {
  const holding = ledger([
    buy('2026-01-01', '10', '10'),
    buy('2026-01-11', '10', '30'),
    sell('2026-01-20', '15', '35'),
  ]);
  assert.equal(investedCost(holding, 'ACME', 'fifo', '2026-01-15'), 400);
  assert.equal(investedCost(holding, 'ACME', 'fifo', '2026-01-20'), 150);
});

test('a trade saved with its time counts from its own day', () => {
  const holding = ledger([buy('2026-01-01T14:30:00Z', '10', '10'), sell('2026-01-05T09:00:00Z', '10', '12')]);
  assert.equal(investedCost(holding, 'ACME', 'fifo', '2026-01-01'), 100);
  assert.equal(investedCost(holding, 'ACME', 'fifo', '2026-01-05'), 0);
});

test('average cost says nothing of past days once a second buy has been spread over the first', () => {
  const two = ledger([buy('2026-01-01', '10', '10'), buy('2026-01-11', '10', '30')], 'average');
  assert.equal(investedCost(two, 'ACME', 'average', '2026-01-05'), null);
  const one = ledger([buy('2026-01-01', '10', '10'), sell('2026-01-20', '4', '12')], 'average');
  assert.equal(investedCost(one, 'ACME', 'average', '2026-01-05'), 100);
  assert.equal(investedCost(one, 'ACME', 'average', '2026-01-20'), 60);
});

test('a listing whose lots moved to another has no invested cost of its own; a split keeps it', () => {
  const terms = { actionId: 'M1', fromSymbol: 'ACME', toSymbol: 'NEWCO', numerator: '1', denominator: '2' };
  const events = [
    buy('2026-01-01', '10', '10'),
    { ...trade('CorporateAction', '2026-02-01', '10'), corporateAction: { type: 'exchange', ...terms } },
    {
      ...trade('CorporateAction', '2026-02-01', '5'),
      symbol: 'NEWCO',
      corporateAction: { type: 'exchangeIn', ...terms },
    },
  ];
  assert.equal(ledger(events).status, 'complete');
  assert.equal(investedCost(ledger(events), 'ACME', 'fifo', '2026-01-15'), null);
  assert.equal(investedCost(ledger(events, 'fifo', 'NEWCO'), 'NEWCO', 'fifo', '2026-02-01'), 100);
  const split = ledger([
    buy('2026-01-01', '10', '10'),
    {
      ...trade('Adjustment', '2026-01-10'),
      corporateAction: { type: 'split', numerator: '4', denominator: '1' },
    },
  ]);
  assert.equal(investedCost(split, 'ACME', 'fifo', '2026-01-05'), 100);
});

test('an incomplete ledger or a short sale has no invested cost', () => {
  assert.equal(investedCost(undefined, 'ACME', 'fifo', '2026-01-05'), null);
  assert.equal(investedCost(ledger([sell('2026-01-01', '1', '10')]), 'ACME', 'fifo', '2026-01-05'), null);
  const short = ledger([buy('2026-01-01', '1', '10', { direction: 'Short', positionEffect: 'open' })]);
  assert.equal(short.status, 'complete');
  assert.equal(investedCost(short, 'ACME', 'fifo', '2026-01-05'), null);
});
