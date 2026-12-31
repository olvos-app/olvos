// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Repeating payments a person corrects, confirms or adds by hand, and what falls due next.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyEdits,
  billCandidates,
  billsToReady,
  createRecurring,
  inOtherCurrencies,
  matchBills,
  namesBill,
  upcomingBills,
} from '../../../server/cashflow/recurring.mjs';
import { recurringPayments } from '../../../server/cashflow/spending.mjs';
import { ownedTransactions } from '../../../shared/core/domain.mjs';
import { withStore } from '../../lib/store.mjs';

const account = { id: 'a', currency: 'EUR', fx: '1' };
const today = '2026-10-10';
let n = 0;
const pay = (date, description, amount) => ({
  id: `t${n++}`,
  accountId: 'a',
  date,
  description,
  amount,
  kind: 'Expense',
  category: 'Subscriptions',
});
const history = ['2026-06-03', '2026-07-03', '2026-08-03', '2026-09-03', '2026-10-03'];
const rows = history.map((d, i) => pay(d, 'NORVIK STREAM', i > 2 ? '12.00' : '10.00'));
const detected = () => recurringPayments(rows, [account], { currency: 'EUR', today });
const applied = saved => applyEdits(detected(), saved, { currency: 'EUR', today });

test('a correction survives a price change', () => {
  const before = detected().items[0].id;
  const after = recurringPayments([...rows, pay('2026-11-03', 'NORVIK STREAM', '12.00')], [account], {
    currency: 'EUR',
    today,
  }).items[0].id;
  assert.equal(before, after);
});

test('rename, billing day, confirm and reject', () => {
  const { id } = detected().items[0];
  const item = applied({ edits: { [id]: { name: 'Streaming', day: 31, status: 'confirmed' } } }).items[0];
  assert.equal(item.name, 'Streaming');
  assert.equal(item.next, '2026-11-30', 'clipped to the month');
  assert.equal(item.confirmed, true);

  const rejected = applied({ edits: { [id]: { status: 'wrong' } } });
  assert.equal(rejected.items.length, 0);
  assert.equal(rejected.monthly, 0);
  assert.deepEqual(rejected.upcoming.items, []);
  assert.equal(rejected.hidden[0].id, id, 'can be restored');
});

test('a confirmed bill may run late before it counts as stopped', () => {
  const late = '2026-12-01';
  const found = recurringPayments(rows, [account], { currency: 'EUR', today: late });
  const { id } = found.items[0];
  assert.equal(found.items[0].active, false);
  assert.equal(
    applyEdits(found, { edits: { [id]: { status: 'confirmed' } } }, { currency: 'EUR', today: late }).items[0].active,
    true,
  );
  // Not once the account is closed: confirmed or not, nothing more is paid from it.
  const closed = recurringPayments(rows, [{ ...account, status: 'archived', archivedOn: '2026-11-01' }], {
    currency: 'EUR',
    today: late,
  });
  const edited = applyEdits(closed, { edits: { [id]: { status: 'confirmed' } } }, { currency: 'EUR', today: late });
  assert.deepEqual([edited.items[0].active, edited.monthly, edited.upcoming.items.length], [false, 0, 0]);
});

test('manual payments roll forward, are counted, and stay out of an account view', () => {
  const manual = [
    {
      id: 'manual:1',
      name: 'Rent',
      amount: '800.00',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-01-15',
      category: null,
    },
  ];
  const result = applied({ manual });
  const rent = result.items.find(r => r.manual);
  assert.equal(rent.next, '2026-10-15');
  assert.equal(result.upcoming.items.find(b => b.name === 'Rent').date, '2026-10-15');
  assert.ok(result.monthly > 800);
  assert.equal(
    applyEdits(detected(), { manual }, { currency: 'EUR', today, manual: false }).items.some(r => r.manual),
    false,
  );
});

test('upcoming: a total of what falls within the window, weekly bills several times', () => {
  const items = [
    { id: 'w', name: 'Gym', cadence: 'weekly', next: '2026-10-12', value: 10, active: true },
    { id: 'y', name: 'Insurance', cadence: 'yearly', next: '2027-03-01', value: 300, active: true },
    { id: 's', name: 'Stopped', cadence: 'monthly', next: '2026-10-12', value: 5, active: false },
    { id: 'l', name: 'Late', cadence: 'monthly', next: '2026-10-08', value: 7, active: true },
  ];
  const result = upcomingBills(items, today);
  assert.equal(result.items.filter(b => b.name === 'Gym').length, 5);
  assert.equal(
    result.items.some(b => b.name === 'Insurance' || b.name === 'Stopped'),
    false,
  );
  assert.equal(result.items[0].late, true);
  assert.equal(result.total, 64, 'the late one falls due again inside the window');
});

test('bills to ready: the next one of each less-than-monthly bill, spread over the months before it', () => {
  const day = '2026-10-10';
  const items = [
    {
      id: 'y',
      name: 'Insurance',
      cadence: 'yearly',
      next: '2027-03-01',
      value: 300,
      amount: '300.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'q',
      name: 'Water',
      cadence: 'quarterly',
      next: '2026-11-20',
      value: 60,
      amount: '60.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'n',
      name: 'Licence',
      cadence: 'yearly',
      next: '2026-10-25',
      value: 90,
      amount: '90.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'l',
      name: 'Late tax',
      cadence: 'yearly',
      next: '2026-10-02',
      value: 40,
      amount: '40.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'f',
      name: 'Far',
      cadence: 'yearly',
      next: '2027-11-01',
      value: 500,
      amount: '500.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'm',
      name: 'Rent',
      cadence: 'monthly',
      next: '2026-11-01',
      value: 900,
      amount: '900.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 'w',
      name: 'Gym',
      cadence: 'weekly',
      next: '2026-10-12',
      value: 10,
      amount: '10.00',
      currency: 'EUR',
      active: true,
    },
    {
      id: 's',
      name: 'Stopped',
      cadence: 'yearly',
      next: '2027-01-01',
      value: 70,
      amount: '70.00',
      currency: 'EUR',
      active: false,
    },
  ];
  const result = billsToReady(items, day);
  assert.deepEqual(
    result.items.map(b => [b.name, b.months, b.perMonth, b.late]),
    [
      ['Late tax', 0, 40, true],
      ['Licence', 0, 90, false],
      ['Water', 1, 60, false],
      ['Insurance', 5, 60, false],
    ],
    'monthly, weekly, stopped and more than a year out are left out; this month and late need all of it',
  );
  assert.equal(result.total, 490);
  assert.equal(result.perMonth, 250);
  assert.deepEqual(billsToReady([], day), { total: 0, perMonth: 0, items: [] });
});

test('a hand-added bill takes the name it was renamed to', async () => {
  await withStore(store => {
    const recurring = createRecurring(store);
    const item = recurring.add({ name: 'Gym', amount: '30', currency: 'EUR', cadence: 'yearly', start: '2027-01-05' });
    recurring.edit({ id: item.id, name: 'Climbing gym', day: null });
    const current = recurring.current({ transactions: [], accounts: [], currency: 'EUR', rates: null, today });
    assert.deepEqual(
      current.items.map(i => i.name),
      ['Climbing gym'],
    );
    assert.equal(current.ready.items[0].name, 'Climbing gym');
  });
});

test('a contract end is kept, checked and cleared, and goes with a deleted bill', async () => {
  await withStore(store => {
    const recurring = createRecurring(store);
    const item = recurring.add({
      name: 'Broadband',
      amount: '35',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-11-01',
    });
    assert.throws(() => recurring.edit({ id: item.id, ends: '2026-13-40' }), /day it ends/);
    recurring.edit({ id: item.id, ends: '2027-02-01' });
    const read = () => recurring.current({ transactions: [], accounts: [], currency: 'EUR', rates: null, today });
    assert.equal(read().items[0].ends, '2027-02-01');
    recurring.edit({ id: item.id, name: 'Fibre' });
    assert.equal(read().items[0].ends, '2027-02-01', 'a rename keeps the end');
    recurring.edit({ id: item.id, ends: null });
    assert.equal(read().items[0].ends, undefined);
    recurring.edit({ id: item.id, ends: '2027-02-01' });
    recurring.remove({ id: item.id });
    assert.deepEqual(recurring.saved().edits, {});
  });
});

test('bills to ready rides along with the recurring answer', () => {
  const result = applyEdits({ items: [] }, { manual: [] }, { currency: 'EUR', today });
  assert.deepEqual(result.ready, { total: 0, perMonth: 0, items: [] });
});

test('saving validates input, and clearing an edit removes it', async () => {
  await withStore(store => {
    const recurring = createRecurring(store);
    assert.throws(() => recurring.edit({ id: 'x', day: 32 }), /between 1 and 31/);
    assert.throws(() => recurring.edit({ id: 'x', status: 'maybe' }), /real/);
    assert.throws(
      () => recurring.add({ name: 'Rent', amount: '0', currency: 'EUR', cadence: 'monthly', start: '2026-10-01' }),
      /above zero/,
    );
    assert.throws(
      () => recurring.add({ name: 'Rent', amount: '5', currency: 'EUR', cadence: 'daily', start: '2026-10-01' }),
      /how often/,
    );
    recurring.edit({ id: 'x', status: 'wrong' });
    recurring.edit({ id: 'x', status: null });
    assert.deepEqual(recurring.saved().edits, {});
    const { id } = recurring.add({
      name: 'Rent',
      amount: '800',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-10-01',
    });
    assert.equal(recurring.saved().manual.length, 1);
    recurring.remove({ id });
    assert.equal(recurring.saved().manual.length, 0);
  });
});

test('a closed or hidden account has no bills ahead, but its past payments are still found', () => {
  for (const status of [{ status: 'archived', archivedOn: '2026-10-05' }, { status: 'hidden' }]) {
    const found = recurringPayments(rows, [{ ...account, ...status }], { currency: 'EUR', today });
    if (status.status === 'hidden') {
      assert.equal(found.items.length, 0, 'hidden: nothing at all');
    } else {
      assert.equal(found.items.length, 1, 'its history stays');
      assert.equal(found.items[0].active, false, 'closed: not running any more');
    }
  }
  assert.equal(detected().items[0].active, true);
});

const bill = (over = {}) => ({
  id: 'manual:rent',
  name: 'Harbour Rent',
  amount: '800.00',
  currency: 'EUR',
  cadence: 'monthly',
  start: '2026-08-01',
  category: null,
  ...over,
});
const spent = (id, date, description, amount, accountId = 'a') => ({
  id,
  accountId,
  date,
  description,
  amount,
  kind: 'Expense',
  category: 'Housing',
});
const withBills = (manual, transactions, accounts = [account], on = today) =>
  applyEdits(
    recurringPayments(transactions, accounts, { currency: 'EUR', today: on }),
    { manual },
    {
      currency: 'EUR',
      today: on,
      transactions,
      accounts,
    },
  );

test('a hand-added bill is paid by the payment that names it, near its due date', () => {
  const rows = [
    spent('p1', '2026-08-02', 'HARBOUR LETTINGS RENT', '800.00'),
    spent('p2', '2026-09-30', 'RENT', '800.00'),
  ];
  const rent = withBills([bill()], rows).items.find(r => r.manual);
  // 2 Aug pays 1 Aug; 30 Sep pays 1 Oct early, so 1 Nov is next and October shows as paid.
  assert.deepEqual(rent.ids.sort(), ['p1', 'p2']);
  assert.equal(rent.count, 2);
  assert.equal(rent.next, '2026-11-01');
  assert.deepEqual([rent.paid.due, rent.paid.date, rent.paid.transactionId], ['2026-10-01', '2026-09-30', 'p2']);
  assert.equal(rent.paid.amount, '800.00');
});

test('matching: amount tolerance, date window and the start date are edges', () => {
  const at = (amount, date = '2026-10-01') => withBills([bill()], [spent('x', date, 'Harbour Rent', amount)]);
  assert.equal(at('1080.00').items[0].count, 1, '35% more still pays it');
  assert.equal(at('1080.01').items[0].count, 0, 'more than 35% does not');
  assert.equal(at('520.00').items[0].count, 1, '35% less still pays it');
  assert.equal(at('519.99').items[0].count, 0);
  assert.equal(at('800.00', '2026-10-06').items[0].count, 1, 'five days late, a month’s slack');
  assert.equal(at('800.00', '2026-10-07').items[0].count, 0, 'six days is too far');
  assert.equal(at('800.00', '2026-07-01').items[0].count, 0, 'before the bill starts');
  // Money in, pending rows and transfers never pay a bill.
  for (const kind of ['Income', 'Transfer']) {
    assert.equal(withBills([bill()], [{ ...spent('k', '2026-10-01', 'Rent', '800.00'), kind }]).items[0].count, 0);
  }
  assert.equal(
    withBills([bill()], [{ ...spent('q', '2026-10-01', 'Rent', '800.00'), pending: true }]).items[0].count,
    0,
  );
});

test('an unnamed payment of the exact amount is never taken on its own, only offered first as likely', () => {
  const unnamed = (...rows) => withBills([bill({ name: 'Flat' })], rows).items.find(r => r.manual);
  const alone = [spent('u1', '2026-10-01', 'STANDING ORDER 4471', '800.00')];
  assert.equal(unnamed(...alone).count, 0, 'a coincidence stays in everyday spending');
  const offered = rows => billCandidates(bill({ name: 'Flat' }), rows, [account], { today });
  const near = spent('u2', '2026-10-02', 'TRANSFER', '790.00');
  assert.deepEqual(
    offered([near, ...alone]).map(c => [c.id, c.likely]),
    [
      ['u1', true],
      ['u2', false],
    ],
  );
  const twice = offered([...alone, spent('u3', '2026-10-02', 'TRANSFER', '800.00')]);
  assert.deepEqual(
    twice.map(c => c.likely),
    [false, false],
    'two the same: neither is likely',
  );
});

test('one payment pays at most one due date of one bill', () => {
  const twins = [bill(), bill({ id: 'manual:twin' })];
  const rows = [spent('one', '2026-10-01', 'Harbour Rent', '800.00')];
  const items = withBills(twins, rows).items.filter(r => r.manual);
  assert.equal(
    items.reduce((s, r) => s + r.count, 0),
    1,
  );
  // A weekly bill: one payment between two due dates still pays only one of them.
  const weekly = withBills(
    [bill({ cadence: 'weekly', start: '2026-09-28', amount: '20.00', name: 'Velda Gym' })],
    [spent('g', '2026-10-01', 'VELDA GYM', '20.00')],
  ).items[0];
  assert.equal(weekly.count, 0, 'three days from both: outside the weekly slack');
  // The closer of two payments wins the due date; the other stays free.
  const close = withBills(
    [bill()],
    [spent('far', '2026-09-27', 'Rent', '800.00'), spent('near', '2026-10-01', 'Rent', '800.00')],
  ).items[0];
  assert.ok(close.ids.includes('near'));
  assert.equal(close.ids.length, 1);
});

test('a detection of the same payments folds into the hand-added bill, never counted twice', () => {
  const rows = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01'].map((d, i) =>
    spent(`h${i}`, d, 'HARBOUR RENT', '800.00'),
  );
  const result = withBills([bill()], rows);
  assert.equal(result.items.length, 1, 'only the hand-added one');
  assert.equal(result.items[0].manual, true);
  assert.equal(result.items[0].ids.length, 5, 'the detection’s earlier payments come along');
  assert.ok(Math.abs(result.monthly - 800) < 1);
  assert.equal(result.upcoming.items.filter(b => b.date === '2026-11-01').length, 1);
});

test('a bill without an exchange rate leaves a detection of its payments alone', () => {
  const usd = { id: 'u', currency: 'USD', fx: '1' };
  const rows = ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01'].map((d, i) =>
    spent(`d${i}`, d, 'HARBOUR RENT', '800.00', 'u'),
  );
  // USD bill and account, EUR reporting, no rates: the bill can't be shown, so the detection must stay.
  const result = withBills([bill({ currency: 'USD' })], rows, [usd]);
  assert.equal(
    result.items.some(r => r.manual),
    false,
  );
  const detection = result.items.find(r => !r.manual);
  assert.ok(detection, 'still counted');
  assert.equal(detection.ids.length, 5);
});

test('a bill added mid-series folds a long detection of it in: one bill, counted once', () => {
  const rows = Array.from({ length: 24 }, (_, i) => {
    const d = new Date(Date.UTC(2024, 10 + i, 1)).toISOString().slice(0, 10);
    return spent(`l${i}`, d, 'HARBOUR RENT', '800.00');
  });
  assert.equal(rows.at(-1).date, '2026-10-01');
  const result = withBills([bill({ start: '2026-10-01' })], rows);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].manual, true);
  assert.equal(result.items[0].ids.length, 24);
  assert.ok(Math.abs(result.monthly - 800) < 1);
});

test('a likely payment for the current due date comes before one for an older due date', () => {
  const rows = [spent('old', '2026-09-01', 'SEPA 1', '800.00'), spent('now', '2026-10-01', 'SEPA 2', '800.00')];
  const offered = billCandidates(bill({ name: 'Flat' }), rows, [account], { today });
  assert.deepEqual(
    offered.map(c => [c.id, c.likely]),
    [
      ['now', true],
      ['old', true],
    ],
  );
});

test('a detection folds in only when most of its payments pay the bill', () => {
  // A weekly series at Velda Gym; one of its payments happens to name and price a monthly bill.
  const weeks = ['2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29', '2026-10-06'].map((d, i) =>
    spent(`w${i}`, d, 'VELDA GYM', '20.00'),
  );
  const result = withBills([bill({ name: 'Velda Gym', amount: '20.00', start: '2026-10-05' })], weeks);
  const gym = result.items.find(r => r.manual);
  assert.deepEqual(gym.ids, ['w4']);
  const weekly = result.items.find(r => !r.manual);
  assert.ok(weekly, 'one payment of five does not fold the series');
  assert.equal(weekly.cadence, 'weekly');
});

test('matching reads the rows detection reads: at your share, never from a hidden account', () => {
  const shared = { ...account, share: 50 };
  const rows = [spent('j', '2026-10-01', 'Harbour Rent', '800.00')];
  assert.equal(withBills([bill({ amount: '400.00' })], rows, [shared]).items[0].count, 1, 'your half pays your half');
  assert.equal(withBills([bill()], rows, [shared]).items[0].count, 0, 'the whole 800 is not yours');
  // Rows already at your share (as alerts and the assistant pass them) give the same answer.
  const owned = ownedTransactions(rows, [shared]);
  assert.equal(matchBills([bill({ amount: '400.00' })], owned, [shared], { today }).get('manual:rent').size, 1);
  const hidden = { ...account, status: 'hidden' };
  assert.equal(withBills([bill()], rows, [hidden]).items[0].count, 0, 'hidden: nothing counts');
  const offered = billCandidates(bill(), rows, [hidden], { today });
  assert.deepEqual(offered, [], 'nor is it offered');
});

test('an unpaid due date runs late for one period, a bill never matched rolls on quietly', () => {
  const rows = [spent('s', '2026-09-01', 'Harbour Rent', '800.00')];
  const late = withBills([bill()], rows, [account], '2026-10-10').items[0];
  assert.equal(late.next, '2026-10-01');
  assert.equal(late.paid, null);
  assert.equal(withBills([bill()], rows, [account], '2026-10-10').upcoming.items[0].late, true);
  // Unpaid for longer than a period: it rolls on to the next due date, no longer shown overdue.
  const gone = withBills([bill()], rows, [account], '2026-12-10').items[0];
  assert.equal(gone.next, '2027-01-01');
  const never = withBills([bill()], [], [account], '2026-10-10').items[0];
  assert.deepEqual([never.next, never.count, never.paid], ['2026-11-01', 0, null]);
});

test('a payment in another currency is compared at today’s rate', () => {
  const usd = { id: 'u', currency: 'USD', fx: '1' };
  const rates = { EUR: '1', USD: '1.25' };
  const rows = [spent('fx', '2026-10-01', 'Harbour Rent', '1000.00', 'u')];
  const paid = matchBills([bill()], rows, [usd], { rates, today });
  assert.equal(paid.get('manual:rent').get('2026-10-01').t.id, 'fx');
  assert.equal(matchBills([bill()], rows, [usd], { today }).get('manual:rent').size, 0, 'no rate, no match');
});

test('namesBill: every word of the name, some of them, or none', () => {
  assert.equal(namesBill('Harbour Rent', 'HARBOUR RENT OCT'), 2);
  assert.equal(namesBill('Net Flow', 'NETFLOW.EXAMPLE'), 2, 'written together');
  assert.equal(namesBill('Harbour Rent', 'SEPA HARBOUR LETTINGS'), 1);
  assert.equal(namesBill('TV', 'TV LICENCE'), 0, 'too short a word to tell');
  assert.equal(namesBill('Rent', 'PARENTS'), 0, 'whole words only');
});

test('a payment naming part of a bill must be near its amount: someone else’s rent is not yours', () => {
  const part = amount => withBills([bill()], [spent('v', '2026-10-01', 'VELDA RENT', amount)]).items[0].count;
  assert.equal(part('880.00'), 1, '10% more');
  assert.equal(part('880.01'), 0);
  assert.equal(
    withBills([bill()], [spent('w', '2026-10-01', 'HARBOUR RENT', '1000.00')]).items.find(r => r.manual).count,
    1,
    'its whole name: a price rise is still it',
  );
});

test('link and unlink: a person’s word wins, and a payment pays one bill only', async () => {
  await withStore(store => {
    const recurring = createRecurring(store);
    const rent = recurring.add({
      name: 'Flat',
      amount: '800',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-08-01',
    });
    const other = recurring.add({
      name: 'Garage',
      amount: '60',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-08-01',
    });
    const transactions = [
      spent('t1', '2026-10-02', 'SEPA 4471', '800.00'),
      spent('t2', '2026-10-03', 'SEPA 4472', '800.00'),
      spent('t3', '2026-10-01', 'GARAGE', '60.00'),
    ];
    const read = () => recurring.current({ transactions, accounts: [account], currency: 'EUR', today });
    const item = id => read().items.find(r => r.id === id);
    assert.equal(item(rent.id).count, 0, 'two exact payments: no guess');
    const offered = recurring.candidates({ id: rent.id, transactions, accounts: [account], today }).items;
    assert.deepEqual(offered.map(c => c.id).sort(), ['t1', 't2'], 'the other bill’s payment is not offered');
    assert.equal(offered[0].due, '2026-10-01');

    recurring.link({ id: rent.id, transactionId: 't2', paid: true, transactions, accounts: [account], today });
    assert.deepEqual([item(rent.id).paid.transactionId, item(rent.id).paid.linked], ['t2', true]);
    // Linking it to the garage instead moves it; the rent's other payment is offered, never taken on its own.
    recurring.link({ id: other.id, transactionId: 't2', paid: true, transactions, accounts: [account], today });
    assert.equal(item(rent.id).count, 0);
    const left = recurring.candidates({ id: rent.id, transactions, accounts: [account], today }).items;
    assert.deepEqual(
      left.map(c => [c.id, c.likely]),
      [['t1', true]],
    );
    assert.equal(item(other.id).ids.includes('t2'), true);
    assert.equal(item(other.id).ids.includes('t3'), false, 'its due date is taken by the link');

    // Taking back a matched payment: matching never picks it for that bill again.
    recurring.link({ id: other.id, transactionId: 't2', paid: false, transactions, accounts: [account], today });
    assert.deepEqual(item(other.id).ids, ['t3']);
    recurring.link({ id: other.id, transactionId: 't3', paid: false, transactions, accounts: [account], today });
    assert.equal(item(other.id).count, 0);
    assert.equal(
      recurring
        .saved()
        .manual.find(m => m.id === other.id)
        .rejected.includes('t3'),
      true,
    );

    assert.throws(
      () =>
        recurring.link({ id: rent.id, transactionId: 'nope', paid: true, transactions, accounts: [account], today }),
      /transactions/,
    );
    const early = [spent('old', '2026-05-01', 'Flat', '800.00')];
    assert.throws(
      () =>
        recurring.link({
          id: rent.id,
          transactionId: 'old',
          paid: true,
          transactions: early,
          accounts: [account],
          today,
        }),
      /near a due date/,
    );
  });
});

test('a billing day moved near the last payment never brings that month back, and the 31st comes back after February', () => {
  // Paid on the 28th; moving the day to the 3rd would make 3 October due, five days after the payment that covered it.
  const late = ['2026-06-28', '2026-07-28', '2026-08-28', '2026-09-28'].map(d => pay(d, 'HALDEN GYM', '30.00'));
  const found = recurringPayments(late, [account], { currency: 'EUR', today });
  const gym = found.items[0];
  assert.equal(gym.next, '2026-10-28');
  const move = day => applyEdits(found, { edits: { [gym.id]: { day } } }, { currency: 'EUR', today }).items[0].next;
  assert.equal(move(3), '2026-11-03');
  // A day later in the month stays in the period due.
  assert.equal(move(25), '2026-10-25');
  const items = [{ id: 'r', name: 'Rent', cadence: 'monthly', next: '2027-01-31', day: 31, value: 9, active: true }];
  const dates = upcomingBills(items, '2027-01-30', 70).items.map(b => b.date);
  assert.deepEqual(dates, ['2027-01-31', '2027-02-28', '2027-03-31']);
});

test('bills in another currency: their cost a month there, and here at today rate, per currency', () => {
  const item = (id, currency, amount, cadence, monthly, extra = {}) => ({
    id,
    currency,
    amount,
    cadence,
    monthly,
    active: true,
    ...extra,
  });
  const list = inOtherCurrencies(
    [
      item('stream', 'USD', '15.99', 'monthly', 14.5),
      item('domain', 'USD', '120.00', 'yearly', 9.1),
      item('gym', 'GBP', '30.00', 'monthly', 34.8),
      item('rent', 'EUR', '900.00', 'monthly', 900),
      item('gone', 'USD', '50.00', 'monthly', 45, { active: false }),
      item('yen', 'JPY', '3000', 'quarterly', 6.2),
    ],
    'EUR',
  );
  assert.deepEqual(list, [
    { currency: 'GBP', value: 34.8, count: 1, amount: '30.00' },
    { currency: 'USD', value: 23.6, count: 2, amount: '25.99' },
    { currency: 'JPY', value: 6.2, count: 1, amount: '1000' },
  ]);
  assert.deepEqual(inOtherCurrencies([item('rent', 'EUR', '900.00', 'monthly', 900)], 'EUR'), []);
});

test('a correction stays with its bill when older history moves the date its id carries', () => {
  const { id } = detected().items[0];
  const older = ['2026-04-03', '2026-05-03'].map(date => pay(date, 'NORVIK STREAM', '10.00'));
  const longer = recurringPayments([...older, ...rows], [account], { currency: 'EUR', today });
  assert.notEqual(longer.items[0].id, id, 'the id moved');
  const saved = { edits: { [id]: { name: 'Streaming' } } };
  const { items } = applyEdits(longer, saved, { currency: 'EUR', today, transactions: [...older, ...rows] });
  assert.deepEqual(
    items.map(item => [item.name, item.id]),
    [['Streaming', id]],
  );
});

test('a running bill with no exchange rate is counted as left out, once, and one marked wrong isn’t', () => {
  const dollars = [{ ...account, currency: 'USD' }];
  const read = (saved, currency = 'GBP') =>
    applyEdits(recurringPayments(rows, dollars, { currency, today }), saved, {
      currency,
      today,
      transactions: rows,
      accounts: dollars,
    });
  const none = read({ edits: {}, manual: [] });
  assert.deepEqual([none.items.length, none.monthly, none.unconverted], [0, 0, 1]);
  assert.deepEqual(none.unratedNext, ['2026-11-03'], 'and when it is next due is still known');
  assert.equal(read({ edits: {}, manual: [] }, 'USD').unconverted, 0);
  const id = read({ edits: {}, manual: [] }, 'USD').items[0].id;
  assert.equal(read({ edits: { [id]: { status: 'wrong' } }, manual: [] }).unconverted, 0);
  const bill = { id: 'm', name: 'Norvik Stream', category: 'Subscriptions', cadence: 'monthly' };
  const added = [{ ...bill, amount: '12.00', currency: 'USD', start: '2026-09-03' }];
  assert.equal(read({ edits: {}, manual: added }).unconverted, 1, 'found and added by hand is one bill');
});
