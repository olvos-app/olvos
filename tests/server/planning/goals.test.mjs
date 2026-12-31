// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Savings goals: on track or behind, accounts shared between goals, and saving them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { averageKept, createGoals, goalAmounts, goalStatus } from '../../../server/planning/goals.mjs';
import { localDate, utcDay } from '../../../shared/core/period.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = (id, amount, extra = {}) => ({
  id,
  name: id,
  institution: 'Example',
  kind: 'Cash',
  currency: 'EUR',
  amount,
  asOf: '2026-10-01',
  fx: '1',
  fxDate: '2026-10-01',
  ...extra,
});
const goal = extra => ({
  id: 'g',
  name: 'Trip',
  target: '1200.00',
  currency: 'EUR',
  date: '2027-01-01',
  accountIds: [],
  saved: '0',
  startedOn: '2026-01-01',
  startAmount: 0,
  ...extra,
});
const NOW = '2026-07-02'; // exactly halfway through the year

test('status follows the steady path from start to date', () => {
  assert.equal(goalStatus(goal({ saved: '700' }), [], { now: NOW }).status, 'on-track');
  const behind = goalStatus(goal({ saved: '300' }), [], { now: NOW });
  assert.equal(behind.status, 'behind');
  assert.equal(behind.left, 900);
  assert.equal(behind.share, 0.25);
  assert.ok(Math.abs(behind.expectedShare - 0.5) < 0.01);
  assert.ok(Math.abs(behind.monthlyNeeded - 150) < 3, String(behind.monthlyNeeded));
  assert.equal(goalStatus(goal({ saved: '595' }), [], { now: NOW }).status, 'on-track', 'a small dip is not behind');
  assert.equal(goalStatus(goal({ saved: '1500' }), [], { now: NOW }).status, 'reached');
  assert.equal(goalStatus(goal({ saved: '1500' }), [], { now: NOW }).share, 1);
  assert.equal(goalStatus(goal({ saved: '100' }), [], { now: '2027-02-01' }).status, 'missed');
  const open = goalStatus(goal({ saved: '100', date: null }), [], { now: NOW });
  assert.deepEqual([open.status, open.monthlyNeeded, open.expectedShare], ['open', null, null]);
});

test('a goal needing more than you keep is behind, even on its first day', () => {
  const today = goalStatus(
    goal({ saved: '100', startAmount: 100, startedOn: NOW, target: '60000', date: '2026-08-01' }),
    [],
    {
      now: NOW,
      monthlyKept: 2000,
    },
  );
  assert.equal(today.status, 'behind');
  assert.equal(today.stretch, true);
  const fine = goalStatus(goal({ saved: '700' }), [], { now: NOW, monthlyKept: 2000 });
  assert.deepEqual([fine.status, fine.stretch], ['on-track', false]);
  const unknown = goalStatus(goal({ saved: '700' }), [], { now: NOW, monthlyKept: null });
  assert.equal(unknown.status, 'on-track', 'no history: judged by the path alone');
  const t = (date, kind, amount) => ({ accountId: 'a', date, kind, amount });
  const kept = averageKept(
    [
      t('2026-05-01', 'Income', '3000'),
      t('2026-05-02', 'Expense', '1000'),
      t('2026-06-01', 'Income', '1000'),
      t('2026-06-02', 'Transfer', '900'),
    ],
    [account('a', '0')],
    { currency: 'EUR', now: NOW },
  );
  assert.equal(kept, 1500);
});

test('linked accounts drive progress, in the goal’s currency', () => {
  const accounts = [account('a', '500.00'), account('b', '100.00', { currency: 'USD', fx: '0.8' })];
  const rates = { EUR: '1', USD: '1.25' };
  assert.equal(goalStatus(goal({ accountIds: ['a', 'b'] }), accounts, { rates, now: NOW }).amount, 580);
  const gone = goalStatus(goal({ accountIds: ['a', 'deleted'] }), accounts, { rates, now: NOW });
  assert.deepEqual([gone.amount, gone.complete], [500, false]);
});

test('goals save, edit without moving their start, reject bad input, and go', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [account('cash', '400.00'), account('loan', '900.00', { kind: 'Debt' })],
    });
    const goals = createGoals(store);
    const saved = goals.save({
      name: ' Trip ',
      target: '1000',
      currency: 'EUR',
      date: '2030-01-01',
      accountIds: ['cash'],
    });
    assert.equal(saved.name, 'Trip');
    assert.equal(saved.startAmount, 400);
    const edited = goals.save({ ...saved, target: '2000' });
    assert.equal(goals.save({ ...saved, planned: true }).planned, true);
    assert.equal(edited.startedOn, saved.startedOn);
    assert.equal(goals.list().goals.length, 1);
    assert.equal(goals.list().goals[0].amount, 400);
    assert.throws(() => goals.save({ name: '', target: '1', currency: 'EUR' }), /name/);
    assert.throws(() => goals.save({ name: 'X', target: '0', currency: 'EUR' }), /amount to reach/);
    assert.throws(() => goals.save({ name: 'X', target: 'lots', currency: 'EUR' }), /amount to reach/);
    assert.throws(() => goals.save({ name: 'X', target: '1', currency: 'EUR', date: 'soon' }), /date/);
    assert.throws(() => goals.save({ name: 'X', target: '1', currency: 'EUR', accountIds: ['loan'] }), /not debts/);
    assert.throws(() => goals.save({ id: 'nope', name: 'X', target: '1', currency: 'EUR' }), /not found/);
    goals.remove({ id: saved.id });
    assert.equal(goals.list().goals.length, 0);
  });
});

test('an account linked to two goals fills the earlier goal first and is never counted twice', () => {
  const savings = account('savings', '1500.00');
  const trip = goal({ id: 'trip', name: 'Trip', target: '1000.00', date: '2027-01-01', accountIds: ['savings'] });
  const car = goal({ id: 'car', name: 'Car', target: '5000.00', date: '2028-01-01', accountIds: ['savings'] });
  const amounts = goalAmounts([car, trip], [savings]);
  assert.equal(amounts.get('trip').amount, 1000);
  assert.equal(amounts.get('car').amount, 500, 'only what the trip left');
  assert.deepEqual(amounts.get('trip').sharedWith, ['Car']);
  assert.deepEqual(amounts.get('car').sharedWith, ['Trip']);
});

test('the last goal sharing an account takes all that is left, and a goal without a date comes last', () => {
  const savings = account('savings', '3000.00');
  const trip = goal({ id: 'trip', name: 'Trip', target: '1000.00', date: '2027-01-01', accountIds: ['savings'] });
  const someday = goal({ id: 'someday', name: 'Someday', target: '500.00', date: null, accountIds: ['savings'] });
  const amounts = goalAmounts([someday, trip], [savings]);
  assert.equal(amounts.get('trip').amount, 1000);
  assert.equal(amounts.get('someday').amount, 2000, 'the rest, even beyond its target: it is the last claim');
});

test('an unshared account still counts in full for its one goal, and shares follow ownership', () => {
  const joint = account('joint', '4000.00', { share: 50 });
  const alone = goal({ id: 'alone', target: '1000.00', accountIds: ['joint'] });
  const amounts = goalAmounts([alone], [joint]);
  assert.equal(amounts.get('alone').amount, 2000, 'your half, uncapped');
  assert.deepEqual(amounts.get('alone').sharedWith, []);
});

test('goals sharing two accounts take from each in turn; an account without a rate leaves the goal incomplete', () => {
  const a = account('a', '600.00');
  const b = account('b', '600.00');
  const usd = account('usd', '100.00', { currency: 'USD', fx: undefined });
  const first = goal({ id: 'first', name: 'First', target: '1000.00', date: '2027-01-01', accountIds: ['a', 'b'] });
  const second = goal({
    id: 'second',
    name: 'Second',
    target: '1000.00',
    date: '2027-06-01',
    accountIds: ['a', 'b', 'usd'],
  });
  const amounts = goalAmounts([first, second], [a, b, usd]);
  assert.equal(amounts.get('first').amount, 1000);
  assert.equal(amounts.get('second').amount, 200);
  assert.equal(amounts.get('second').complete, false);
});

test('the goals list reports shared amounts, and a new goal starts from what it would have', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account('savings', '1500.00')] });
    const goals = createGoals(store);
    goals.save({
      name: 'Trip',
      target: '1000.00',
      currency: 'EUR',
      date: '2027-01-01',
      accountIds: ['savings'],
      saved: '0',
    });
    const car = goals.save({
      name: 'Car',
      target: '5000.00',
      currency: 'EUR',
      date: '2028-01-01',
      accountIds: ['savings'],
      saved: '0',
    });
    assert.equal(car.startAmount, 500, 'its path starts from its share, not the whole account');
    const listed = Object.fromEntries(goals.list().goals.map(g => [g.name, g]));
    assert.equal(listed.Trip.amount, 1000);
    assert.equal(listed.Trip.status, 'reached');
    assert.equal(listed.Car.amount, 500);
    assert.deepEqual(listed.Car.sharedWith, ['Trip']);
  });
});

test('goals keep date order until moved, and moving one changes who fills a shared account first', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account('savings', '1500.00')] });
    const goals = createGoals(store);
    const base = { currency: 'EUR', accountIds: ['savings'], saved: '0' };
    goals.save({ ...base, name: 'Car', target: '1000.00', date: '2028-01-01' });
    goals.save({ ...base, name: 'Trip', target: '1000.00', date: '2027-01-01' });
    goals.save({ ...base, name: 'Someday', target: '1000.00', date: null });
    const names = () => goals.list().goals.map(g => g.name);
    assert.deepEqual(names(), ['Trip', 'Car', 'Someday'], 'a new goal takes its place by date');
    const by = () => Object.fromEntries(goals.list().goals.map(g => [g.name, g.amount]));
    assert.deepEqual(by(), { Trip: 1000, Car: 500, Someday: 0 });

    const car = goals.list().goals.find(g => g.name === 'Car');
    assert.deepEqual(goals.move({ id: car.id, direction: 'up' }), { moved: true });
    assert.deepEqual(names(), ['Car', 'Trip', 'Someday']);
    assert.deepEqual(by(), { Car: 1000, Trip: 500, Someday: 0 }, 'the car now fills first');
    assert.deepEqual(goals.move({ id: car.id, direction: 'up' }), { moved: false }, 'already first');

    goals.save({ ...base, name: 'Holiday', target: '100.00', date: '2027-06-01' });
    assert.deepEqual(names(), ['Car', 'Trip', 'Holiday', 'Someday'], 'still placed by date among the arranged ones');
    assert.throws(() => goals.move({ id: 'missing', direction: 'down' }), /Goal not found/);
  });
});

test('what is kept each month pays the higher goals first', async () => {
  await withStore(store => {
    // About €1,000 kept a month for six months (income 3,000, spending 2,000).
    const transactions = Array.from({ length: 6 }, (_, i) => {
      const month = String(i + 1).padStart(2, '0');
      return [
        {
          id: `in${i}`,
          date: `2026-${month}-01`,
          description: 'Salary',
          amount: '3000.00',
          kind: 'Income',
          category: 'Salary',
          accountId: 'cash',
        },
        {
          id: `out${i}`,
          date: `2026-${month}-02`,
          description: 'Rent',
          amount: '2000.00',
          kind: 'Expense',
          category: 'Housing',
          accountId: 'cash',
        },
      ];
    }).flat();
    store.save({ ...emptyWorkspace(), accounts: [account('cash', '0.00')], transactions });
    const goals = createGoals(store);
    const now = new Date();
    const inMonths = n => new Date(now.getFullYear(), now.getMonth() + n, now.getDate()).toISOString().slice(0, 10);
    goals.save({ name: 'First', target: '6000.00', currency: 'EUR', date: inMonths(10), accountIds: [], saved: '0' });
    goals.save({ name: 'Second', target: '6000.00', currency: 'EUR', date: inMonths(20), accountIds: [], saved: '0' });
    const [first, second] = goals.list().goals;
    assert.equal(first.name, 'First');
    assert.ok(first.monthlyNeeded > 500 && first.monthlyNeeded < 700, String(first.monthlyNeeded));
    assert.equal(first.stretch, false);
    assert.equal(first.neededAhead, 0);
    assert.ok(Math.abs(second.neededAhead - first.monthlyNeeded) < 0.001, 'the first goal’s monthly need comes first');
    assert.ok(second.monthlyKept < 500, 'what is left after the first goal');
    assert.equal(second.stretch, false, 'about €300 a month fits in what is left');
    // The first goal in part unknown could need all or nothing: the second is neither short nor fine for it.
    store.save({
      ...emptyWorkspace(),
      accounts: [account('cash', '0.00'), account('unread', '0.00', { balanceUnknown: true })],
      transactions,
    });
    goals.save({ ...first, accountIds: ['unread'] });
    const [unknown, below] = goals.list({ rates: { EUR: '1' } }).goals;
    assert.deepEqual([unknown.status, unknown.monthlyNeeded], ['unknown', null]);
    assert.deepEqual([below.neededAhead, below.monthlyKept, below.stretch], [null, null, false]);
    assert.deepEqual([below.status, below.aheadUnknown], ['on-track', false], 'it fits even if the first needs it all');
    goals.save({ ...second, target: String(Number(second.target) * 2) });
    const larger = goals.list({ rates: { EUR: '1' } }).goals[1];
    assert.deepEqual([larger.status, larger.aheadUnknown, larger.stretch], ['unknown', true, false]);
    assert.equal('monthlyMost' in unknown, false);
  });
});

test('goals in different currencies share one saving, and a missing rate leaves it unknown', async () => {
  await withStore(store => {
    const now = new Date();
    const day = n => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
    const paid = (accountId, amount) => ({
      id: `in-${accountId}`,
      date: day(0),
      description: 'Pay',
      amount,
      kind: 'Income',
      category: 'Salary',
      accountId,
    });
    const goals = createGoals(store);
    const accounts = [account('cash', '0.00'), account('other', '0.00', { currency: 'USD', fx: '0.5' })];
    store.save({ ...emptyWorkspace(), accounts, transactions: [paid('cash', '100.00')] });
    const base = { date: day(30), accountIds: [], saved: '0' };
    goals.save({ ...base, name: 'First', target: '80.00', currency: 'EUR' });
    goals.save({ ...base, name: 'Second', target: '160.00', currency: 'USD' });
    const [first, second] = goals.list({ rates: { EUR: '1', USD: '2' } }).goals;
    assert.deepEqual([first.status, first.monthlyKept], ['on-track', 100]);
    assert.ok(Math.abs(second.neededAhead - 160) < 0.02, String(second.neededAhead));
    assert.ok(Math.abs(second.monthlyKept - 40) < 0.02, String(second.monthlyKept));
    assert.deepEqual([second.stretch, second.status], [true, 'behind']);
    // Without a rate the first goal's claim isn't nothing: what is left for the second isn't known.
    const [, unknown] = goals.list({ rates: null }).goals;
    assert.deepEqual([unknown.neededAhead, unknown.monthlyKept, unknown.stretch], [null, null, false]);
    // Nor is what is kept, when a payment in it has no rate.
    store.save({ ...emptyWorkspace(), accounts, transactions: [paid('cash', '100.00'), paid('other', '50.00')] });
    const byName = Object.fromEntries(goals.list({ rates: null }).goals.map(g => [g.name, g]));
    // In euros the account's own saved rate still answers.
    assert.deepEqual([byName.First.monthlyKept, byName.Second.monthlyKept], [125, null]);
  });
});

test('a payment with no rate leaves its month unknown, whichever payment comes first', () => {
  const accounts = [account('eur', '0.00'), account('usd', '0.00', { currency: 'USD', fx: undefined })];
  const rows = [
    { id: '1', accountId: 'usd', date: '2026-01-10', kind: 'Income', category: 'Salary', amount: '50.00' },
    { id: '2', accountId: 'eur', date: '2026-01-20', kind: 'Income', category: 'Salary', amount: '100.00' },
  ];
  for (const list of [rows, rows.toReversed()]) {
    assert.equal(averageKept(list, accounts, { currency: 'EUR', rates: null, now: '2026-02-01' }), null);
  }
});

test('a removed goal can be put back in its place, once, with its original start', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account('savings', '100.00')] });
    const goals = createGoals(store);
    const base = { currency: 'EUR', accountIds: [], saved: '0' };
    goals.save({ ...base, name: 'A', target: '100.00', date: '2027-01-01' });
    const middle = goals.save({ ...base, name: 'B', target: '100.00', date: '2028-01-01' });
    goals.save({ ...base, name: 'C', target: '100.00', date: '2029-01-01' });
    goals.remove({ id: middle.id });
    assert.deepEqual(
      goals.list().goals.map(g => g.name),
      ['A', 'C'],
    );
    assert.throws(() => goals.restore({ id: 'other' }), /no longer be undone/);
    assert.deepEqual(goals.restore({ id: middle.id }), { restored: true });
    const back = goals.list().goals;
    assert.deepEqual(
      back.map(g => g.name),
      ['A', 'B', 'C'],
      'in its old place',
    );
    assert.equal(back[1].startedOn, middle.startedOn, 'its path keeps its start');
    assert.throws(() => goals.restore({ id: middle.id }), /no longer be undone/, 'only once');
  });
});

test('a new goal follows the one account it most likely saves in, and none when it is unclear', async () => {
  await withStore(store => {
    const day = utcDay(new Date(Date.now() - 10 * 86_400_000));
    const spend = (id, accountId, category) => ({
      id,
      accountId,
      date: day,
      description: 'SYNTHETIC',
      amount: '20.00',
      kind: 'Expense',
      category,
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [
        account('daily', '900.00'),
        account('saver', '5000.00'),
        account('dollars', '700.00', { currency: 'USD' }),
        account('empty', '0.00'),
        account('kept', '300.00', { status: 'hidden' }),
        account('fund', '800.00', { kind: 'Investments' }),
        // A sliver of someone else's account: nothing of it is the viewer's.
        account('sliver', '0.01', { share: 0.01 }),
      ],
      // Spending from the daily account; only a transfer out of the saver.
      transactions: [
        spend('s1', 'daily', 'Groceries'),
        spend('s2', 'saver', 'Internal transfer'),
        // Dated ahead (a scheduled payment): not spending yet.
        { ...spend('s3', 'saver', 'Groceries'), date: utcDay(new Date(Date.now() + 20 * 86_400_000)) },
      ],
    });
    const goals = createGoals(store);
    assert.deepEqual(goals.likelyAccounts({ currency: 'EUR' }).accountIds, ['saver']);
    assert.deepEqual(goals.likelyAccounts({ currency: 'USD' }).accountIds, ['dollars']);
    assert.deepEqual(goals.likelyAccounts({ currency: 'GBP' }).accountIds, []);
    // In another goal already: not taken again.
    goals.save({ name: 'Trip', target: '1000', currency: 'EUR', accountIds: ['saver'] });
    assert.deepEqual(goals.likelyAccounts({ currency: 'EUR' }).accountIds, []);
    // Two that fit: unclear, so none.
    const workspace = store.accounts();
    store.saveAccounts({ ...workspace, accounts: [...workspace.accounts, account('saver2', '100.00')] });
    goals.remove({ id: goals.list().goals[0].id });
    assert.deepEqual(goals.likelyAccounts({ currency: 'EUR' }).accountIds, []);
  });
});

test('a goal made for the person is removed by undo only while it is as it was made', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [account('cash', '400.00')] });
    const goals = createGoals(store);
    const made = { name: 'Trip', target: '900', currency: 'EUR', date: null, accountIds: [], saved: '0' };
    const first = goals.save(made);
    assert.deepEqual(goals.unmake({ id: first.id, as: made }), { removed: true });
    assert.equal(goals.list().goals.length, 0);
    assert.deepEqual(goals.unmake({ id: first.id, as: made }), { removed: false });
    const second = goals.save(made);
    goals.save({ ...second, target: '1500', accountIds: ['cash'] });
    assert.throws(() => goals.unmake({ id: second.id, as: made }), /changed since/);
    assert.equal(goals.list().goals.length, 1);
  });
});

test('what’s kept leaves out the month under way, unless it is all there is', () => {
  const t = (date, kind, amount) => ({ accountId: 'a', date, kind, amount });
  const rows = [
    t('2026-05-01', 'Income', '3000'),
    t('2026-05-02', 'Expense', '1000'),
    t('2026-06-02', 'Expense', '900'),
  ];
  const options = { currency: 'EUR', now: '2026-06-03' };
  assert.equal(averageKept(rows, [account('a', '0')], options), 2000, 'June has only begun');
  assert.equal(averageKept(rows.slice(2), [account('a', '0')], options), 0, 'only June: it counts');
  // April's records begin on the 25th: a salary with nothing spent is not a month's saving.
  const late = t('2026-04-25', 'Income', '3000');
  assert.equal(averageKept([late, ...rows], [account('a', '0')], options), 2000);
  assert.equal(averageKept([late], [account('a', '0')], options), 3000, 'only part of a month: it counts');
});

test('a goal with an account that has no figure is not known: never on track, behind or in need of an amount', () => {
  const goal = {
    id: 'trip',
    name: 'Synthetic trip',
    target: '1200.00',
    currency: 'USD',
    date: '2027-06-01',
    startedOn: '2026-10-01',
    startAmount: 0,
    accountIds: ['krona'],
  };
  const krona = { id: 'krona', kind: 'Cash', currency: 'ISK', amount: '400000', fx: '0.0066' };
  const dollars = amount => ({ id: 'dollars', kind: 'Cash', currency: 'USD', amount });
  const at = { rates: { EUR: '1', USD: '1.2' }, now: '2026-10-20', monthlyKept: 10 };
  const nothing = goalStatus(goal, [krona], at);
  assert.deepEqual(
    [nothing.amount, nothing.complete, nothing.status, nothing.monthlyNeeded, nothing.stretch],
    [0, false, 'unknown', null, false],
  );
  const both = { ...goal, accountIds: ['krona', 'dollars'] };
  assert.equal(goalStatus(both, [krona, dollars('300.00')], at).status, 'unknown');
  // What is known already covers the target: reached, whatever the rest holds.
  assert.equal(goalStatus(both, [krona, dollars('1500.00')], at).status, 'reached');
  // The same goal with every account known is judged.
  assert.equal(goalStatus({ ...goal, accountIds: ['dollars'] }, [dollars('300.00')], at).complete, true);
  assert.notEqual(goalStatus({ ...goal, accountIds: ['dollars'] }, [dollars('300.00')], at).status, 'unknown');
});

test('a goal created while its account can’t be read has no start, so a later balance isn’t judged from zero', async () => {
  await withStore(store => {
    const unread = account('cash', '0.00', { balanceUnknown: true });
    store.save({ ...emptyWorkspace(), accounts: [unread] });
    const goals = createGoals(store);
    const saved = goals.save({
      name: 'Trip',
      target: '10000',
      currency: 'EUR',
      date: '2030-01-01',
      accountIds: ['cash'],
    });
    assert.equal(saved.startAmount, null);
    const now = { ...saved, startedOn: '2026-01-01', date: '2026-12-31' };
    const at = { now: '2026-07-02', monthlyKept: null };
    const later = goalStatus(now, [account('cash', '9000.00')], at);
    assert.deepEqual([later.status, later.expectedShare, later.amount], ['unknown', null, 9000]);
    assert.equal(goalStatus(now, [account('cash', '9000.00')], { ...at, monthlyKept: 500 }).status, 'on-track');
    assert.equal(goalStatus(now, [account('cash', '9000.00')], { ...at, monthlyKept: 10 }).status, 'behind');
  });
});
