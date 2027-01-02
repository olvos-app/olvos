// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The cash forecast: bills, income and cards on their days, what counts as reachable, and the lowest point.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cardRepayments, dueDates, learnRepayments, nextDueDate } from '../../../server/cashflow/cards.mjs';
import { cashForecast, cashRunway, payDays } from '../../../server/cashflow/forecast.mjs';
import { applyEdits } from '../../../server/cashflow/recurring.mjs';
import { projectCash } from '../../../shared/cashflow/forecast.mjs';
import { validateWorkspace } from '../../../shared/core/domain.mjs';

const today = '2026-10-10';
const account = (extra = {}) => ({
  id: 'a',
  name: 'Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount: '1000.00',
  asOf: '2026-10-09',
  fx: '1',
  fxDate: '2026-10-09',
  ...extra,
});
const empty = { items: [], monthly: 0, yearly: 0 };
let n = 0;
const row = (date, description, amount, kind = 'Expense', category = 'Groceries') => ({
  id: `t${n++}`,
  accountId: 'a',
  date,
  description,
  amount,
  kind,
  category,
});
const months = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];

test('projection: lowest point, end, and when it first goes negative', () => {
  const r = projectCash({
    start: 100,
    today,
    days: 5,
    dailySpending: 10,
    events: [
      { date: '2026-10-12', amount: -200 },
      { date: '2026-10-14', amount: 300 },
    ],
  });
  assert.equal(r.points.length, 6);
  assert.equal(r.points[0].balance, 100, 'today is the starting point');
  assert.deepEqual(r.lowest, { date: '2026-10-13', balance: -130 });
  assert.equal(r.firstNegative.date, '2026-10-12');
  assert.equal(r.end.balance, 150);
  assert.equal(projectCash({ start: 100, today, days: 2 }).firstNegative, null);
});

test('overdue events land on today', () => {
  assert.equal(
    projectCash({ start: 100, today, days: 1, events: [{ date: '2026-10-01', amount: -40 }] }).points[0].balance,
    60,
  );
});

test('only spendable cash counts: no investments, no locked money', () => {
  const meta = {
    accounts: [
      account(),
      account({ id: 'b', name: 'Broker', kind: 'Investments', amount: '9000.00' }),
      account({ id: 'c', name: 'Locked', amount: '5000.00', lockedUntil: 2030 }),
      account({ id: 'd', name: 'Unlocked', amount: '50.00', lockedUntil: 2026 }),
    ],
  };
  const r = cashForecast({
    meta,
    transactions: [row('2026-09-05', 'SHOP', '300.00')],
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.equal(r.start, 1050);
  assert.deepEqual(r.stale, []);
  const old = cashForecast({
    meta: { accounts: [account({ asOf: '2026-03-01' })] },
    transactions: [row('2026-09-05', 'SHOP', '300.00')],
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.deepEqual(old.stale, [{ name: 'Bank', asOf: '2026-03-01' }], 'an out-of-date balance is named');
});

test('regular income counts, a one-off windfall does not, and one-offs leave usual spending', () => {
  const transactions = [
    ...months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
    ...months.map(m => row(`${m}-08`, 'SHOP', '304.40')),
    row('2026-09-20', 'WINDFALL', '50000.00', 'Income', 'Other income'),
    { ...row('2026-09-21', 'AUTO SELLER', '20000.00'), reviewed: 'oneoff' },
  ];
  const r = cashForecast({ meta: { accounts: [account()] }, transactions, recurring: empty, currency: 'EUR', today });
  assert.equal(r.assumes.income, (2000 * 30.44) / 30.44);
  assert.ok(Math.abs(r.assumes.other - 304.4) < 0.01);
  assert.ok(Math.abs(r.end.balance - (1000 + 2000 - 304.4 * (30 / 30.44))) < 0.01);
});

test('money paid back every month is less spending, never pay', () => {
  const transactions = ['HOTEL', 'AIRLINE', 'CINEMA', 'GARAGE', 'FLORIST'].flatMap((shop, i) => {
    const bought = row(`${months[i]}-04`, shop, '100.00');
    return [bought, { ...row(`${months[i]}-05`, 'ALEX', '100.00', 'Income'), refundOf: bought.id }];
  });
  const input = { meta: { accounts: [account()] }, transactions, currency: 'EUR', today };
  assert.equal(payDays(input), null);
  // Someone's pay beside it is still found.
  const pay = months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary'));
  assert.equal(payDays({ ...input, transactions: [...transactions, ...pay] }).name, 'Acme Pay');
  const r = cashForecast({ ...input, transactions: [...transactions, ...pay], recurring: empty });
  assert.equal(r.assumes.income, 2000);
});

test('bills already in usual spending aren’t counted twice', () => {
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '1000.00'));
  const recurring = {
    monthly: 800,
    items: [
      {
        id: 'r',
        name: 'Rent',
        cadence: 'monthly',
        next: '2026-10-15',
        value: 800,
        amount: '800.00',
        currency: 'EUR',
        active: true,
      },
    ],
  };
  const r = cashForecast({ meta: { accounts: [account()] }, transactions, recurring, currency: 'EUR', today });
  assert.ok(Math.abs(r.assumes.other - 200) < 0.01);
  assert.equal(r.firstNegative, null);
});

test('a warning when bills outrun cash; nothing to say without cash or history', () => {
  const recurring = {
    monthly: 800,
    items: [
      {
        id: 'r',
        name: 'Rent',
        cadence: 'monthly',
        next: '2026-10-15',
        value: 1500,
        amount: '1500.00',
        currency: 'EUR',
        active: true,
      },
    ],
  };
  assert.equal(
    cashForecast({ meta: { accounts: [account()] }, transactions: [], recurring, currency: 'EUR', today }).firstNegative
      .date,
    '2026-10-15',
  );
  assert.equal(
    cashForecast({
      meta: { accounts: [account({ kind: 'Investments' })] },
      transactions: [],
      recurring,
      currency: 'EUR',
      today,
    }),
    null,
  );
  assert.equal(
    cashForecast({ meta: { accounts: [account()] }, transactions: [], recurring: empty, currency: 'EUR', today }),
    null,
  );
});

test('locked cash with an exact day arrives in the forecast on that day; a year alone never does', () => {
  const meta = {
    accounts: [
      account(),
      account({ id: 'd', name: 'Deposit', amount: '5000.00', lockedUntil: 2026, availableOn: '2026-10-20' }),
      account({ id: 'f', name: 'Far deposit', amount: '700.00', lockedUntil: 2027, availableOn: '2027-01-15' }),
      account({ id: 'y', name: 'Year only', amount: '900.00', lockedUntil: 2027 }),
      account({
        id: 'p',
        name: 'Pension',
        kind: 'Investments',
        amount: '8000.00',
        lockedUntil: 2026,
        availableOn: '2026-10-21',
      }),
    ],
  };
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '300.00'));
  const r = cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today });
  assert.equal(r.start, 1000);
  assert.deepEqual(r.freed, [{ name: 'Deposit', date: '2026-10-20', amount: 5000 }]);
  const on = date => r.points.find(p => p.date === date).balance;
  assert.ok(on('2026-10-19') < 1000, 'before its day, only what was reachable less spending');
  assert.ok(on('2026-10-20') - on('2026-10-19') > 4900, 'the deposit lands on its day');
  const plain = cashForecast({
    meta: { accounts: [meta.accounts[0], meta.accounts[3]] },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.deepEqual(plain.freed, []);
  // All cash locked, one deposit arriving: a forecast from zero with the deposit on its day, and its old balance named.
  const only = cashForecast({
    meta: {
      accounts: [
        account({
          name: 'Deposit',
          amount: '5000.00',
          asOf: '2026-03-01',
          lockedUntil: 2026,
          availableOn: '2026-10-20',
        }),
      ],
    },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.equal(only.start, 0);
  assert.deepEqual(only.freed, [{ name: 'Deposit', date: '2026-10-20', amount: 5000 }]);
  assert.deepEqual(only.stale, [{ name: 'Deposit', asOf: '2026-03-01' }]);
  assert.equal(
    cashForecast({ meta: { accounts: [meta.accounts[2]] }, transactions, recurring: empty, currency: 'EUR', today }),
    null,
  );
  assert.equal(plain.start, 1000);
});

test('by account: each with its own bills and income; a healthy total can hide an account that falls short', () => {
  const bill = (id, name, next, value, accountId) => ({
    id,
    name,
    cadence: 'monthly',
    next,
    value,
    amount: value.toFixed(2),
    currency: 'EUR',
    active: true,
    ...(accountId ? { accountId } : {}),
  });
  const meta = {
    accounts: [
      account({ id: 'bills', name: 'Bills account', amount: '500.00' }),
      account({ id: 'savings', name: 'Savings', amount: '9000.00' }),
      account({ id: 'd', name: 'Deposit', amount: '2000.00', lockedUntil: 2026, availableOn: '2026-10-25' }),
      account({ id: 'far', name: 'Far deposit', amount: '700.00', lockedUntil: 2030 }),
    ],
  };
  const recurring = {
    monthly: 1100,
    items: [
      bill('rent', 'Rent', '2026-10-15', 800, 'bills'),
      bill('power', 'Power', '2026-10-20', 100, 'bills'),
      bill('gym', 'Gym', '2026-10-18', 50),
      bill('old', 'On a locked account', '2026-10-19', 150, 'far'),
    ],
  };
  const r = cashForecast({ meta, transactions: [], recurring, currency: 'EUR', today });
  assert.equal(r.firstNegative, null);
  assert.deepEqual(
    r.accounts.map(a => a.id),
    ['bills', 'savings', 'd'],
  );
  const [paying, savings, deposit] = r.accounts;
  assert.deepEqual([paying.start, paying.bills, paying.income], [500, 900, 0]);
  assert.deepEqual(paying.short, { date: '2026-10-15', balance: -300 });
  assert.deepEqual(paying.lowest, { date: '2026-10-20', balance: -400 });
  assert.equal(paying.end, -400);
  assert.equal(paying.balances.length, 31);
  // Nothing is known to leave savings, so its line is flat; the deposit starts at nothing and arrives on its day.
  assert.deepEqual([savings.bills, savings.short, savings.end], [0, null, 9000]);
  assert.deepEqual(deposit.arrives, { date: '2026-10-25', amount: 2000 });
  assert.deepEqual([deposit.start, deposit.end, deposit.short], [0, 2000, null]);
  // Bills that use a balance up exactly leave it at zero, not a hair below: no warning about nothing.
  const exact = cashForecast({
    meta: { accounts: [account({ id: 'bills', amount: '1000.30' }), account({ id: 'savings', amount: '9000.00' })] },
    transactions: [],
    recurring: {
      monthly: 1000.3,
      items: [bill('a', 'First', '2026-10-15', 1000.1, 'bills'), bill('b', 'Second', '2026-10-16', 0.2, 'bills')],
    },
    currency: 'EUR',
    today,
  });
  assert.deepEqual([exact.accounts[0].short, exact.accounts[0].end, exact.accounts[0].bills], [null, 0, 1000.3]);
  assert.equal(r.apart.bills, 200);
  assert.deepEqual([r.apart.income, r.apart.cards], [0, 0]);
  assert.ok(r.apart.everyday >= 0);
});

test('runway: cash at usual spending, investments apart, locked money and one-offs out', () => {
  const meta = {
    accounts: [
      account({ amount: '3000.00' }),
      account({ id: 'b', kind: 'Investments', amount: '6000.00' }),
      account({ id: 'c', amount: '5000.00', lockedUntil: 2030 }),
      account({ id: 'd', kind: 'Debt', amount: '900.00' }),
    ],
  };
  const transactions = [
    ...months.map(m => row(`${m}-08`, 'SHOP', '1000.00')),
    { ...row('2026-09-21', 'AUTO SELLER', '20000.00'), reviewed: 'oneoff' },
  ];
  const r = cashRunway({ meta, transactions, recurring: empty, currency: 'EUR', today });
  assert.deepEqual([r.months, r.withInvestments, r.monthly], [3, 9, 1000]);
  const manual = { items: [{ manual: true, active: true, monthly: 500 }] };
  assert.equal(
    cashRunway({ meta, transactions, recurring: manual, currency: 'EUR', today }).months,
    2,
    'bills added by hand aren’t in transactions',
  );
  assert.equal(
    cashRunway({ meta, transactions: [], recurring: empty, currency: 'EUR', today }),
    null,
    'unknown spending stays unknown',
  );
  assert.equal(
    cashRunway({
      meta: { accounts: [account({ amount: '-50.00' })] },
      transactions,
      recurring: empty,
      currency: 'EUR',
      today,
    }).months,
    0,
  );
});

test('runway: the month a bank was connected partway through doesn’t make usual spending look small', () => {
  const runway = transactions =>
    cashRunway({
      meta: { accounts: [account({ amount: '3000.00' })] },
      transactions,
      recurring: empty,
      currency: 'EUR',
      today,
    });
  const late = row('2026-08-25', 'SHOP', '100.00');
  const whole = row('2026-09-08', 'SHOP', '1000.00');
  assert.equal(runway([late, whole]).monthly, 1000);
  assert.equal(runway([late]).monthly, 100, 'with nothing else, part of a month is all there is to go by');
  // Begun in the month's first days, it is as good as whole; and history before it makes it whole too.
  assert.equal(runway([row('2026-08-03', 'SHOP', '500.00'), whole]).monthly, 750);
  assert.equal(runway([row('2026-02-20', 'SHOP', '700.00'), late, whole]).monthly, 550);
});

test('income wrongly taken as regular can be left out, and counted again', () => {
  const transactions = [
    ...months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
    ...months.map(m => row(`${m}-08`, 'SHOP', '304.40')),
  ];
  const args = { meta: { accounts: [account()] }, transactions, recurring: empty, currency: 'EUR', today };
  const counted = cashForecast(args);
  assert.equal(counted.income.length, 1);
  const [salary] = counted.income;
  assert.match(salary.id, /^income:/, 'kept apart from bills’ corrections');
  assert.equal(salary.name.length > 0, true);

  const left = cashForecast({ ...args, corrections: { edits: { [salary.id]: { status: 'wrong' } }, manual: [] } });
  assert.equal(left.assumes.income, 0);
  assert.deepEqual(left.income, []);
  assert.deepEqual(
    left.incomeHidden.map(h => h.id),
    [salary.id],
  );
  assert.ok(left.end.balance < counted.end.balance, 'without the salary, the projection is lower');

  const bare = salary.id.replace(/^income:/, '');
  const unaffected = cashForecast({ ...args, corrections: { edits: { [bare]: { status: 'wrong' } }, manual: [] } });
  assert.equal(unaffected.assumes.income, counted.assumes.income);
});

test('card repayment day: learned from repayments on about the same day, wrapping the month end', async () => {
  const pay = (date, amount = 500) => ({ date, amount });
  assert.equal(learnRepayments([pay('2026-09-05')], today), null, 'one payment is not a pattern');
  assert.equal(learnRepayments([pay('2026-07-05'), pay('2026-08-20')], today), null, 'too far apart');
  assert.equal(learnRepayments([pay('2026-05-05'), pay('2026-06-05')], today), null, 'stopped paying');
  const learned = learnRepayments([pay('2026-08-04', 410), pay('2026-09-06', 380), pay('2026-10-05', 620)], today);
  assert.deepEqual([learned.day, learned.amount], [5, null], 'different amounts: the whole balance');
  const fixed = learnRepayments([pay('2026-08-01', 200), pay('2026-08-30', 200), pay('2026-10-01', 200)], today);
  assert.equal(fixed.amount, 200, 'the same amount every time is a fixed repayment');
  assert.equal(nextDueDate('2026-10-10', 5), '2026-11-05');
  assert.equal(nextDueDate('2026-10-05', 5), '2026-10-05');
  assert.equal(nextDueDate('2026-11-10', 31), '2026-11-30', 'a short month pays on its last day');
  assert.deepEqual(dueDates('2026-10-10', '2026-12-31', 5), ['2026-11-05', '2026-12-05']);
});

test('repayments on both sides of a month’s end are one day, also around a short month', () => {
  const learn = (dates, on) => learnRepayments(dates.map(date => ({ date, amount: 100 })), on)?.day ?? null; // prettier-ignore
  assert.equal(learn(['2026-10-30', '2026-12-02'], '2026-12-03'), 1);
  assert.equal(learn(['2026-08-31', '2026-10-01', '2026-10-30', '2026-12-02'], '2026-12-03'), 1);
  assert.equal(learn(['2026-01-30', '2026-03-02', '2026-03-31'], '2026-04-05'), 31);
  assert.equal(learn(['2026-01-29', '2026-02-28', '2026-04-01'], '2026-04-05'), 29);
  assert.equal(learn(['2026-10-24', '2026-12-04'], '2026-12-05'), null, 'eleven days apart');
});

test('cash forecast: card spending leaves on its repayment day, never twice', () => {
  const card = account({ id: 'c', name: 'Card', kind: 'Debt', amount: '300.00' });
  const onCard = (date, amount) => ({ ...row(date, 'Shop', amount), accountId: 'c' });
  const repaid = (date, amount) => ({
    ...row(date, 'Card repayment', amount, 'Transfer', 'Card repayment'),
    accountId: 'c',
  });
  const transactions = [
    ...months.map(m => onCard(`${m}-12`, '600.00')),
    ...months.map(m => row(`${m}-15`, 'Market', '300.00')),
    repaid('2026-08-05', '580.00'),
    repaid('2026-09-05', '610.00'),
  ];
  const meta = { accounts: [account(), card] };
  const without = cashForecast({
    meta: { accounts: [account(), { ...card, kind: 'Cash', amount: '0.00' }] },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
    days: 60,
  });
  const r = cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today, days: 60 });
  assert.equal(r.cards.length, 1);
  assert.deepEqual(
    { day: r.cards[0].day, from: r.cards[0].from, pays: r.cards[0].pays, due: r.cards[0].due },
    {
      day: 5,
      from: 'learned',
      pays: 'balance',
      due: [
        { date: '2026-11-05', amount: 300 },
        { date: '2026-12-05', amount: 600 },
      ],
    },
  );
  assert.ok(Math.abs(r.assumes.other - 300) < 0.01, `other ${r.assumes.other}`);
  const day = date => r.points.find(p => p.date === date).balance;
  assert.ok(day('2026-11-05') < day('2026-11-04') - 300 + 0.01, 'the balance owed leaves on the 5th');
  assert.ok(without.assumes.other > r.assumes.other);

  const set = cashForecast({
    meta: { accounts: [account(), { ...card, repaymentDay: 20 }] },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
    days: 30,
  });
  assert.deepEqual(
    [set.cards[0].day, set.cards[0].from, set.cards[0].due[0]],
    [20, 'set', { date: '2026-10-20', amount: 300 }],
  );
  const unknown = cashForecast({
    meta,
    transactions: transactions.filter(t => t.kind !== 'Transfer'),
    recurring: empty,
    currency: 'EUR',
    today,
    days: 30,
  });
  assert.deepEqual([unknown.cards, unknown.cardsUnknown], [[], [{ id: 'c', name: 'Card' }]]);
  assert.ok(Math.abs(unknown.assumes.other - 900) < 0.01, 'without a day, card spending stays daily');
  const loan = cashForecast({
    meta: { accounts: [account(), { ...card, loan: { annualRate: 3 } }] },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
    days: 30,
  });
  assert.deepEqual([loan.cards, loan.cardsUnknown], [[], []]);
  for (const status of [{ status: 'hidden' }, { status: 'archived', archivedOn: '2026-10-01' }]) {
    const aside = cashForecast({
      meta: { accounts: [account(), { ...card, repaymentDay: 20, ...status }] },
      transactions,
      recurring: empty,
      currency: 'EUR',
      today,
      days: 30,
    });
    assert.deepEqual([aside.cards, aside.cardsUnknown], [[], []], status.status);
  }
});

test('a card repayment day must be a day of the month on a debt account', async () => {
  const w = extra => ({
    version: 1,
    demo: false,
    accounts: [account({ institution: 'Manual', ...extra })],
    transactions: [],
  });
  assert.doesNotThrow(() => validateWorkspace(w({ kind: 'Debt', repaymentDay: 31 })));
  assert.throws(() => validateWorkspace(w({ kind: 'Debt', repaymentDay: 0 })), /day of the month/);
  assert.throws(() => validateWorkspace(w({ kind: 'Cash', repaymentDay: 5 })), /day of the month/);
  assert.doesNotThrow(() => validateWorkspace(w({ kind: 'Debt', creditLimit: '1500.00' })));
  assert.throws(() => validateWorkspace(w({ kind: 'Cash', creditLimit: '1500.00' })), /credit limit/);
  assert.throws(() => validateWorkspace(w({ kind: 'Debt', creditLimit: '0' })), /credit limit/);
  assert.throws(
    () => validateWorkspace(w({ kind: 'Debt', creditLimit: '900.00', loan: { rate: '3' } })),
    /credit limit/,
  );
});

test('an amount to keep: the first day an account, and all cash together, would hold less', () => {
  const bill = (id, next, value, accountId) => ({
    id,
    name: id,
    cadence: 'monthly',
    next,
    value,
    amount: value.toFixed(2),
    currency: 'EUR',
    active: true,
    accountId,
  });
  const args = {
    transactions: [],
    recurring: { monthly: 700, items: [bill('rent', '2026-10-15', 700, 'bills')] },
    currency: 'EUR',
    today,
  };
  const r = cashForecast({
    ...args,
    meta: {
      accounts: [
        account({ id: 'bills', amount: '1000.00', reserve: '500.00' }),
        account({ id: 'savings', amount: '300.00' }),
        // Still locked: nothing to keep yet, so its amount is neither summed nor held against it.
        account({ id: 'deposit', amount: '2000.00', lockedUntil: 2026, availableOn: '2026-10-25', reserve: '100.00' }),
      ],
    },
  });
  const [paying, savings, deposit] = r.accounts;
  assert.equal(paying.reserve, 500);
  assert.deepEqual(paying.under, { date: '2026-10-15', balance: 300 });
  assert.equal(paying.short, null);
  assert.equal('reserve' in savings, false);
  assert.equal('reserve' in deposit, false);
  // All cash together: 1,300 less the rent is 600, still above the 500 to keep.
  assert.equal(r.reserve, 500);
  assert.equal(r.belowReserve, null);
  assert.equal(r.firstNegative, null);
  // Exactly the amount kept is not below it, with fractions that don't add up cleanly in floating point.
  const exact = cashForecast({
    ...args,
    recurring: { monthly: 0.3, items: [bill('a', '2026-10-15', 0.1, 'bills'), bill('b', '2026-10-16', 0.2, 'bills')] },
    meta: { accounts: [account({ id: 'bills', amount: '500.30', reserve: '500.00' })] },
  });
  assert.equal(exact.accounts[0].under, null);
  assert.equal(exact.belowReserve, null);
  const half = cashForecast({
    ...args,
    meta: { accounts: [account({ id: 'bills', amount: '4000.00', share: 50, reserve: '3000.00' })] },
  });
  assert.equal(half.reserve, 1500);
  assert.deepEqual(half.belowReserve, { date: '2026-10-15', balance: 1300 });
  assert.equal(half.accounts[0].under.date, '2026-10-15');
  const none = cashForecast({ ...args, meta: { accounts: [account({ id: 'bills' })] } });
  assert.equal('reserve' in none, false);
  assert.equal('belowReserve' in none, false);
});

test('the account a card is repaid from: set on the card, or learned from where repayments left', () => {
  const card = account({ id: 'c', name: 'Card', kind: 'Debt', amount: '300.00', repaymentDay: 20 });
  const bank = account({ id: 'a', name: 'Bank', amount: '250.00' });
  const savings = account({ id: 's', name: 'Savings', amount: '5000.00' });
  const args = { transactions: [], recurring: empty, currency: 'EUR', today };
  const unknown = cashForecast({ ...args, meta: { accounts: [bank, savings, card] } });
  assert.equal(unknown.cards[0].payer, null);
  assert.equal(unknown.apart.cards, 300);
  assert.deepEqual(
    unknown.accounts.map(a => [a.cards, a.short]),
    [
      [0, null],
      [0, null],
    ],
  );
  const set = cashForecast({ ...args, meta: { accounts: [bank, savings, { ...card, paidFrom: 'a' }] } });
  assert.deepEqual(set.cards[0].payer, { id: 'a', name: 'Bank', from: 'set' });
  assert.equal(set.apart.cards, 0);
  assert.deepEqual([set.accounts[0].cards, set.accounts[0].short], [300, { date: '2026-10-20', balance: -50 }]);
  assert.equal(set.firstNegative, null);
  assert.deepEqual(set.points, unknown.points);
  const gone = cashForecast({ ...args, meta: { accounts: [bank, savings, { ...card, paidFrom: 'missing' }] } });
  assert.equal(gone.cards[0].payer, null);
  const hidden = cashForecast({
    ...args,
    meta: { accounts: [bank, { ...savings, status: 'hidden' }, { ...card, paidFrom: 's' }] },
  });
  assert.equal(hidden.cards[0].payer.id, 's');
  assert.equal(hidden.apart.cards, 300);

  // Learned: two cards, each repayment seen on the card and, within days and at the same amount, leaving a bank.
  const second = account({ id: 'c2', name: 'Second card', kind: 'Debt', amount: '100.00', repaymentDay: 25 });
  const onCard = (id, date, amount) => ({
    ...row(date, 'Payment received', amount, 'Transfer', 'Card repayment'),
    accountId: id,
  });
  const left = (id, date, amount) => ({
    ...row(date, 'Card repayment', amount, 'Transfer', 'Card repayment'),
    accountId: id,
  });
  const transactions = [
    onCard('c', '2026-08-20', '410.00'),
    left('a', '2026-08-19', '410.00'),
    onCard('c', '2026-09-20', '390.00'),
    left('a', '2026-09-21', '390.00'),
    // The second card's repayments left two different accounts: not known.
    onCard('c2', '2026-08-25', '80.00'),
    left('a', '2026-08-25', '80.00'),
    onCard('c2', '2026-09-25', '90.00'),
    left('s', '2026-09-25', '90.00'),
  ];
  const learned = cashForecast({ ...args, transactions, meta: { accounts: [bank, savings, card, second] } });
  assert.deepEqual(
    learned.cards.map(c => c.payer),
    [{ id: 'a', name: 'Bank', from: 'learned' }, null],
  );
  assert.deepEqual([learned.accounts[0].cards, learned.apart.cards], [300, 100]);
  // Two cards repaid the same amount in the same days, one bank movement seen: it could be either card's, so
  // neither learns from it.
  const twins = [
    onCard('c', '2026-08-20', '100.00'),
    onCard('c2', '2026-08-21', '100.00'),
    left('a', '2026-08-20', '100.00'),
    onCard('c', '2026-09-20', '100.00'),
    onCard('c2', '2026-09-21', '100.00'),
    left('a', '2026-09-20', '100.00'),
  ];
  const unsure = cashForecast({ ...args, transactions: twins, meta: { accounts: [bank, savings, card, second] } });
  assert.deepEqual(
    unsure.cards.map(c => c.payer),
    [null, null],
  );
  // One matched repayment is not a pattern; what is set on the card wins over what was learned.
  const once = cashForecast({
    ...args,
    transactions: transactions.slice(0, 2),
    meta: { accounts: [bank, savings, card] },
  });
  assert.equal(once.cards[0].payer, null);
  const wins = cashForecast({
    ...args,
    transactions,
    meta: { accounts: [bank, savings, { ...card, paidFrom: 's' }, second] },
  });
  assert.deepEqual(wins.cards[0].payer, { id: 's', name: 'Savings', from: 'set' });
  // A single card: every repayment leaving a bank account is its own, with no card side needed.
  const only = cashForecast({
    ...args,
    transactions: [left('s', '2026-08-20', '410.00'), left('s', '2026-09-20', '390.00')],
    meta: { accounts: [bank, savings, card] },
  });
  assert.deepEqual(only.cards[0].payer, { id: 's', name: 'Savings', from: 'learned' });
});

test('an account whose currency has no exchange rate is left out whole, named, and the rest still forecast', () => {
  const meta = {
    accounts: [
      account({ amount: '3000.00' }),
      account({ id: 'isk', name: 'Krona account', currency: 'ISK', amount: '500000', fx: '0.0066' }),
    ],
  };
  const transactions = [
    ...months.map(m => row(`${m}-08`, 'SHOP', '1000.00')),
    ...months.map(m => ({ ...row(`${m}-09`, 'BUD', '90000'), accountId: 'isk' })),
  ];
  // In dollars, with no rate for the krona.
  const rates = { EUR: '1', USD: '1.10' };
  const runway = cashRunway({ meta, transactions, recurring: empty, currency: 'USD', rates, today });
  assert.deepEqual(runway.left, ['Krona account']);
  assert.equal(runway.monthly, 1100, 'its payments are left out with its balance');
  assert.equal(runway.cash, 3300);
  const forecast = cashForecast({ meta, transactions, recurring: empty, currency: 'USD', rates, today });
  assert.deepEqual(forecast.left, ['Krona account']);
  assert.equal(forecast.start, 3300);
});

test('an account sharing its name with one left out still has its planned transfer counted', () => {
  const meta = {
    accounts: [
      account({ amount: '3000.00' }),
      account({ id: 'isk', currency: 'ISK', amount: '500000', fx: '0.0066' }),
      account({ id: 'fund', name: 'Broker', kind: 'Investments', amount: '0.00' }),
    ],
  };
  const planned = [{ id: 'p', date: '2026-10-12', from: 'a', to: 'fund', amount: '500.00', currency: 'EUR', note: '' }];
  const forecast = cashForecast({
    meta,
    transactions: months.map(m => row(`${m}-08`, 'SHOP', '1.00')),
    recurring: empty,
    planned,
    currency: 'USD',
    rates: { EUR: '1', USD: '1' },
    today,
  });
  assert.deepEqual(forecast.left, ['Bank'], 'the krona account');
  assert.ok(forecast.end.balance < 2600, String(forecast.end.balance));
});

test('loan repayments take cash in the runway and on their day in the forecast, but never twice', () => {
  const loan = account({ id: 'loan', name: 'Home loan', kind: 'Debt', amount: '20000.00', loan: { annualRate: 3 } });
  const meta = { accounts: [account({ amount: '6000.00' }), loan] };
  const repaid = months.flatMap(m => [
    { ...row(`${m}-15`, 'TO LOAN', '800.00', 'Transfer', 'Internal transfer') },
    { ...row(`${m}-15`, 'FROM BANK', '800.00', 'Transfer', 'Internal transfer'), accountId: 'loan' },
  ]);
  const transactions = [...months.map(m => row(`${m}-08`, 'SHOP', '1000.00')), ...repaid];
  const runway = cashRunway({ meta, transactions, recurring: empty, currency: 'EUR', today });
  assert.deepEqual([runway.monthly, runway.loans], [1800, 800]);
  const forecast = cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today, days: 30 });
  assert.deepEqual(
    forecast.loans.map(l => [l.name, l.from, l.due, l.payer?.name]),
    [['Home loan', 'learned', [{ date: '2026-10-15', amount: 800 }], 'Bank']],
  );
  assert.equal(forecast.accounts[0].loans, 800);
  // The bank's side still read as spending: it counts there, so not again here.
  const asSpending = transactions.map(t => (t.description === 'TO LOAN' ? { ...t, kind: 'Expense' } : t));
  const counted = cashRunway({ meta, transactions: asSpending, recurring: empty, currency: 'EUR', today });
  assert.deepEqual([counted.monthly, counted.loans], [1800, undefined]);
  // The bank's amount written another way is the same money: still counted once.
  const written = asSpending.map(t => (t.description === 'TO LOAN' ? { ...t, amount: '800' } : t));
  assert.equal(cashRunway({ meta, transactions: written, recurring: empty, currency: 'EUR', today }).monthly, 1800);
  // One unrelated payment of the same amount doesn't take the loan away.
  const rent = row('2026-05-17', 'LANDLORD', '800.00', 'Expense', 'Rent');
  const withRent = cashRunway({
    meta,
    transactions: [...transactions, rent],
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.equal(withRent.loans, 800);
  // A bill added by hand on the loan already counts it.
  const bill = { id: 'm', manual: true, active: true, cadence: 'monthly', monthly: 800, value: 800, accountId: 'loan' };
  const both = cashRunway({ meta, transactions, recurring: { ...empty, items: [bill] }, currency: 'EUR', today });
  assert.deepEqual([both.monthly, both.loans], [1800, undefined]);
  // One of the same amount on the bank may be it or may be rent: named, neither counted twice nor dropped.
  const rentBill = { ...bill, accountId: 'a', name: 'Rent', next: '2026-10-25', amount: '800.00', currency: 'EUR' };
  const unsure = cashForecast({
    meta,
    transactions,
    recurring: { ...empty, items: [rentBill] },
    currency: 'EUR',
    today,
    days: 30,
  });
  assert.deepEqual([unsure.loans, unsure.loansUnknown.map(l => l.name)], [[], ['Home loan']]);
  // The bank's side a little different (a fee on top, or booked days earlier) is spending: not added again.
  const withFee = transactions.map(t =>
    t.description === 'TO LOAN' ? { ...t, kind: 'Expense', category: 'Housing', amount: '801.50' } : t,
  );
  const fee = cashRunway({ meta, transactions: withFee, recurring: empty, currency: 'EUR', today });
  assert.deepEqual([fee.monthly, fee.loans], [1801.5, undefined]);
  // A bank transfer close but not equal (a fee on top): left the cash, but not provably this repayment, so named.
  const roughly = transactions.map(t => (t.description === 'TO LOAN' ? { ...t, amount: '801.50' } : t));
  const rough = cashForecast({ meta, transactions: roughly, recurring: empty, currency: 'EUR', today, days: 30 });
  assert.deepEqual([rough.loans, rough.loansUnknown.map(l => l.name)], [[], ['Home loan']]);
  // A loan kept by hand with nothing seen arriving is most likely paid as bank spending: not added on top.
  const terms = {
    ...loan,
    loan: { annualRate: 0, originalPrincipal: '12000.00', startDate: '2026-01-20', termMonths: 12 },
  };
  const paidAsSpending = [
    ...months.map(m => row(`${m}-08`, 'SHOP', '1000.00')),
    ...months.map(m => row(`${m}-20`, 'LOAN PAYMENT', '1000.00')),
  ];
  const kept = cashRunway({
    meta: { accounts: [account({ amount: '6000.00' }), terms] },
    transactions: paidAsSpending,
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.deepEqual([kept.monthly, kept.loans], [2000, undefined]);
});

test('one bank payment never proves two loans, and the runway names a loan it can’t measure', () => {
  const loanA = account({ id: 'la', name: 'Loan A', kind: 'Debt', amount: '1000.00', loan: { annualRate: 3 } });
  const loanB = account({ id: 'lb', name: 'Loan B', kind: 'Debt', amount: '1000.00', loan: { annualRate: 3 } });
  const recent = months.slice(-3);
  const into = id =>
    recent.map(m => ({ ...row(`${m}-15`, 'FROM BANK', '100.00', 'Transfer', 'Internal transfer'), accountId: id }));
  const out = recent.map(m => row(`${m}-15`, 'TO LOAN', '100.00', 'Transfer', 'Internal transfer'));
  const spending = months.map(m => row(`${m}-08`, 'SHOP', '100.00'));
  const meta = { accounts: [account({ amount: '1000.00' }), loanA, loanB] };
  // One bank row a month for two loans' repayments: which loan it paid can't be told, whatever order they come in.
  for (const order of [meta, { accounts: [...meta.accounts].reverse() }]) {
    const shared = cashForecast({
      meta: order,
      transactions: [...spending, ...out, ...into('la'), ...into('lb')],
      recurring: empty,
      currency: 'EUR',
      today,
      days: 30,
    });
    assert.deepEqual(shared.loans, []);
    assert.deepEqual(shared.loansUnknown.map(l => l.name).sort(), ['Loan A', 'Loan B']);
  }
  // Two bank rows each month: each loan has its own, but which account paid which isn't learned from them.
  const two = cashForecast({
    meta,
    transactions: [...spending, ...out, ...out.map(t => ({ ...t, id: `${t.id}-2` })), ...into('la'), ...into('lb')],
    recurring: empty,
    currency: 'EUR',
    today,
    days: 30,
  });
  assert.deepEqual(two.loans.map(l => [l.name, l.payer]).sort(), [
    ['Loan A', null],
    ['Loan B', null],
  ]);
  // A bank transfer near each repayment but not equal: the forecast and the runway both name the loan.
  const rough = [...spending, ...out.map(t => ({ ...t, amount: '101.00' })), ...into('la')];
  const one = { accounts: [account({ amount: '1000.00' }), loanA] };
  const forecast = cashForecast({ meta: one, transactions: rough, recurring: empty, currency: 'EUR', today, days: 30 });
  const runway = cashRunway({ meta: one, transactions: rough, recurring: empty, currency: 'EUR', today });
  assert.deepEqual(
    forecast.loansUnknown.map(l => l.name),
    ['Loan A'],
  );
  assert.deepEqual(
    runway.loansUnknown.map(l => l.name),
    ['Loan A'],
  );
  assert.equal(runway.loans, undefined);
});

test('what reaches the lowest point: each part up to that day and everyday spending add up to it, named in order', () => {
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '600.00'));
  const bill = (id, name, next, value) => ({
    id,
    name,
    cadence: 'monthly',
    next,
    value,
    amount: value.toFixed(2),
    currency: 'EUR',
    active: true,
  });
  const recurring = {
    monthly: 1100,
    items: [bill('r', 'Rent', '2026-10-15', 900), bill('p', 'Phone', '2026-10-12', 200)],
  };
  const r = cashForecast({ meta: { accounts: [account()] }, transactions, recurring, currency: 'EUR', today });
  const { parts, everyday, items } = r.toLowest;
  const sum = r.start + Object.values(parts).reduce((s, v) => s + v, 0) + everyday;
  assert.ok(Math.abs(sum - r.lowest.balance) < 0.01, `${sum} vs ${r.lowest.balance}`);
  assert.equal(parts.bills, -1100);
  assert.ok(everyday <= 0);
  // Only what happens by the lowest day, in date order.
  assert.deepEqual(
    items.filter(i => i.date <= r.lowest.date).map(i => [i.name, i.part, i.amount]),
    items.map(i => [i.name, i.part, i.amount]),
  );
  assert.deepEqual(
    items.slice(0, 2).map(i => i.name),
    ['Phone', 'Rent'],
  );
});

test('until the next steady income: what is held, spoken for and left; unsure income named, never counted', () => {
  const invoices = ['600.00', '700.00', '560.00', '650.00', '780.00'];
  const transactions = [
    ...months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
    ...months.map((m, i) => row(`${m}-15`, 'CLIENT WORK', invoices[i], 'Income', 'Other income')),
    ...months.map(m => row(`${m}-08`, 'SHOP', '1000.00')),
  ];
  const meta = {
    accounts: [
      account({ reserve: '200.00' }),
      account({ id: 'd', name: 'Deposit', amount: '5000.00', lockedUntil: 2026, availableOn: '2026-10-20' }),
      account({ id: 'y', name: 'Year only', amount: '900.00', lockedUntil: 2027 }),
    ],
  };
  const rent = {
    id: 'r',
    name: 'Rent',
    cadence: 'monthly',
    next: '2026-10-12',
    value: 800,
    amount: '800.00',
    currency: 'EUR',
    active: true,
    accountId: 'a',
  };
  const r = cashForecast({ meta, transactions, recurring: { monthly: 800, items: [rent] }, currency: 'EUR', today });
  const u = r.usable;
  assert.equal(u.until, '2026-10-25');
  assert.equal(u.days, 15);
  assert.deepEqual(u.income, { date: '2026-10-25', name: 'Acme Pay', amount: 2000 });
  assert.equal(u.held, 1000);
  assert.equal(u.setAside, 200);
  assert.equal(u.committed, 800);
  assert.equal(u.freed, 5000);
  assert.equal(u.moves, 0);
  // Everyday spending up to the day before the salary: on its day the salary pays for it.
  assert.equal(u.everyday, Math.round((200 / 30.44) * 14 * 100) / 100);
  assert.equal(u.free, Math.round((1000 + 5000 - 800 - u.everyday - 200) * 100) / 100);
  // Rent leaves on the 12th and everyday spending goes on until the deposit frees on the 20th: the day before is
  // tighter than the end.
  assert.equal(u.tight.date, '2026-10-19');
  assert.ok(u.tight.left < 0);
  // The invoices vary too much to rely on: named, and the free amount doesn't count them.
  assert.deepEqual(
    u.unsure.map(i => [i.date, i.name]),
    [['2026-10-15', 'Client Work']],
  );
  assert.deepEqual(u.locked, [{ name: 'Year only', amount: 900, year: 2027 }]);

  // Confirmed by the person, the invoices become the next reliable income.
  const confirmed = cashForecast({
    meta,
    transactions,
    recurring: { monthly: 800, items: [rent] },
    corrections: {
      edits: Object.fromEntries(
        cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today })
          .income.filter(i => i.name === 'Client Work')
          .map(i => [i.id, { status: 'confirmed' }]),
      ),
    },
    currency: 'EUR',
    today,
  });
  assert.equal(confirmed.usable.until, '2026-10-15');
  assert.equal(confirmed.usable.freed, 0, 'the deposit frees after that day');
  assert.deepEqual(confirmed.usable.unsure, []);

  // No steady income in these weeks: counted to their end, all income named as unsure.
  const none = cashForecast({
    meta,
    transactions: transactions.filter(t => t.description !== 'ACME PAY'),
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.equal(none.usable.income, null);
  assert.equal(none.usable.until, none.end.date);
  assert.equal(none.usable.unsure.length, 1);
});

test('credit left on a card with a limit is named, at its share, and never counted as free', () => {
  const transactions = months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary'));
  const card = extra => account({ kind: 'Debt', name: 'Card', ...extra });
  const meta = {
    accounts: [
      account(),
      card({ id: 'c', amount: '400.00', creditLimit: '1500.00' }),
      card({ id: 'h', name: 'Shared card', amount: '200.00', creditLimit: '1000.00', share: 50 }),
      card({ id: 'n', name: 'No limit', amount: '100.00' }),
      card({ id: 'u', name: 'Unread', amount: '0.00', creditLimit: '500.00', balanceUnknown: true }),
      card({ id: 'k', name: 'In credit', amount: '-50.00', creditLimit: '300.00' }),
    ],
  };
  const r = cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today });
  assert.deepEqual(r.usable.credit, [
    { name: 'Card', available: 1100 },
    { name: 'Shared card', available: 400 },
    { name: 'Unread', available: null },
    { name: 'In credit', available: 300 },
  ]);
  const without = cashForecast({
    meta: { accounts: [account()] },
    transactions,
    recurring: empty,
    currency: 'EUR',
    today,
  });
  assert.equal(r.usable.free, without.usable.free, 'credit never adds to what is free');
  assert.equal(without.usable.credit, undefined);
});

test('a steady income already late is named, and the next one on time sets the day', () => {
  // Paid on the 5th each month; on the 10th October's hasn't come.
  const transactions = months.map(m => row(`${m}-05`, 'ACME PAY', '2000.00', 'Income', 'Salary'));
  const r = cashForecast({ meta: { accounts: [account()] }, transactions, recurring: empty, currency: 'EUR', today });
  assert.equal(r.usable.until, '2026-11-05');
  assert.deepEqual(
    r.usable.unsure.map(i => [i.date, i.name]),
    [[today, 'Acme Pay']],
  );
});

test('pay days: the main steady pay and when the next is due; none on income that is not regular', () => {
  const meta = { accounts: [account()] };
  const transactions = [
    ...months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
    ...months.map(m => row(`${m}-03`, 'SIDE GIG', '100.00', 'Income', 'Other income')),
    row('2026-09-20', 'WINDFALL', '50000.00', 'Income', 'Other income'),
  ];
  const pay = payDays({ meta, transactions, currency: 'EUR', today });
  assert.equal(pay.name, 'Acme Pay');
  assert.deepEqual(
    pay.dates,
    months.map(m => `${m}-25`),
  );
  assert.equal(pay.next, '2026-10-25');

  // Amounts that swing aren't relied on, so no pay period is offered.
  const swinging = ['900.00', '2400.00', '1300.00', '3100.00', '700.00'];
  const uneven = months.map((m, i) => row(`${m}-25`, 'ACME PAY', swinging[i], 'Income', 'Salary'));
  assert.equal(payDays({ meta, transactions: uneven, currency: 'EUR', today }), null);
  assert.equal(payDays({ meta, transactions: [], currency: 'EUR', today }), null);
});

test('pay days: an account at half share still dates the pay; one with no exchange rate is left out', () => {
  const shared = account({ share: 50 });
  const pay = payDays({
    meta: { accounts: [shared] },
    transactions: months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
    currency: 'EUR',
    today,
  });
  assert.equal(pay?.next, '2026-10-25');
  assert.equal(
    payDays({
      meta: { accounts: [account()] },
      transactions: months.map(m => row(`${m}-25`, 'ACME PAY', '2000.00', 'Income', 'Salary')),
      currency: 'GBP',
      rates: null,
      today,
    }),
    null,
  );
});

test('a repayment the card shows a day after the bank is one payment', async () => {
  const card = account({ id: 'c', name: 'Card', kind: 'Debt', amount: '900.00' });
  const side = (accountId, date) => ({
    ...row(date, 'Card repayment', '300.00', 'Transfer', 'Card repayment'),
    accountId,
  });
  const { cards } = cardRepayments({
    meta: { accounts: [account(), card] },
    transactions: [side('a', '2026-08-05'), side('c', '2026-08-06'), side('a', '2026-09-05'), side('c', '2026-09-06')],
    currency: 'EUR',
    today,
    until: '2026-11-30',
  });
  assert.deepEqual([cards[0].pays, cards[0].due[0].amount], ['balance', 900]);
});

test('cash that isn’t known is never forecast as zero: no day it runs short, nothing free to spend', () => {
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '3044.00'));
  const other = extra => account({ id: 'b', name: 'Other', ...extra });
  const ask = (accounts, more = {}) =>
    cashForecast({ meta: { accounts }, transactions, recurring: empty, currency: 'EUR', today, ...more });
  const known = ask([account()]);
  assert.ok(known.firstNegative && known.usable);
  assert.deepEqual(known.lacks, { now: false, later: false, flows: false });
  assert.equal(ask([account({ amount: '0.00' })]).firstNegative.date, '2026-10-11', 'a real zero is a balance');

  assert.equal(ask([account({ amount: '0.00', balanceUnknown: true })]), null, 'nothing known: no forecast');
  const unread = other({ amount: '0.00', balanceUnknown: true });
  const unrated = other({ currency: 'USD', fx: '1' });
  const opening = { ...unread, availableOn: '2026-10-20' };
  for (const [accounts, more, lacks] of [
    [[account({ reserve: '500.00' }), unread], {}, { now: true, later: false, flows: false }],
    [[account({ currency: 'GBP' }), unrated], { currency: 'GBP' }, { now: true, later: false, flows: false }],
    [[account(), opening], {}, { now: false, later: true, flows: false }],
  ]) {
    const part = ask(accounts, more);
    assert.deepEqual(part.lacks, lacks);
    assert.equal(part.start, 1000, 'what is known is still told');
    assert.deepEqual([part.firstNegative, part.belowReserve ?? null, part.usable], [null, null, null]);
    assert.deepEqual([...part.unknown, ...part.left], ['Other']);
  }
});

test('money ahead with no exchange rate leaves the forecast and the runway unknown, only where it touches cash', () => {
  const rates = { EUR: '1', GBP: '0.8' };
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '3044.00'));
  const broker = account({ id: 'x', name: 'Broker', kind: 'Investments', currency: 'USD' });
  const second = account({ id: 'b', name: 'Second' });
  const input = { meta: { accounts: [account(), second, broker] }, transactions, recurring: empty, currency: 'GBP' };
  const ask = more => {
    const all = { ...input, rates, today, ...more };
    return { forecast: cashForecast(all), runway: cashRunway(all) };
  };
  const known = ask({});
  assert.deepEqual(
    [known.forecast.partial, known.runway.lacks.spending],
    [false, false],
    'a broker alone changes nothing',
  );
  assert.ok(known.forecast.firstNegative && known.forecast.usable);

  const transfer = (from, to, date) => ({ id: 't', from, to, date, amount: '500.00', note: '' });
  const abroad = { ...row('2026-09-20', 'SHOP', '900.00'), accountId: 'x' };
  // Usual spending is learned from six months, so a payment missing from any of them counts.
  const older = { ...abroad, date: '2026-05-10' };
  const bill = start => ({ id: 'm', name: 'Permit', category: 'Other', cadence: 'yearly', amount: '90.00', start });
  const billed = start =>
    applyEdits({ items: [] }, { manual: [{ ...bill(start), currency: 'USD' }] }, { currency: 'GBP', rates, today });
  for (const [more, spending] of [
    [{ recurring: billed('2026-10-20') }, true],
    [{ transactions: [...transactions, abroad] }, true],
    [{ transactions: [...transactions, older] }, true],
    [{ planned: [transfer('x', 'a', '2026-10-12')] }, false],
  ]) {
    const { forecast, runway } = ask(more);
    assert.equal(forecast.lacks.flows, true);
    assert.deepEqual([forecast.partial, forecast.firstNegative, forecast.usable], [true, null, null]);
    assert.equal(runway.lacks.spending, spending);
  }
  assert.equal(ask({ planned: [transfer('x', 'a', '2027-03-01')] }).forecast.partial, false, 'past these weeks');
  assert.equal(ask({ recurring: billed('2027-03-01') }).forecast.partial, false, 'a bill due past these weeks');
  for (const aside of [{ date: '2025-12-10' }, { reviewed: 'oneoff' }]) {
    const { forecast, runway } = ask({ transactions: [...transactions, { ...older, ...aside }] });
    assert.deepEqual([forecast.partial, runway.lacks.spending], [false, false], 'never part of usual spending');
  }
});

test('an overdrawn account starts the forecast below zero, and its overdraft is no card to repay', () => {
  const overdrawn = account({ amount: '0.00' });
  const overdraft = account({
    id: 'o',
    name: 'Bank overdraft',
    kind: 'Debt',
    type: 'overdraft',
    overdraftOf: 'a',
    amount: '200.00',
  });
  const savings = account({ id: 's', name: 'Savings', amount: '500.00' });
  const transactions = months.map(m => row(`${m}-08`, 'SHOP', '304.40'));
  const meta = { accounts: [overdrawn, overdraft, savings] };
  const given = { meta, transactions, recurring: empty, currency: 'EUR', today };
  const r = cashForecast(given);
  assert.equal(r.start, 300);
  assert.equal(r.accounts.find(a => a.id === 'a').start, -200);
  assert.ok(!JSON.stringify(r).includes('overdraft'), 'not a card, and not a debt without a repayment plan');
  assert.equal(cashRunway(given).cash, 300);
});
