// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic corporate actions with hand-worked basis, proceeds and quantity checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rebuildKnownLots } from '../../../server/investments/derivedhistory.mjs';
import { recordsAgree } from '../../../server/storage/history.mjs';
import { buildLots } from '../../../shared/investments/lots.mjs';

const buy = (date, quantity, price, extra = {}) => ({
  kind: 'TradeOpen',
  date,
  quantity,
  price,
  symbol: 'ABC',
  currency: 'USD',
  ...extra,
});
const action = (type, extra = {}, metadata = {}) => ({
  kind: 'Adjustment',
  date: '2026-02-01',
  symbol: 'ABC',
  currency: 'USD',
  corporateAction: { type, ...metadata },
  ...extra,
});
const ledger = (events, method = 'fifo') => buildLots(events, { currency: 'USD', method })[0];
const split = (numerator = '4', denominator = '1', metadata = {}) =>
  action('split', {}, { numerator, denominator, ...metadata });

test('4:1 split changes quantity and unit cost, not total basis or acquisition date', () => {
  const events = [buy('2026-01-01', '10', '80'), split()];
  const before = structuredClone(events);
  const result = ledger(events);
  assert.equal(result.status, 'complete');
  assert.equal(result.quantity, '40');
  assert.equal(result.cost, '800.00');
  assert.equal(result.openLots[0].unitCost, '20');
  assert.equal(result.openLots[0].date, '2026-01-01');
  assert.equal(result.corporateActions[0].label, 'Split 4:1');
  assert.deepEqual(events, before);
});

for (const [method, basis, remaining] of [
  ['fifo', '100.00', '300.00'],
  ['lifo', '300.00', '100.00'],
  ['hifo', '300.00', '100.00'],
  ['average', '200.00', '200.00'],
]) {
  test(`${method} across a split preserves basis and fee-adjusted gains`, () => {
    const result = ledger(
      [
        buy('2026-01-01', '10', '10'),
        buy('2026-01-02', '10', '30'),
        split(),
        buy('2026-03-01', '40', '20', { kind: 'TradeClose', fees: '1.00' }),
      ],
      method,
    );
    assert.equal(result.status, 'complete');
    assert.equal(result.disposals[0].costBasis, basis);
    assert.equal(result.disposals[0].proceeds, '799.00');
    assert.equal(result.cost, remaining);
    assert.equal(result.quantity, '40');
  });
}

test('HIFO compares pre-split lots with new post-split buys on the same unit basis', () => {
  const result = ledger(
    [
      buy('2026-01-01', '10', '80', { externalId: 'old' }),
      split(),
      buy('2026-02-02', '10', '30', { externalId: 'new' }),
      buy('2026-03-01', '10', '40', { kind: 'TradeClose' }),
    ],
    'hifo',
  );
  assert.equal(result.disposals[0].lots[0].id, 'new');
  assert.equal(result.disposals[0].costBasis, '300.00');
});

for (const method of ['fifo', 'lifo', 'hifo', 'average']) {
  test(`${method}: 1:10 reverse split disposes the fraction for reported cash`, () => {
    const result = ledger(
      [buy('2026-01-01', '15', '20'), split('1', '10', { cashInLieu: { quantity: '0.5', amount: '110.00' } })],
      method,
    );
    assert.equal(result.status, 'complete');
    assert.equal(result.quantity, '1');
    assert.equal(result.cost, '200.00');
    assert.equal(result.openLots[0].unitCost, '200');
    assert.deepEqual(
      result.disposals.map(row => [row.quantity, row.costBasis, row.proceeds, row.realisedGain]),
      [['0.5', '100.00', '110.00', '10.00']],
    );
    assert.deepEqual(
      result.corporateActions.map(row => row.label),
      ['Split 1:10', 'Cash in lieu'],
    );
  });
}

test('Revolut signed share deltas apply to the open quantity on the effective date', () => {
  const result = ledger([
    buy('2026-01-01', '10', '20'),
    buy('2026-01-15', '2', '30', { kind: 'TradeClose' }),
    { kind: 'Adjustment', date: '2026-02-01', symbol: 'ABC', currency: 'USD', split: true, quantity: '24' },
    { kind: 'Adjustment', date: '2026-03-01', symbol: 'ABC', currency: 'USD', split: true, quantity: '-16' },
  ]);
  assert.equal(result.quantity, '16');
  assert.equal(result.cost, '160.00');
  assert.equal(result.openLots[0].unitCost, '10');
  assert.deepEqual(
    result.corporateActions.map(row => row.label),
    ['Split 4:1', 'Split 1:2'],
  );
});

const dividend = {
  kind: 'Dividend',
  date: '2026-02-01',
  symbol: 'ABC',
  currency: 'USD',
  externalId: 'dividend',
  quantity: '0.5',
  price: '40',
  amount: '20.00',
};

test('one-row DRIP retains income evidence and creates a fractional buy lot', () => {
  const events = [buy('2026-01-01', '1', '10'), dividend];
  const before = structuredClone(events);
  const result = ledger(events);
  assert.equal(result.quantity, '1.5');
  assert.equal(result.cost, '30.00');
  assert.equal(result.openLots[1].unitCost, '40');
  assert.equal(result.corporateActions[0].label, 'Dividend reinvestment');
  assert.deepEqual(events, before);
});

test('dividend plus matching buy creates only one lot, regardless of saved order', () => {
  const reinvested = buy(dividend.date, dividend.quantity, dividend.price, { externalId: 'reinvested', fees: '0.10' });
  for (const events of [
    [dividend, reinvested],
    [reinvested, dividend],
  ]) {
    const result = ledger(events);
    assert.equal(result.quantity, '0.5');
    assert.equal(result.cost, '20.10');
    assert.equal(result.openLots.length, 1);
    assert.equal(result.corporateActions.length, 1);
  }
  assert.equal(ledger([{ ...dividend, quantity: null, price: null }]), undefined);
});

test('an explicit reinvestment link handles different posting times and rejects missing or ambiguous buys', () => {
  const linked = { ...dividend, corporateAction: { type: 'reinvestment', tradeExternalId: 'reinvested' } };
  const reinvested = buy('2026-02-02', '0.5', '40', { externalId: 'reinvested' });
  assert.equal(ledger([linked, reinvested]).quantity, '0.5');
  assert.equal(ledger([linked]).reason, 'ambiguous reinvestment buy');
  assert.equal(
    ledger([dividend, { ...reinvested, date: dividend.date }, { ...reinvested, date: dividend.date }]).reason,
    'ambiguous reinvestment buy',
  );
  assert.equal(ledger([{ ...dividend, price: null }]).reason, 'unknown reinvestment price');
});

for (const type of ['spinoff', 'dividendInKind']) {
  test(`${type} uses reported basis, including an explicit zero, never invents one`, () => {
    for (const costBasis of ['30.00', '0.00']) {
      const result = ledger([action(type, { symbol: 'NEW', quantity: '3', kind: 'Dividend' }, { costBasis })]);
      assert.equal(result.status, 'complete');
      assert.equal(result.quantity, '3');
      assert.equal(result.cost, costBasis);
      assert.equal(result.openLots[0].unitCost, costBasis === '0.00' ? '0' : '10');
    }
    const holdings = buildLots([buy('2026-01-01', '10', '10'), action(type, { symbol: 'NEW', quantity: '3' })], {
      currency: 'USD',
    });
    assert.equal(holdings[0].status, 'complete');
    assert.equal(holdings[1].reason, 'missing corporate-action cost basis');
  });
}

test('unrecognised actions and nonrepresentable ratios remain unknown, without partial results', () => {
  for (const [event, reason] of [
    [action('merger'), 'unsupported corporate action: merger'],
    [split('1', '0'), 'unknown split ratio'],
    [split('1', '3'), 'split exceeds 12-decimal quantity precision'],
    [split('1', '10', { cashInLieu: { quantity: '0.5' } }), 'unknown cash-in-lieu proceeds'],
    [action('cashInLieu', { quantity: '20', amount: '1.00' }), 'missing opening position'],
  ]) {
    const result = ledger([buy('2026-01-01', '10', '10'), event]);
    assert.equal(result.status, 'unknown');
    assert.equal(result.reason, reason);
    assert.deepEqual(result.corporateActions, []);
  }
});

test('cash in lieu can also be a separate disposal after the reverse split', () => {
  const result = ledger([
    buy('2026-01-01', '15', '20'),
    split('1', '10'),
    action('cashInLieu', { date: '2026-02-02', quantity: '0.5', amount: '110.00', fees: '1.00' }),
  ]);
  assert.equal(result.quantity, '1');
  assert.equal(result.disposals[0].proceeds, '109.00');
  assert.equal(result.disposals[0].realisedGain, '9.00');
});

test('derived history withholds all corporate-action shapes until the saved price basis is proven', () => {
  const purchase = buy('2026-01-01', '10', '10');
  for (const [event, reason] of [
    [split(), 'missing split coverage'],
    [dividend, 'corporate action'],
    [action('spinoff', { quantity: '3' }, { costBasis: '30.00' }), 'corporate action'],
    [{ ...split(), symbol: null }, 'corporate action'],
    [{ ...split(), corporateAction: undefined, kind: 'Split' }, 'unknown split ratio'],
  ]) {
    const result = rebuildKnownLots(
      [purchase, event],
      { ABC: [{ date: '2026-01-01', close: '10' }] },
      { from: '2026-01-01', to: '2026-01-03', currency: 'USD' },
    );
    assert.equal(result.status, 'unknown');
    assert.ok(result.series.every(row => row.value === null));
    assert.equal(result.withheld[0].reason, reason);
  }
});

test('re-imports cannot silently change a saved split ratio or allocated basis', () => {
  const saved = { ...split(), amount: '0.00' };
  assert.equal(recordsAgree('activity', saved, structuredClone(saved)), true);
  assert.equal(
    recordsAgree('activity', saved, { ...saved, corporateAction: { type: 'split', numerator: '3', denominator: '1' } }),
    false,
  );
  const spinoff = { ...action('spinoff', { quantity: '3' }, { costBasis: '30.00' }), amount: '0.00' };
  assert.equal(
    recordsAgree('activity', spinoff, { ...spinoff, corporateAction: { type: 'spinoff', costBasis: '50.00' } }),
    false,
  );
});
