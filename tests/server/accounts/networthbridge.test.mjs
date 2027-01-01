// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why net worth changed: parts that add up exactly to the change, and gaps where history is missing.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createNetWorthChanges } from '../../../server/accounts/networthchanges.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import {
  endpointChange,
  movementCauses,
  netWorthBridge,
  transferSign,
} from '../../../shared/accounts/networthbridge.mjs';
import { minor } from '../../../shared/core/domain.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, kind = 'Cash', extra = {}) => ({
  id,
  name: id,
  institution: 'Manual',
  kind,
  currency: 'EUR',
  amount: '100.00',
  fx: '1',
  asOf: '2026-01-01',
  fxDate: '2026-01-01',
  ...extra,
});
const row = (id, accountId, kind, amount, date = '2026-03-10', extra = {}) => ({
  id,
  accountId,
  date,
  description: id,
  amount,
  kind,
  category: kind === 'Transfer' ? 'Internal transfer' : 'Other',
  ...extra,
});
const eur = rows => movementCauses(rows, rows.accounts, t => minor(t.amount));
const total = bridge => [...bridge.parts.flatMap(p => p.causes.map(c => c.value)), bridge.unexplained ?? 0n];

test('each part with its causes reconciles exactly to the change, in minor units', () => {
  const accounts = [
    account('bank'),
    account('broker', 'Investments'),
    account('flat', 'Property'),
    account('loan', 'Debt'),
  ];
  const rows = Object.assign(
    [
      row('salary', 'bank', 'Income', '3000.00'),
      row('rent', 'bank', 'Expense', '1200.10'),
      row('refund', 'bank', 'Income', '20.05', '2026-03-12', { refundOf: 'rent' }),
      row('to-broker', 'bank', 'Contribution', '500.00'),
      row('to-loan', 'bank', 'Transfer', '400.00', '2026-03-10', { originalKind: 'Expense' }),
      row('repaid', 'loan', 'Transfer', '400.00'),
      row('interest', 'loan', 'Expense', '35.33'),
    ],
    { accounts },
  );
  const moved = eur(rows);
  assert.deepEqual(moved.bank.causes, { moneyIn: 300000n, moneyOut: -118005n, moved: -90000n });
  assert.deepEqual(moved.loan.causes, { paidDown: 40000n, added: -3533n });
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'bank', part: 'cash', start: 500000n, end: 591995n, history: 'series', from: '2026-01-01' },
      { id: 'broker', part: 'investments', start: 1000000n, end: 1072550n, history: 'series', from: '2026-01-01' },
      { id: 'flat', part: 'other', start: 20000000n, end: 20500000n, history: 'valued', from: '2025-06-01' },
      { id: 'loan', part: 'debts', start: -800000n, end: -763533n, history: 'valued', from: '2025-06-01' },
    ],
    movements: { ...moved, broker: { causes: { contributions: 50000n } } },
  });
  assert.equal(bridge.change, 591995n - 500000n + 72550n + 500000n + 36467n);
  assert.deepEqual(bridge.gaps, []);
  // Cash: +3000 − 1180.05 − 900 moved = +919.95, exactly what the balance did: nothing unexplained there.
  assert.equal(bridge.unexplained, 0n);
  assert.equal(
    total(bridge).reduce((a, b) => a + b, 0n),
    bridge.change,
  );
  const investments = bridge.parts.find(p => p.key === 'investments');
  assert.deepEqual(investments.causes, [
    { key: 'contributions', value: 50000n },
    { key: 'market', value: 22550n },
  ]);
  assert.deepEqual(bridge.parts.find(p => p.key === 'other').causes, [{ key: 'valuations', value: 500000n }]);
});

test('a matched transfer between two of your cash accounts nets to zero', () => {
  const accounts = [account('a'), account('b')];
  // A confirmed match keeps each side's direction in originalKind.
  const rows = Object.assign(
    [
      row('out', 'a', 'Transfer', '250.00', '2026-03-10', { originalKind: 'Expense', linkedTo: 'in' }),
      row('in', 'b', 'Transfer', '250.00', '2026-03-11', { originalKind: 'Income', linkedTo: 'out' }),
    ],
    { accounts },
  );
  const moved = eur(rows);
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'a', part: 'cash', start: 100000n, end: 75000n, history: 'series', from: '2026-01-01' },
      { id: 'b', part: 'cash', start: 0n, end: 25000n, history: 'series', from: '2026-01-01' },
    ],
    movements: moved,
  });
  assert.equal(bridge.change, 0n);
  assert.deepEqual(bridge.parts[0].causes, [], 'the two sides cancel: no cause to show');
  assert.equal(bridge.unexplained, 0n);
});

test('a transfer goes the way its record says, into a debt, and nowhere when nothing says', () => {
  assert.equal(transferSign({ kind: 'Transfer', originalKind: 'Income' }, account('a')), 1);
  assert.equal(transferSign({ kind: 'Transfer', sourceEvidence: { amount: '-5.00' } }, account('a')), -1);
  assert.equal(transferSign({ kind: 'Transfer', sourceEvidence: { amount: '5.00' } }, account('a')), 1);
  assert.equal(transferSign({ kind: 'Contribution' }, account('a')), -1);
  assert.equal(transferSign({ kind: 'Transfer' }, account('card', 'Debt')), 1);
  assert.equal(transferSign({ kind: 'Transfer' }, account('a')), null);
});

test('an incomplete history gives a gap from its first known day, never an unexplained number', () => {
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'bank', part: 'cash', start: 100000n, end: 120000n, history: 'series', from: '2026-03-15' },
      { id: 'flat', part: 'other', start: 500000n, end: 500000n, history: 'valued', from: '2025-01-01' },
    ],
  });
  assert.equal(bridge.unexplained, null);
  assert.deepEqual(bridge.gaps, [{ part: 'cash', from: '2026-03-15' }]);
  assert.equal(bridge.change, 20000n, 'the change itself is still the chart’s');
});

test('a held balance that moved, incomplete movements and unknown deposits are gaps too', () => {
  const held = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [{ id: 'bank', part: 'cash', start: 100000n, end: 100000n, history: 'held', from: '2026-01-01' }],
    movements: { bank: { causes: { moneyIn: 0n, moneyOut: -5000n, moved: 0n } } },
  });
  assert.deepEqual(held.gaps, [{ part: 'cash', from: null }]);
  assert.equal(held.unexplained, null);
  const still = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [{ id: 'bank', part: 'cash', start: 100000n, end: 100000n, history: 'held', from: '2026-01-01' }],
  });
  assert.deepEqual(still.gaps, [], 'a balance kept by hand that nothing moved is known');
  assert.equal(still.unexplained, 0n);
  const partial = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'bank', part: 'cash', start: 0n, end: 1000n, history: 'series', from: '2026-01-01' },
      { id: 'broker', part: 'investments', start: 0n, end: 1000n, history: 'series', from: '2026-01-01' },
    ],
    movements: {
      bank: { causes: { moneyIn: 1000n }, complete: false, from: '2026-03-20' },
      broker: { causes: {}, complete: false, from: '2026-03-05' },
    },
  });
  assert.deepEqual(partial.gaps, [
    { part: 'cash', from: '2026-03-20' },
    { part: 'investments', from: '2026-03-05' },
  ]);
  assert.equal(partial.unexplained, null);
  assert.deepEqual(partial.parts.find(p => p.key === 'investments').causes, [], 'no split made up');
});

test('a first recorded value the day after the start covers it; any later one does not', () => {
  const valued = from =>
    netWorthBridge({
      start: '2026-03-01',
      end: '2026-03-31',
      accounts: [{ id: 'gold', part: 'other', start: 100n, end: 200n, history: 'valued', from }],
    }).gaps;
  assert.deepEqual(valued('2026-03-02'), []);
  assert.deepEqual(valued('2026-03-03'), [{ part: 'other', from: '2026-03-03' }]);
});

test('a debt without movements is paid down or added by its recorded values', () => {
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'loan', part: 'debts', start: -100000n, end: -90000n, history: 'valued', from: '2025-01-01' },
      { id: 'card', part: 'debts', start: -1000n, end: -1500n, history: 'valued', from: '2025-01-01' },
    ],
  });
  assert.deepEqual(bridge.parts[0].causes, [
    { key: 'paidDown', value: 10000n },
    { key: 'added', value: -500n },
  ]);
  assert.equal(bridge.unexplained, 0n);
});

test('the server counts booked movements after the start day at your share, never pending ones', async () => {
  await withStore(store => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account('a'), account('b'), account('joint', 'Cash', { share: 50 }), account('card', 'Debt')],
      transactions: [
        row('before', 'a', 'Income', '999.00', '2026-03-01'),
        row('salary', 'a', 'Income', '2000.00', '2026-03-02'),
        row('waiting', 'a', 'Expense', '80.00', '2026-03-05', { pending: true }),
        row('shop', 'joint', 'Expense', '100.01', '2026-03-06'),
        row('out', 'a', 'Transfer', '300.00', '2026-03-07', { originalKind: 'Expense', linkedTo: 'in' }),
        row('in', 'b', 'Transfer', '300.00', '2026-03-07', { originalKind: 'Income', linkedTo: 'out' }),
        row('repay', 'a', 'Transfer', '50.00', '2026-03-08', { originalKind: 'Expense' }),
        row('hand', 'b', 'Transfer', '20.00', '2026-03-09'),
        row('repaid', 'card', 'Transfer', '50.00', '2026-03-08'),
        row('after', 'a', 'Expense', '1.00', '2026-04-01'),
      ],
    });
    const changes = createNetWorthChanges(store, createAnalytics(store));
    const result = changes.changes({ from: '2026-03-01', to: '2026-03-31', currency: 'EUR' });
    assert.deepEqual(result.accounts.a.causes, { moneyIn: '2000.00', moneyOut: '0.00', moved: '-350.00' });
    assert.deepEqual(result.accounts.b.causes, { moneyIn: '0.00', moneyOut: '0.00', moved: '300.00' });
    assert.deepEqual(result.accounts.joint.causes, { moneyIn: '0.00', moneyOut: '-50.01', moved: '0.00' });
    assert.deepEqual(result.accounts.card.causes, { paidDown: '50.00', added: '0.00' });
    assert.equal(result.accounts.b.undirected, 1, 'a transfer nothing gives a direction is counted apart');
    assert.throws(() => changes.changes({ from: '2026-04-01', to: '2026-03-01' }), /two days/);
  });
});

test('a hand-entered pair of transfers with no direction is a gap, never a line under between your accounts', () => {
  const accounts = [account('savings'), account('current')];
  const rows = Object.assign(
    [row('from', 'savings', 'Transfer', '400.00'), row('to', 'current', 'Transfer', '400.00')],
    { accounts },
  );
  const moved = eur(rows);
  assert.deepEqual(moved.savings.causes, { moneyIn: 0n, moneyOut: 0n, moved: 0n });
  assert.equal(moved.savings.undirected, 1);
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'savings', part: 'cash', start: 100000n, end: 60000n, history: 'series', from: '2026-01-01' },
      { id: 'current', part: 'cash', start: 0n, end: 40000n, history: 'series', from: '2026-01-01' },
    ],
    movements: moved,
  });
  assert.deepEqual(bridge.parts[0].causes, []);
  assert.deepEqual(bridge.gaps, [{ part: 'cash', from: null, reason: 'direction' }]);
  assert.equal(bridge.unexplained, null);
  // A confirmed pair says which way each side went, even when only one side records it.
  const linked = eur(
    Object.assign(
      [
        row('from', 'savings', 'Transfer', '400.00', '2026-03-10', { linkedTo: 'to', originalKind: 'Expense' }),
        row('to', 'current', 'Transfer', '400.00', '2026-03-10', { linkedTo: 'from' }),
      ],
      { accounts },
    ),
  );
  assert.equal(linked.current.causes.moved, 40000n);
  assert.equal(linked.current.undirected, 0);
});

test('a hand-kept investment shows its new values, never a market figure', () => {
  // 10,000 to 12,000 with 1,500 paid in that no record holds: the market can't be told apart, so none is shown.
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'pension', part: 'investments', start: 1000000n, end: 1200000n, history: 'valued', from: '2025-01-01' },
    ],
  });
  assert.deepEqual(bridge.parts[0].causes, [{ key: 'valuations', value: 200000n }]);
  assert.equal(bridge.unexplained, 0n);
  // Beside a synced one, only the synced one's change is split.
  const mixed = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [
      { id: 'pension', part: 'investments', start: 1000000n, end: 1200000n, history: 'valued', from: '2025-01-01' },
      { id: 'broker', part: 'investments', start: 500000n, end: 560000n, history: 'series', from: '2025-01-01' },
    ],
    movements: { broker: { causes: { contributions: 50000n } } },
  });
  assert.deepEqual(mixed.parts[0].causes, [
    { key: 'valuations', value: 200000n },
    { key: 'contributions', value: 50000n },
    { key: 'market', value: 10000n },
  ]);
  // A synced account with no record of what was put in is a gap, not a market figure.
  const unknown = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [{ id: 'broker', part: 'investments', start: 0n, end: 100n, history: 'series', from: '2025-01-01' }],
  });
  assert.deepEqual(unknown.gaps, [{ part: 'investments', from: null }]);
  assert.deepEqual(unknown.parts[0].causes, []);
});

test('the badge and the bridge round the same way: 100.004 to 200.006 is +100.01 in both', () => {
  assert.equal(endpointChange(100.004, 200.006, 2), 100.01);
  const bridge = netWorthBridge({
    start: '2026-03-01',
    end: '2026-03-31',
    accounts: [{ id: 'gold', part: 'other', start: 10000n, end: 20001n, history: 'valued', from: '2025-01-01' }],
  });
  assert.equal(Number(bridge.change) / 100, endpointChange(100.004, 200.006, 2));
  assert.equal(endpointChange(1, 2, 0), 1);
});

test('money paid back counts at its purchase’s share, also when the purchase is from before the days asked for', () =>
  withStore(store => {
    store.save({
      version: 1,
      demo: false,
      accounts: [account('joint', 'Cash', { share: 50, status: 'archived', archivedOn: '2026-02-25' }), account('own')],
      transactions: [
        row('buy', 'joint', 'Expense', '100.00', '2026-02-20'),
        row('back', 'own', 'Income', '100.00', '2026-03-10', { refundOf: 'buy' }),
      ],
    });
    const changes = createNetWorthChanges(store, createAnalytics(store));
    for (const from of ['2026-02-01', '2026-03-01']) {
      assert.equal(changes.changes({ from, to: '2026-03-31' }).accounts.own.causes.moneyOut, '50.00', from);
    }
  }));
