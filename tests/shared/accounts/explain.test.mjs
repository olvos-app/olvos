// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a headline figure is made of: its parts add up to the figure, and what is left out is named with why.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { flowParts, netWorthParts, usualParts } from '../../../shared/app/explain.mjs';
import { metrics } from '../../../shared/core/domain.mjs';

const account = (id, kind, amount, extra = {}) => ({
  id,
  name: id,
  institution: '',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf: '2026-12-01',
  fxDate: '2026-12-01',
  ...extra,
});
const rates = { EUR: '1', USD: '2' };
// Reporting in EUR: a USD amount is worth half (one EUR buys two USD).
const convert = (amount, currency) => (currency in rates ? Number(amount) / Number(rates[currency]) : null);

test('net worth: each counted account at your share, debts taken off, and the parts add up to the total', () => {
  const accounts = [
    account('everyday', 'Cash', '1000.00', {
      source: { providerId: 'bank', connectionId: 'c', externalAccountId: 'x', asOf: '2026-12-08' },
      asOf: '2026-12-08',
    }),
    account('joint', 'Cash', '500.00', { share: 50 }),
    account('abroad', 'Cash', '300.00', { currency: 'USD' }),
    account('card', 'Debt', '200.00'),
    account('gone', 'Cash', '9.00', { status: 'hidden' }),
    account('closed', 'Cash', '9.00', { status: 'archived', archivedOn: '2026-01-01' }),
    account('unread', 'Cash', '0.00', { balanceUnknown: true }),
    account('nowhere', 'Cash', '9.00', { currency: 'GBP' }),
  ];
  const { total, parts, left } = netWorthParts(accounts, convert, { currency: 'EUR', today: '2026-12-09' });
  assert.deepEqual(
    parts.map(p => [p.id, p.value, p.share, p.converted]),
    [
      ['everyday', 1000, 100, false],
      ['joint', 250, 50, false],
      ['abroad', 150, 100, true],
      ['card', -200, 100, false],
    ],
  );
  assert.equal(total, 1200);
  // The parts add up to the figure: Overview's total reads the same accounts through the same conversion.
  assert.equal(
    total,
    parts.reduce((sum, part) => sum + part.value, 0),
  );
  assert.deepEqual(
    left.map(l => [l.id, l.reason]),
    [
      ['gone', 'hidden'],
      ['closed', 'archived'],
      ['unread', 'unknown'],
      ['nowhere', 'noRate'],
    ],
  );
});

test('net worth: a value typed by hand is old after three months, a source after a week without a sync', () => {
  const synced = { providerId: 'bank', connectionId: 'c', externalAccountId: 'x', asOf: '2026-11-20' };
  const manual = { providerId: 'manual', connectionId: 'm', externalAccountId: 'y', asOf: '2026-12-05' };
  const { parts } = netWorthParts(
    [
      account('house', 'Property', '300000', { asOf: '2026-10-01' }),
      account('old house', 'Property', '300000', { asOf: '2026-08-01' }),
      account('bank', 'Cash', '10.00', { source: synced, asOf: '2026-12-05' }),
      account('stale bank', 'Cash', '10.00', { source: synced, asOf: '2026-11-20' }),
      // Holdings added by hand live in a source of their own; nothing outside reports them, so they are typed by hand.
      // Their prices are fetched again by the app, so a week without a refresh is old, as for a source.
      account('funds by hand', 'Investments', '10.00', { source: manual, asOf: '2026-12-05' }),
      account('stale funds by hand', 'Investments', '10.00', { source: manual, asOf: '2026-11-25' }),
    ],
    convert,
    { currency: 'EUR', today: '2026-12-09' },
  );
  assert.deepEqual(
    parts.map(p => [p.id, p.basis, p.old]),
    [
      ['house', 'hand', false],
      ['old house', 'hand', true],
      ['bank', 'source', false],
      ['stale bank', 'source', true],
      ['funds by hand', 'hand', false],
      ['stale funds by hand', 'hand', true],
    ],
  );
});

test('money in and out: account by account at your share, adding up to the totals, with what stays out', () => {
  const accounts = [
    account('everyday', 'Cash', '0'),
    account('joint', 'Cash', '0', { share: 50 }),
    account('usd', 'Cash', '0', { currency: 'USD' }),
  ];
  const row = (id, accountId, date, kind, amount, extra = {}) => ({
    id,
    accountId,
    date,
    kind,
    amount,
    description: id,
    category: kind === 'Income' ? 'Salary' : 'Groceries',
    ...extra,
  });
  const transactions = [
    row('pay', 'everyday', '2026-11-25', 'Income', '2000.00'),
    row('shop', 'everyday', '2026-11-26', 'Expense', '120.00'),
    row('move', 'everyday', '2026-11-27', 'Transfer', '500.00'),
    row('later', 'everyday', '2026-11-28', 'Expense', '30.00', { pending: true }),
    row('rent', 'joint', '2026-11-03', 'Expense', '1000.00'),
    // A refund on the joint account for a purchase on the whole one: counted whole, as less spending.
    row('back', 'joint', '2026-11-29', 'Expense', '20.00', { refundOf: 'shop' }),
    row('trip', 'usd', '2026-11-10', 'Expense', '100.00'),
  ];
  const period = { start: '2026-11-01', end: '2026-11-30' };
  const options = { currency: 'EUR', rates };
  const whole = metrics({ accounts, transactions }, period, { ...options, leaveOut: true });
  const { parts, left } = flowParts({ accounts, transactions }, period, options, {
    everyday: { first: '2026-01-01' },
    joint: { first: '2026-11-03' },
    usd: { first: '2026-11-10' },
  });
  const sum = key => parts.reduce((total, part) => total + part[key], 0);
  assert.equal(sum('income'), whole.income);
  assert.equal(sum('spending'), whole.spending);
  assert.equal(sum('kept'), whole.saved);
  assert.deepEqual(
    parts.map(p => [p.id, p.income, p.spending, p.share, p.converted, p.rows, p.from]),
    [
      ['everyday', 2000, 120, 100, false, 2, null],
      ['joint', 0, 480, 50, false, 2, '2026-11-03'],
      ['usd', 0, 50, 100, true, 1, '2026-11-10'],
    ],
  );
  assert.deepEqual(left, { transfers: 1, pending: 1 });
});

test('money in and out: a payment without an exchange rate is counted on its account, never guessed', () => {
  const accounts = [account('odd', 'Cash', '0', { currency: 'GBP' })];
  const transactions = [
    {
      id: 'a',
      accountId: 'odd',
      date: '2026-11-02',
      kind: 'Expense',
      amount: '5.00',
      description: 'a',
      category: 'Groceries',
    },
  ];
  const { parts } = flowParts(
    { accounts, transactions },
    { start: '2026-11-01', end: '2026-11-30' },
    // Reported in dollars: the pound has no rate (euros alone fall back to an account's own rate).
    { currency: 'USD', rates },
  );
  assert.deepEqual(
    parts.map(p => [p.id, p.spending, p.unconverted]),
    [['odd', 0, 1]],
  );
});

test('money in and out: all time is never partial, and only rows the page counts are named as left out', () => {
  const accounts = [
    account('everyday', 'Cash', '0'),
    account('gone', 'Cash', '0', { status: 'hidden' }),
    account('usd', 'Cash', '0', { currency: 'USD' }),
  ];
  const row = (id, accountId, kind, extra = {}) => ({
    id,
    accountId,
    date: '2026-11-05',
    kind,
    amount: '10.00',
    description: id,
    category: 'Groceries',
    ...extra,
  });
  const transactions = [
    row('shop', 'everyday', 'Expense'),
    row('waiting', 'everyday', 'Expense', { pending: true }),
    // A pending move between accounts is never shown beside the totals: not named here either.
    row('moving', 'everyday', 'Transfer', { pending: true }),
    row('hidden move', 'gone', 'Transfer'),
    row('hidden wait', 'gone', 'Expense', { pending: true }),
    // Money put into investments in a currency with no rate: unknown, named on its account.
    row('invest', 'usd', 'Contribution'),
  ];
  const { parts, left } = flowParts(
    { accounts, transactions },
    { start: '', end: '' },
    { currency: 'GBP', rates: { GBP: '1', EUR: '1' } },
    { everyday: { first: '2026-11-05' }, usd: { first: '2026-11-05' } },
  );
  assert.deepEqual(left, { transfers: 0, pending: 1 });
  assert.deepEqual(
    parts.map(p => [p.id, p.from, p.unconverted]),
    [
      ['everyday', null, 0],
      ['usd', null, 1],
    ],
  );
});

test('usual month: each account averages the same months the page does, adding up to the page’s usual', () => {
  const accounts = [account('everyday', 'Cash', '0'), account('joint', 'Cash', '0', { share: 50 })];
  const row = (id, accountId, date, kind, amount) => ({
    id,
    accountId,
    date,
    kind,
    amount,
    description: id,
    category: kind === 'Income' ? 'Salary' : 'Groceries',
  });
  const transactions = [
    row('p7', 'everyday', '2026-07-25', 'Income', '2000.00'),
    row('s7', 'everyday', '2026-07-10', 'Expense', '300.00'),
    row('r7', 'joint', '2026-07-03', 'Expense', '1000.00'),
    row('p8', 'everyday', '2026-08-25', 'Income', '2100.00'),
    row('s8', 'everyday', '2026-08-10', 'Expense', '600.00'),
    // September: nothing on the joint account, which counts as nothing that month.
    row('p9', 'everyday', '2026-09-25', 'Income', '2200.00'),
    row('s9', 'everyday', '2026-09-10', 'Expense', '900.00'),
  ];
  const months = ['2026-07', '2026-08', '2026-09'];
  const options = { currency: 'EUR', rates };
  const range = month => ({ start: `${month}-01`, end: `${month}-${month === '2026-09' ? 30 : 31}` });
  const usual = usualParts(months, month => flowParts({ accounts, transactions }, range(month), options));
  const page = months.map(m => metrics({ accounts, transactions }, range(m), { ...options, leaveOut: true }));
  const average = key => page.reduce((s, m) => s + m[key], 0) / months.length;
  const sum = key => usual.reduce((s, u) => s + u[key], 0);
  assert.ok(Math.abs(sum('income') - average('income')) < 1e-9);
  assert.ok(Math.abs(sum('spending') - average('spending')) < 1e-9);
  assert.ok(Math.abs(sum('kept') - average('saved')) < 1e-9);
  assert.deepEqual(
    usual.map(u => [u.id, u.income, u.spending]),
    [
      ['everyday', 2100, 600],
      ['joint', 0, 500 / 3],
    ],
  );
});

test('net worth: a balance read today isn’t old because nothing moved on it; a dated snapshot ages from its day', () => {
  const source = { providerId: 'bank', connectionId: 'c', externalAccountId: 'x' };
  const { parts } = netWorthParts(
    [
      account('quiet', 'Cash', '10.00', {
        source: { ...source, syncedAt: '2026-12-08T10:00:00Z' },
        asOf: '2026-10-01',
      }),
      account('unread', 'Cash', '10.00', {
        source: { ...source, syncedAt: '2026-11-20T10:00:00Z' },
        asOf: '2026-10-01',
      }),
      account('snapshot', 'Cash', '10.00', { source, asOf: '2026-11-20' }),
    ],
    convert,
    { currency: 'EUR', today: '2026-12-09' },
  );
  assert.deepEqual(
    parts.map(p => p.stale),
    [null, { kind: 'refresh', date: '2026-11-20' }, { kind: 'refresh', date: '2026-11-20' }],
  );
});
