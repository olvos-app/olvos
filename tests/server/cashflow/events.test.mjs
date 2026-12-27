// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a trip or other event cost: its days and its tag, against an ordinary day before it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createEvents, eventSpending } from '../../../server/cashflow/events.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const EUR = {
  id: 'eur',
  name: 'Everyday',
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  fx: '1',
  fxDate: '2026-10-01',
  amount: '100.00',
  asOf: '2026-10-01',
};
const USD = {
  id: 'usd',
  name: 'Dollar card',
  institution: 'Example Bank',
  kind: 'Debt',
  currency: 'USD',
  fx: '0.9',
  fxDate: '2026-10-01',
  amount: '0.00',
  asOf: '2026-10-01',
};
const HIDDEN = { ...EUR, id: 'hidden', name: 'Old', status: 'hidden' };
const RATES = { EUR: '1', USD: '1.25' };
let n = 0;
const t = (date, category, amount, extra = {}) => ({
  id: `t${n++}`,
  accountId: 'eur',
  date,
  description: category,
  amount,
  kind: 'Expense',
  category,
  ...extra,
});
const trip = { id: 'e1', name: 'Harbour trip', start: '2026-10-10', end: '2026-10-14', accountIds: [] };
const rows = [
  // The three months before: 90 days of ordinary life at 20 a day, up to the day before the trip.
  ...Array.from({ length: 90 }, (_, i) =>
    t(new Date(Date.UTC(2026, 9, 10 - 90 + i)).toISOString().slice(0, 10), 'Groceries', '20.00'),
  ),
  t('2026-09-01', 'Travel', '300.00', { tags: ['harbour trip'] }), // the flight, booked earlier, counted by its tag
  t('2026-10-10', 'Restaurants', '60.00'),
  t('2026-10-11', 'Restaurants', '40.00', { accountId: 'usd' }), // 32 EUR
  t('2026-10-12', 'Shopping', '100.00'),
  t('2026-10-12', 'Shopping', '20.00', { refundOf: 't-earlier' }), // a refund is less spending
  t('2026-10-13', 'Salary', '2000.00', { kind: 'Income' }),
  t('2026-10-13', 'Card repayment', '500.00', { kind: 'Transfer' }),
  t('2026-10-14', 'Groceries', '30.00', { accountId: 'hidden' }), // a hidden account never counts
  t('2026-10-15', 'Restaurants', '80.00'), // the day after
];

test('an event adds up its window and its tag, against the usual day before it', () => {
  const result = eventSpending(trip, rows, [EUR, USD, HIDDEN], { currency: 'EUR', rates: RATES, today: '2026-11-01' });
  assert.equal(result.status, 'past');
  assert.equal(result.days, 5);
  assert.equal(result.span, 5);
  // 60 + 32 + 100 − 20 + 300 (the tagged flight); the refund row still counts as a row.
  assert.equal(Math.round(result.spent * 100) / 100, 60 + 32 + 100 - 20 + 300);
  assert.equal(result.count, 5);
  assert.equal(result.unconverted, 0);
  assert.equal(Math.round(result.usualPerDay * 100) / 100, 20, 'the tagged flight is the trip’s, not usual');
  assert.equal(Math.round(result.perDay * 100) / 100, Math.round((result.spent / 5) * 100) / 100);
  assert.ok(result.ratio > 4 && result.ratio < 5, String(result.ratio));
  assert.deepEqual(
    result.categories.map(c => c.category),
    ['Travel', 'Restaurants', 'Shopping'],
  );
  assert.equal(result.categories.find(c => c.category === 'Shopping').amount, 80);
});

test('chosen accounts narrow the window but not the tag; a running event is measured on its days so far', () => {
  const only = eventSpending({ ...trip, accountIds: ['usd'] }, rows, [EUR, USD], {
    currency: 'EUR',
    rates: RATES,
    today: '2026-11-01',
  });
  assert.equal(Math.round(only.spent * 100) / 100, 32 + 300);
  assert.equal(only.usualPerDay, null, 'no spending on that card before the trip');
  assert.equal(only.ratio, null);
  const running = eventSpending(trip, rows, [EUR, USD], { currency: 'EUR', rates: RATES, today: '2026-10-11' });
  assert.equal(running.status, 'running');
  assert.equal(running.days, 2);
  // Rows dated after "today" would not exist in life; the window still adds up what it holds.
  assert.equal(Math.round(running.spent * 100) / 100, 60 + 32 + 100 - 20 + 300);
  const future = eventSpending({ ...trip, start: '2026-12-01', end: '2026-12-05' }, rows, [EUR, USD], {
    today: '2026-11-01',
  });
  assert.equal(future.status, 'future');
  assert.equal(future.days, 0);
  assert.equal(future.perDay, null);
});

test('a short history averages the days it knows, not three months', () => {
  const recent = rows.filter(row => row.date >= '2026-09-10');
  const result = eventSpending(trip, recent, [EUR, USD], { currency: 'EUR', rates: RATES, today: '2026-11-01' });
  // Thirty known days at 20 (the tagged flight is left out of the usual day).
  assert.equal(Math.round(result.usualPerDay * 100) / 100, 20);
  const none = eventSpending(
    trip,
    rows.filter(row => row.date >= '2026-10-10'),
    [EUR, USD],
    { today: '2026-11-01' },
  );
  assert.equal(none.usualPerDay, null);
});

test('without exchange rates a foreign row is counted as unconverted, never guessed', () => {
  const result = eventSpending(trip, rows, [EUR, USD], {
    currency: 'GBP',
    rates: { GBP: '1', EUR: '1.2' },
    today: '2026-11-01',
  });
  assert.equal(result.unconverted, 1);
  // Each row converts and rounds on its own, as everywhere else: 50 + 83.33 − 16.67 + 250.
  assert.equal(Math.round(result.spent * 100) / 100, 366.66);
});

test('events are saved, listed newest first, renamed and removed, and bad input is refused', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [EUR, USD],
      transactions: rows.filter(row => row.accountId !== 'hidden'),
    });
    const events = createEvents(store, { today: () => '2026-11-01' });
    const saved = events.save({ name: ' Harbour trip ', start: '2026-10-10', end: '2026-10-14' });
    assert.equal(saved.name, 'Harbour trip');
    assert.deepEqual(saved.accountIds, []);
    events.save({ name: 'Moving house', start: '2026-11-20', end: '2026-11-28', accountIds: ['eur'] });
    const listed = events.list({ currency: 'EUR', rates: RATES });
    assert.deepEqual(
      listed.events.map(e => [e.name, e.status]),
      [
        ['Moving house', 'future'],
        ['Harbour trip', 'past'],
      ],
    );
    assert.equal(Math.round(listed.events[1].spent), 472);
    assert.equal(
      events.save({ id: saved.id, name: 'Harbour', start: '2026-10-10', end: '2026-10-14' }).name,
      'Harbour',
    );
    assert.equal(events.list().events.length, 2);
    assert.throws(() => events.save({ name: '', start: '2026-10-10', end: '2026-10-14' }), /name/);
    assert.throws(() => events.save({ name: 'Backwards', start: '2026-10-14', end: '2026-10-10' }), /on or before/);
    assert.throws(() => events.save({ name: 'Long', start: '2025-01-01', end: '2026-06-01' }), /within a year/);
    assert.throws(
      () => events.save({ name: 'Nope', start: '2026-10-10', end: '2026-10-14', accountIds: ['missing'] }),
      /accounts that exist/,
    );
    assert.throws(
      () => events.save({ name: 'moving HOUSE', start: '2026-10-10', end: '2026-10-14' }),
      /already has this name/,
    );
    assert.throws(
      () => events.save({ id: 'ghost', name: 'Ghost', start: '2026-10-10', end: '2026-10-14' }),
      /not found/,
    );
    assert.throws(() => events.list({ currency: 'NOPE' }), /currency/);
    assert.deepEqual(events.remove({ id: saved.id }), { removed: true });
    assert.throws(() => events.remove({ id: saved.id }), /not found/);
    assert.equal(events.list().events.length, 1);
  });
});

test('a split payment without a rate is one payment not counted, not one per part', () => {
  const split = t('2026-10-11', 'Shopping', '30.00', {
    accountId: 'usd',
    splits: [
      { category: 'Shopping', amount: '10.00' },
      { category: 'Groceries', amount: '20.00' },
    ],
  });
  const result = eventSpending(trip, [split], [EUR, USD], {
    currency: 'GBP',
    rates: { GBP: '1', EUR: '1.2' },
    today: '2026-11-01',
  });
  assert.equal(result.unconverted, 1);
  assert.equal(result.perDay, null);
  const usual = eventSpending(
    trip,
    [t('2026-10-01', 'Groceries', '9.00'), { ...split, date: '2026-10-02' }],
    [EUR, USD],
    { currency: 'GBP', rates: { GBP: '1', EUR: '1.2' }, today: '2026-11-01' },
  );
  assert.equal(usual.usualPerDay, null, 'the days before are not known in full');
});
