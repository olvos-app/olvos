// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Transfers planned between accounts: saving them, and what each does to the cash forecast.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cashForecast } from '../../../server/cashflow/forecast.mjs';
import {
  createPlannedTransfers,
  PLANNED_TRANSFERS_KEY,
  upcomingTransfers,
  validatePlannedTransfers,
} from '../../../server/cashflow/plannedtransfers.mjs';

const today = '2026-10-10';
const account = (id, name, amount, extra = {}) => ({
  id,
  name,
  kind: 'Cash',
  currency: 'EUR',
  amount,
  asOf: '2026-10-09',
  fx: '1',
  fxDate: '2026-10-09',
  ...extra,
});
const accounts = [
  account('bills', 'Bills', '200.00'),
  account('savings', 'Savings', '5000.00'),
  account('broker', 'Broker', '9000.00', { kind: 'Investments' }),
  account('usd', 'Dollars', '1000.00', { currency: 'USD', fx: '1.25' }),
  account('closed', 'Closed', '0.00', { status: 'archived', archivedOn: '2026-01-01' }),
];
const lockedDeposit = account('deposit', 'Deposit', '2000.00', { lockedUntil: 2026, availableOn: '2026-10-20' });
function world() {
  const kept = new Map();
  const store = {
    cache: { get: id => kept.get(id), put: (id, value) => kept.set(id, structuredClone(value)) },
    accounts: () => ({ accounts: [...accounts, lockedDeposit] }),
  };
  return { kept, transfers: createPlannedTransfers(store) };
}

test('planned transfers: saved between two accounts, in the leaving account’s currency; bad ones refused', () => {
  const { kept, transfers } = world();
  const plan = extra =>
    transfers.save({ from: 'savings', to: 'bills', date: '2026-10-14', amount: '300.00', today, ...extra });
  const { saved } = plan({ amount: '1 300,50', note: '  For the   rent ' });
  assert.deepEqual(kept.get(PLANNED_TRANSFERS_KEY), [
    {
      id: saved,
      from: 'savings',
      to: 'bills',
      date: '2026-10-14',
      amount: '1300.50',
      currency: 'EUR',
      note: 'For the rent',
    },
  ]);
  assert.equal(plan({ from: 'usd' }).saved.length, 36);
  assert.equal(transfers.saved()[1].currency, 'USD');
  assert.throws(() => plan({ to: 'savings' }), /two different accounts/);
  assert.throws(() => plan({ to: 'missing' }), /two accounts/);
  assert.throws(() => plan({ from: 'closed' }), /two accounts/);
  assert.throws(() => plan({ amount: '0' }), /above zero/);
  assert.throws(() => plan({ amount: '-5.00' }), /above zero/);
  assert.throws(() => plan({ amount: 300 }), /above zero/);
  assert.throws(() => plan({ amount: '1.234' }), /above zero/);
  assert.throws(() => plan({ date: '2026-10-09' }), /today or a later day/);
  assert.throws(() => plan({ date: '2026-02-30' }), /day of the transfer/);
  // Out of an account still locked on the day: refused; from the day it opens, fine.
  assert.throws(() => plan({ from: 'deposit', date: '2026-10-19' }), /still locked on that day/);
  assert.equal(plan({ from: 'deposit', date: '2026-10-20' }).saved.length, 36);
  assert.throws(() => plan({ note: 'x'.repeat(121) }), /up to 120/);
  // Today is fine; a passed one goes on the next save; removing takes one out.
  kept.set(PLANNED_TRANSFERS_KEY, [
    ...kept.get(PLANNED_TRANSFERS_KEY),
    { id: 'old', from: 'savings', to: 'bills', date: '2026-10-01', amount: '5.00', currency: 'EUR', note: '' },
  ]);
  // One out of an account locked since it was planned waits for the account, so it stays.
  kept.set(PLANNED_TRANSFERS_KEY, [
    ...kept.get(PLANNED_TRANSFERS_KEY),
    { id: 'waiting', from: 'deposit', to: 'bills', date: '2026-10-01', amount: '5.00', currency: 'EUR', note: '' },
  ]);
  const last = plan({ date: today }).saved;
  assert.equal(
    transfers.saved().some(t => t.id === 'old'),
    false,
  );
  assert.equal(
    transfers.saved().some(t => t.id === 'waiting'),
    true,
  );
  assert.equal(transfers.saved().length, 5);
  // Reading the forecast drops the passed ones too, and keeps the waiting one until its account has opened.
  kept.set(PLANNED_TRANSFERS_KEY, [
    ...kept.get(PLANNED_TRANSFERS_KEY),
    { id: 'gone', from: 'savings', to: 'bills', date: '2026-10-01', amount: '5.00', currency: 'EUR', note: '' },
  ]);
  assert.equal(transfers.prune({ today }).length, 5);
  assert.equal(transfers.saved().length, 5);
  const before = kept.get(PLANNED_TRANSFERS_KEY);
  assert.equal(
    transfers.prune({ today: '2026-10-20' }).some(t => t.id === 'waiting'),
    true,
  );
  assert.equal(
    transfers.prune({ today: '2026-10-21' }).some(t => t.id === 'waiting'),
    false,
  );
  kept.set(PLANNED_TRANSFERS_KEY, before);
  transfers.remove({ id: last });
  assert.deepEqual(
    transfers
      .saved()
      .map(t => t.id)
      .includes(last),
    false,
  );
  // A stored list that isn't well-formed is refused when a backup is restored.
  const good = transfers.saved();
  assert.ok(validatePlannedTransfers(good));
  for (const broken of [
    [{ ...good[0], to: good[0].from }],
    [{ ...good[0], amount: '0.00' }],
    [{ ...good[0], currency: 'XXX' }],
    [{ ...good[0], date: '14 Oct' }],
    [good[0], good[0]],
    [{ ...good[0], note: undefined }],
    {},
  ]) {
    assert.throws(() => validatePlannedTransfers(broken), /Invalid planned transfers/);
  }
});

test('upcoming transfers: from today on, soonest first, valued in the reporting currency or left unvalued', () => {
  const list = [
    { id: 'b', from: 'savings', to: 'bills', date: '2026-10-20', amount: '300.00', currency: 'EUR', note: '' },
    { id: 'a', from: 'usd', to: 'bills', date: '2026-10-12', amount: '125.00', currency: 'USD', note: 'Dollars home' },
    { id: 'past', from: 'savings', to: 'bills', date: '2026-10-09', amount: '10.00', currency: 'EUR', note: '' },
    { id: 'gone', from: 'missing', to: 'bills', date: '2026-10-25', amount: '50.00', currency: 'USD', note: '' },
  ];
  const r = upcomingTransfers(list, accounts, { currency: 'EUR', today });
  assert.deepEqual(
    r.map(t => [t.id, t.value, t.from?.name ?? null, t.to.name]),
    [
      ['a', 156.25, 'Dollars', 'Bills'],
      ['b', 300, 'Savings', 'Bills'],
      // The account it left is gone and the other side holds another currency: no value, and it says so.
      ['gone', null, null, 'Bills'],
    ],
  );
});

const recurring = {
  monthly: 400,
  items: [
    {
      id: 'rent',
      name: 'Rent',
      cadence: 'monthly',
      next: '2026-10-15',
      value: 400,
      amount: '400.00',
      currency: 'EUR',
      active: true,
      accountId: 'bills',
    },
  ],
};
const args = { meta: { accounts }, transactions: [], recurring, currency: 'EUR', today };
const line = (forecast, id) => forecast.accounts.find(a => a.id === id);
const day = (forecast, date) => forecast.points.find(p => p.date === date).balance;
const transfer = (from, to, date, amount, id = 't') => ({ id, from, to, date, amount, currency: 'EUR', note: '' });
/** The forecast with no transfer planned, for comparison. */
const without = cashForecast(args);
// The same accounts with a deposit that opens within the weeks shown.
const opened = { ...args, meta: { accounts: [...accounts, lockedDeposit] } };
const plain = cashForecast(opened);
/** Accounts with nothing known about what comes or goes. */
const bare = { ...args, recurring: { monthly: 0, items: [] } };

test('cash forecast: a planned transfer moves between account lines; the total moves only when cash leaves or arrives', () => {
  assert.deepEqual(line(without, 'bills').short, { date: '2026-10-15', balance: -200 });
  assert.deepEqual(without.transfers, []);
  // Savings covers the rent the day before: the bills account no longer falls short, the total is untouched.
  const covered = cashForecast({
    ...args,
    planned: [transfer('savings', 'bills', '2026-10-14', '300.00')],
  });
  assert.equal(line(covered, 'bills').short, null);
  assert.deepEqual([line(covered, 'bills').movedIn, line(covered, 'bills').end], [300, 100]);
  assert.deepEqual([line(covered, 'savings').movedOut, line(covered, 'savings').end], [300, 4700]);
  assert.deepEqual(covered.points, without.points);
  assert.equal(covered.transfers[0].counted, true);
  // To investments: it leaves reachable cash on its day. From investments: it arrives.
  const invested = cashForecast({
    ...args,
    planned: [transfer('savings', 'broker', '2026-10-20', '1000.00')],
  });
  assert.equal(day(invested, '2026-10-19'), day(without, '2026-10-19'));
  assert.equal(day(invested, '2026-10-20'), day(without, '2026-10-20') - 1000);
  assert.equal(line(invested, 'savings').movedOut, 1000);
  const sold = cashForecast({
    ...args,
    planned: [transfer('broker', 'bills', '2026-10-12', '500.00')],
  });
  assert.equal(day(sold, '2026-10-12'), day(without, '2026-10-12') + 500);
  assert.equal(line(sold, 'bills').short, null);
  // Beyond these weeks it is listed, not counted.
  const later = cashForecast({
    ...args,
    planned: [transfer('savings', 'broker', '2027-01-05', '1000.00')],
  });
  assert.equal(later.transfers[0].counted, false);
  assert.deepEqual(later.points, without.points);
});

test('cash forecast: a transfer in or out of locked cash is in the total from the day it opens', () => {
  // Locked cash that comes free in these weeks counts from its day, and so does a transfer on its side: out of it
  // after it opens moves nothing in the total; into it before it opens leaves, then comes back with it.
  const after = cashForecast({
    ...opened,
    planned: [transfer('deposit', 'bills', '2026-10-21', '500.00')],
  });
  assert.deepEqual(after.points, plain.points);
  assert.deepEqual([line(after, 'deposit').end, line(after, 'bills').movedIn], [1500, 500]);
  const before = cashForecast({
    ...opened,
    planned: [transfer('savings', 'deposit', '2026-10-12', '500.00')],
  });
  assert.equal(day(before, '2026-10-12'), day(plain, '2026-10-12') - 500);
  assert.equal(day(before, '2026-10-19'), day(plain, '2026-10-19') - 500);
  assert.equal(day(before, '2026-10-20'), day(plain, '2026-10-20'));
  assert.equal(before.end.balance, plain.end.balance);
  // Its own line stays at nothing until it opens, then holds its balance and what was moved in.
  assert.equal(line(before, 'deposit').balances[9], 0);
  assert.equal(line(before, 'deposit').end, 2500);
  // Every account line together ends where the total would without everyday spending: nothing counted twice.
  const lines = r => r.accounts.reduce((total, a) => total + a.end, 0);
  assert.equal(lines(before), lines(plain));
  assert.equal(lines(after), lines(plain));

  // An empty locked account a transfer pays into: the money leaves, then comes back when the account opens.
  const empty = account('pot', 'Pot', '0.00', { lockedUntil: 2026, availableOn: '2026-10-20' });
  const potted = cashForecast({
    ...args,
    meta: { accounts: [...accounts, empty] },
    planned: [transfer('savings', 'pot', '2026-10-14', '100.00')],
  });
  assert.equal(day(potted, '2026-10-14'), day(without, '2026-10-14') - 100);
  assert.equal(day(potted, '2026-10-20'), day(without, '2026-10-20'));
  assert.equal(line(potted, 'pot').end, 100);
  assert.deepEqual(potted.freed, []);
});

test('cash forecast: a transfer planned out of an account before it opens waits for that day', () => {
  // Locked after a transfer out was planned: it waits for the opening day and is kept until that day has passed.
  const overdue = [transfer('deposit', 'bills', '2026-10-08', '500.00')];
  const waiting = cashForecast({ ...opened, planned: overdue });
  assert.deepEqual([waiting.transfers[0].counted, waiting.transfers[0].waits], [true, '2026-10-20']);
  assert.deepEqual(waiting.points, plain.points);
  assert.deepEqual(
    [line(waiting, 'bills').balances[9], line(waiting, 'bills').movedIn],
    [line(plain, 'bills').balances[9], 500],
  );
  assert.equal(cashForecast({ ...opened, today: '2026-10-20', planned: overdue }).transfers.length, 1);
  assert.equal(cashForecast({ ...opened, today: '2026-10-21', planned: overdue }).transfers.length, 0);
  // Listed by the day they happen, the waiting one after an earlier plain one.
  const mixed = cashForecast({
    ...opened,
    planned: [...overdue, transfer('savings', 'bills', '2026-10-12', '1.00', 'u')],
  });
  assert.deepEqual(
    mixed.transfers.map(t => t.id),
    ['u', 't'],
  );
  // A source that no longer counts waits for nothing: its passed transfer is gone, and moves no money.
  const hiddenSource = cashForecast({
    ...args,
    meta: { accounts: [...accounts, { ...lockedDeposit, status: 'hidden' }] },
    planned: overdue,
  });
  assert.equal(hiddenSource.transfers.length, 0);
  assert.deepEqual(hiddenSource.points, without.points);
  // Out of locked investments with a known day: the cash arrives on that day.
  const bond = account('bond', 'Bond', '3000.00', {
    kind: 'Investments',
    lockedUntil: 2026,
    availableOn: '2026-10-20',
  });
  const matured = cashForecast({
    ...args,
    meta: { accounts: [...accounts, bond] },
    planned: [{ ...overdue[0], from: 'bond' }],
  });
  assert.deepEqual([matured.transfers[0].counted, matured.transfers[0].locked], [true, undefined]);
  assert.equal(day(matured, '2026-10-19'), day(without, '2026-10-19'));
  assert.equal(day(matured, '2026-10-20'), day(without, '2026-10-20') + 500);

  // Out of a deposit before it opens: the money can't leave yet, so the transfer waits for that day on both sides.
  const early = cashForecast({
    ...opened,
    planned: [transfer('deposit', 'bills', '2026-10-12', '500.00')],
  });
  assert.deepEqual(early.points, plain.points);
  assert.deepEqual(line(early, 'bills').short, { date: '2026-10-15', balance: -200 });
  assert.equal(line(early, 'bills').end, 300);
});

test('cash forecast: a transfer alone makes a forecast, and one that uses cash up exactly leaves zero', () => {
  // Nothing known about what comes or goes: no forecast, unless a transfer is planned, which then shows and can be
  // undone.
  assert.equal(cashForecast(bare), null);
  const alone = cashForecast({
    ...bare,
    planned: [transfer('savings', 'broker', '2026-10-20', '1000.00')],
  });
  assert.equal(alone.transfers.length, 1);
  assert.equal(alone.end.balance, alone.start - 1000);

  // Transfers that use cash up exactly leave zero, not a hair below it: no warning about nothing.
  const used = cashForecast({
    ...bare,
    meta: { accounts: [account('bills', 'Bills', '0.30'), accounts[2]] },
    planned: [
      transfer('bills', 'broker', '2026-10-12', '0.10', 'a'),
      transfer('bills', 'broker', '2026-10-12', '0.20', 'b'),
    ],
  });
  assert.deepEqual([used.firstNegative, used.end.balance, used.lowest.balance], [null, 0, 0]);
});

test('cash forecast: an account hidden after the plan was made is no longer named', () => {
  // An account hidden after the plan was made is no longer named, like one that is gone.
  const hidden = cashForecast({
    ...args,
    meta: { accounts: accounts.map(a => (a.id === 'broker' ? { ...a, status: 'hidden' } : a)) },
    planned: [transfer('savings', 'broker', '2026-10-20', '1000.00')],
  });
  assert.deepEqual(
    [hidden.transfers[0].to, hidden.transfers[0].from.name, hidden.transfers[0].value],
    [null, 'Savings', 1000],
  );
});

test('cash forecast: a transfer out of an account locked beyond these weeks moves nothing and says so', () => {
  // Out of an account locked beyond these weeks (by date, by year, or locked investments): counts for nothing, says so.
  for (const lock of [
    { lockedUntil: 2027, availableOn: '2027-01-01' },
    { lockedUntil: 2027 },
    { kind: 'Investments', lockedUntil: 2030 },
  ]) {
    const far = cashForecast({
      ...args,
      meta: { accounts: [...accounts, account('far', 'Far', '3000.00', lock)] },
      planned: [transfer('far', 'bills', '2026-10-12', '500.00')],
    });
    assert.deepEqual([far.transfers[0].counted, far.transfers[0].locked], [false, true]);
    assert.deepEqual(far.points, without.points);
    assert.equal(line(far, 'bills').movedIn, 0);
  }

  // The only cash account locked after the plan was made: the plan is still listed, as one that can't happen yet.
  const shut = cashForecast({
    ...bare,
    meta: { accounts: [account('bills', 'Bills', '200.00', { lockedUntil: 2030 }), accounts[2]] },
    planned: [transfer('bills', 'broker', '2026-10-12', '50.00')],
  });
  assert.deepEqual([shut.transfers[0].locked, shut.start, shut.end.balance, shut.accounts], [true, 0, 0, []]);
});

test('cash forecast: a transfer of an account owned in part counts at your share, to the cent', () => {
  // An account owned in part: only that part of the amount is yours, on each side by its own share.
  const joint = account('joint', 'Joint', '1000.00', { share: 50 });
  const shared = { ...bare, meta: { accounts: [account('mine', 'Mine', '1000.00'), joint] } };
  const into = cashForecast({
    ...shared,
    planned: [transfer('mine', 'joint', '2026-10-12', '500.00')],
  });
  assert.deepEqual([into.start, into.end.balance], [1500, 1250]);
  assert.deepEqual([line(into, 'mine').end, line(into, 'joint').end, line(into, 'joint').movedIn], [500, 750, 250]);

  // A part that doesn't divide evenly is rounded once: the total and the account's line agree to the cent.
  const odd = cashForecast({
    ...bare,
    meta: { accounts: [account('joint', 'Joint', '100.03', { share: 50 }), accounts[2]] },
    planned: [transfer('joint', 'broker', '2026-10-12', '100.03')],
  });
  assert.equal(odd.end.balance, line(odd, 'joint').end);

  // The part is worked out the way the balance is, so moving a part-owned account's whole balance empties it
  // exactly: with a share that doesn't divide evenly, and in another currency.
  for (const whole of [
    account('joint', 'Joint', '100000.00', { share: 33.3333 }),
    account('joint', 'Joint', '0.02', { share: 50, currency: 'USD', fx: '1.25' }),
  ]) {
    const emptied = cashForecast({
      ...bare,
      meta: { accounts: [whole, accounts[2]] },
      planned: [
        {
          id: 't',
          from: 'joint',
          to: 'broker',
          date: '2026-10-12',
          amount: whole.amount,
          currency: whole.currency,
          note: '',
        },
      ],
    });
    assert.deepEqual(
      [emptied.end.balance, line(emptied, 'joint').end, emptied.firstNegative, line(emptied, 'joint').short],
      [0, 0, null, null],
    );
  }
});
