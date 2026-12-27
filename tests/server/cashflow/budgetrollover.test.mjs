// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a month leaves over or overspends moves to the next one, and is unknown once any month is.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { budgetStatus, createBudgets } from '../../../server/cashflow/budgets.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { budgetCarry, rolloverSpending } from '../../../shared/cashflow/budgets.mjs';
import { minor } from '../../../shared/core/domain.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const spending = entries => new Map(entries.map(([month, amount]) => [month, amount === null ? null : BigInt(amount)]));

test('rollover chains underspend and overspend in integer minor units without clamping', () => {
  const months = spending([
    ['2026-01', 6000],
    ['2026-02', 18000],
    ['2026-03', 17000],
  ]);
  assert.equal(budgetCarry(10000n, months, '2026-01', '2026-01'), 0n);
  assert.equal(budgetCarry(10000n, months, '2026-02', '2026-01'), 4000n);
  assert.equal(budgetCarry(10000n, months, '2026-03', '2026-01'), -4000n);
  assert.equal(budgetCarry(10000n, months, '2026-04', '2026-01'), -11000n);
});

test('rollover starts when enabled, or at the first complete spending month, never earlier', () => {
  const months = spending([
    ['2026-01', 99999],
    ['2026-03', 6000],
    ['2026-04', 8000],
  ]);
  assert.equal(budgetCarry(10000n, months, '2026-04', '2026-03'), 4000n);
  assert.equal(
    budgetCarry(
      10000n,
      spending([
        ['2026-01', null],
        ['2026-03', 6000],
      ]),
      '2026-04',
      '2026-01',
    ),
    4000n,
  );
  assert.equal(budgetCarry(10000n, months, '2026-02', '2026-03'), 0n);
  assert.equal(budgetCarry(10000n, new Map(), '2026-04', '2026-03'), null);
  assert.equal(
    budgetCarry(
      10000n,
      spending([
        ['2026-01', null],
        ['2026-03', 6000],
      ]),
      '2026-03',
      '2026-01',
    ),
    0n,
  );
});

test('a missing or incomplete month poisons the rest of an established carry chain', () => {
  for (const gap of [[], [['2026-02', null]]]) {
    const months = spending([['2026-01', 6000], ...gap, ['2026-03', 8000]]);
    assert.equal(budgetCarry(10000n, months, '2026-04', '2026-01'), null);
  }
  const zero = spending([
    ['2026-01', 0],
    ['2026-02', 0],
  ]);
  assert.equal(budgetCarry(1n, zero, '2026-03', '2026-01'), 2n);
});

const account = { id: 'bank', kind: 'Cash', currency: 'EUR', fx: '1' };
const row = (id, date, amount, extra = {}) => ({
  id,
  accountId: 'bank',
  date,
  amount,
  kind: 'Expense',
  category: 'Groceries',
  ...extra,
});
const rows = [
  row('shop', '2026-01-10', '80.00'),
  row('refund', '2026-01-12', '20.00', { kind: 'Income', refundOf: 'shop' }),
  row('bill', '2026-01-02', '500.00', { category: 'Housing' }),
  row('transfer', '2026-01-02', '1000.00', { kind: 'Transfer' }),
  row('feb', '2026-02-10', '170.00'),
];
const coverage = new Map([['bank', [{ from: '2026-01-01', to: '2026-03-31' }]]]);
const options = { month: '2026-03', currency: 'EUR', today: '2026-03-10', coverage };
const setting = { rollover: true, rolloverFrom: '2026-01' };

test('pure spending respects refunds, splits, known empty months and flexible bills', () => {
  const calculate = (extra = {}) =>
    rolloverSpending(rows, [account], {
      ...options,
      from: '2026-01',
      category: 'Groceries',
      ...extra,
    });
  assert.deepEqual(
    [...calculate()],
    [
      ['2026-01', 6000n],
      ['2026-02', 17000n],
    ],
  );
  assert.deepEqual([...calculate({ category: null, billIds: new Set(['bill']) })], [...calculate()]);
  assert.equal(calculate({ month: '2026-04', today: '2026-04-02' }).get('2026-03'), 0n);
  const split = [
    row('split', '2026-01-10', '100.00', {
      splits: [
        { category: 'Groceries', amount: '40.00' },
        { category: 'Travel', amount: '60.00' },
      ],
    }),
  ];
  assert.equal(
    rolloverSpending(split, [account], { ...options, from: '2026-01', category: 'Groceries' }).get('2026-01'),
    4000n,
  );
});

test('uncovered, partially covered, pending and missing FX spending remain unknown', () => {
  const calculate = (data, accounts, covered = coverage) =>
    rolloverSpending(data, accounts, {
      ...options,
      from: '2026-01',
      category: 'Groceries',
      coverage: covered,
    }).get('2026-01');
  assert.equal(calculate(rows, [account], new Map()), null);
  assert.equal(calculate(rows, [account], new Map([['bank', [{ from: '2026-01-02', to: '2026-01-31' }]]])), null);
  assert.equal(calculate([row('pending', '2026-01-10', '10.00', { pending: true })], [account]), null);
  assert.equal(calculate(rows, [{ ...account, currency: 'USD', fx: null }]), null);
  assert.equal(calculate(rows, [account, { ...account, id: 'unknown' }]), null);
  assert.equal(calculate(rows, [account, { ...account, id: 'unknown', status: 'hidden' }]), 6000n);
  const closed = { ...account, id: 'unknown', status: 'archived', archivedOn: '2026-01-15' };
  assert.equal(calculate(rows, [account, { ...closed, archivedOn: '2026-01-01' }]), 6000n, 'closed before the month');
  assert.equal(calculate(rows, [account, closed]), null, 'closed mid-month: its first half is still unknown');
  const upToClosing = new Map([...coverage, ['unknown', [{ from: '2026-01-01', to: '2026-01-14' }]]]);
  assert.equal(calculate(rows, [account, closed], upToClosing), 6000n, 'complete up to the day before closing');
  assert.equal(
    calculate(rows, [account, { ...closed, archivedOn: '2026-02-15' }], upToClosing),
    null,
    'open all month',
  );
});

test('adjacent coverage windows combine, a one-day gap stays unknown, and FX uses exact minor units', () => {
  const calculate = periods =>
    rolloverSpending([row('cent', '2026-01-10', '0.03')], [{ ...account, currency: 'USD' }], {
      ...options,
      from: '2026-01',
      category: 'Groceries',
      rates: { EUR: '1', USD: '1.5' },
      coverage: new Map([['bank', periods]]),
    }).get('2026-01');
  assert.equal(
    calculate([
      { from: '2026-01-16', to: '2026-01-31' },
      { from: '2026-01-01', to: '2026-01-15' },
    ]),
    2n,
  );
  assert.equal(
    calculate([
      { from: '2026-01-01', to: '2026-01-15' },
      { from: '2026-01-17', to: '2026-01-31' },
    ]),
    null,
  );
});

test('budget API saves rollover switches and exposes carry from complete synthetic spending without a listener', async () => {
  await withStore(async store => {
    const workspace = demoWorkspace();
    store.save(workspace);
    const handler = createHandler(store, undefined, undefined, { latest: async () => ({ rates: { EUR: '1' } }) });
    const call = localClient(handler);
    const month = localDate().slice(0, 7);
    const previous = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1))
      .toISOString()
      .slice(0, 7);
    const input = {
      currency: 'EUR',
      limits: { Groceries: '500' },
      month: previous,
      rollovers: { Groceries: { rollover: true } },
    };
    assert.equal((await call('budgets/save', input)).status, 200);
    const result = await call('budgets', { month, currency: 'EUR' });
    assert.equal(result.status, 200);
    const used = workspace.transactions
      .filter(transaction => transaction.date.startsWith(previous) && transaction.category === 'Groceries')
      .reduce((total, transaction) => total + minor(transaction.amount, 2), 0n);
    assert.equal(result.json.items[0].carry, Number(50000n - used) / 100);
    assert.equal(result.json.saved.rollovers.Groceries.rolloverFrom, previous);
    assert.equal((await call('budgets/save', { ...input, rollovers: { Groceries: { rollover: 'yes' } } })).status, 400);
  });
});

test('category and flexible limits use their own carry, including negative effective limits and month history', () => {
  const saved = { currency: 'EUR', limits: { Groceries: '100' }, rollovers: { Groceries: setting } };
  const status = budgetStatus(rows, [account], saved, options);
  assert.equal(status.items[0].carry, -30);
  assert.equal(status.items[0].limit, 70);
  assert.deepEqual(
    status.history.map(month => month.limit),
    [100, 140],
  );
  const flexible = budgetStatus(
    rows,
    [account],
    { ...saved, model: 'flexible', flexible: '100', flexibleRollover: setting },
    {
      ...options,
      bills: { ids: new Set(['bill']), monthly: 500 },
    },
  );
  assert.equal(flexible.items[0].carry, -30);
  assert.equal(flexible.items[0].limit, 70);
  const over = budgetStatus([row('big', '2026-01-10', '250')], [account], saved, { ...options, month: '2026-02' });
  assert.equal(over.items[0].limit, -50);
  assert.equal(over.items[0].state, 'over');
  const unknown = budgetStatus(rows, [account], saved, { ...options, coverage: new Map() });
  assert.equal(unknown.items[0].carry, null);
  assert.equal(unknown.items[0].limit, null);
  assert.equal(unknown.items[0].left, null);
  assert.equal(unknown.items[0].state, 'unknown');
  assert.equal(unknown.limit, null);
  const legacy = budgetStatus(rows, [account], { currency: 'EUR', limits: { Groceries: '100' } }, options);
  assert.equal(legacy.items[0].limit, 100);
  assert.equal(legacy.items[0].rollover, false);
});

test('budget service only accepts complete statement periods and transaction windows without pending entries', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [
        {
          ...account,
          name: 'Synthetic bank',
          institution: 'Example',
          amount: '500',
          asOf: '2026-03-10',
          fxDate: '2026-03-10',
        },
      ],
      transactions: rows.map(transaction => ({ ...transaction, description: 'Synthetic purchase' })),
    });
    store.cache.put('budgets', { currency: 'EUR', limits: { Groceries: '100' }, rollovers: { Groceries: setting } });
    let details;
    const budgets = createBudgets(store, undefined, { today: () => '2026-03-10', history: () => details });
    const carry = () => budgets.status({ month: '2026-03', currency: 'EUR' }).items[0].carry;
    const period = { from: '2026-01-01', to: '2026-02-28' };
    details = { imports: [{ period, partial: true }] };
    assert.equal(carry(), null);
    details = { imports: [{ period, partial: false }] };
    assert.equal(carry(), -30);
    details = { transactionCoverage: [{ ...period, status: 'partial', pendingCount: 0 }] };
    assert.equal(carry(), null);
    details = { transactionCoverage: [{ ...period, status: 'complete', pendingCount: 1 }] };
    assert.equal(carry(), null);
    details = { transactionCoverage: [{ ...period, status: 'complete', pendingCount: 0 }] };
    assert.equal(carry(), -30);
  });
});

test('rollover settings validate, retain starts on edits, reset on re-enable, and survive full export and encrypted restore', async () => {
  await withStore(async store => {
    store.save(emptyWorkspace());
    const budgets = createBudgets(store, undefined, { today: () => '2026-03-10' });
    const input = {
      currency: 'EUR',
      limits: { Groceries: '100' },
      flexible: '300',
      month: '2026-01',
      rollovers: { Groceries: { rollover: true } },
      flexibleRollover: { rollover: true },
    };
    budgets.save(input);
    assert.deepEqual(store.cache.get('budgets').rollovers.Groceries, setting);
    budgets.save({ ...input, month: '2026-03', limits: { Groceries: '120' } });
    assert.deepEqual(store.cache.get('budgets').rollovers.Groceries, setting);
    assert.deepEqual(store.cache.get('budgets').flexibleRollover, setting);
    for (const invalid of [
      { rollovers: [] },
      { rollovers: { Groceries: { rollover: 'yes' } } },
      { rollovers: { Salary: { rollover: true } } },
      { month: '2026-13' },
      { month: '2026-04' },
      { rollovers: { Groceries: { rollover: true, rolloverFrom: '2025-01' } } },
      { flexibleRollover: { rollover: 1 } },
    ]) {
      assert.throws(() => budgets.save({ ...input, ...invalid }), { status: 400 });
    }
    const saved = store.cache.get('budgets');
    assert.deepEqual(fullExport(store).budgets, saved);
    const service = createBackups(store);
    const password = 'synthetic-rollover-backup-password';
    const backup = await service.export({ password, preferences: {} });
    budgets.save({ currency: 'EUR', limits: {} });
    const review = await service.inspect({ backup, password });
    await service.restore({ backup, password, ...review });
    assert.deepEqual(store.cache.get('budgets'), saved);
    budgets.save({ ...input, rollovers: { Groceries: { rollover: false } }, flexibleRollover: { rollover: false } });
    budgets.save({ ...input, month: '2026-03' });
    assert.equal(store.cache.get('budgets').rollovers.Groceries.rolloverFrom, '2026-03');
    assert.equal(store.cache.get('budgets').flexibleRollover.rolloverFrom, '2026-03');
  });
});
