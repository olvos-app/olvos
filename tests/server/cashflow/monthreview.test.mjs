// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly review: what a month shows, the record it keeps, and how later changes show.
// Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createMonthReview,
  MONTH_REVIEWS_KEY,
  monthDigest,
  unusualCategories,
  validateMonthReviews,
} from '../../../server/cashflow/monthreview.mjs';
import { localDate, monthEnd } from '../../../shared/core/period.mjs';
import { withStore } from '../../lib/store.mjs';

const NOW = '2026-10-20T12:00:00.000Z';
const row = (id, date, amount, kind = 'Expense', category = 'Groceries') => ({
  id,
  accountId: 'a',
  date,
  amount,
  kind,
  category,
});

/** A month source over a list that tests change, with a rate per currency so amounts differ by currency. */
function world() {
  const state = {
    rows: [
      row('1', '2026-09-03', '100.00'),
      row('2', '2026-09-10', '40.00', 'Expense', 'Uncategorized'),
      row('3', '2026-09-25', '2000.00', 'Income', 'Salary'),
    ],
    issues: [
      {
        id: 'sources:stale',
        area: 'sources',
        severity: 'attention',
        title: 'A source is out of date',
        detail: 'Synthetic',
        affected: [],
        action: { label: 'Open sources', route: '#/sources' },
      },
      {
        id: 'fx:old',
        area: 'fx',
        severity: 'info',
        title: 'An old rate',
        detail: 'Synthetic',
        affected: [],
        action: { label: 'Review', route: '#/assets' },
      },
    ],
    asked: [],
  };
  const rate = { EUR: 1, USD: 2 };
  state.rate = rate;
  const month = (month, currency) => {
    state.asked.push(`${month} ${currency}`);
    const rows = state.rows.filter(t => t.date.startsWith(month));
    const sum = kind => rows.filter(t => t.kind === kind).reduce((s, t) => s + Number(t.amount), 0) * rate[currency];
    return {
      figures: {
        income: sum('Income'),
        spending: sum('Expense'),
        saved: sum('Income') - sum('Expense'),
        count: rows.length,
      },
      uncategorized: rows.filter(t => t.category === 'Uncategorized').length,
      rows,
    };
  };
  return { state, month, health: () => ({ issues: state.issues }) };
}

/** A review over an empty month source at another moment, for the month's edges. */
const createMonthReviewAt = moment =>
  createMonthReview(
    { cache: { get: () => [], put: () => {} } },
    {
      month: () => ({ figures: { income: 0, spending: 0, saved: 0, count: 0 }, uncategorized: 0, rows: [] }),
      health: () => ({ issues: [] }),
      now: () => new Date(moment),
    },
  );

async function setup(fn) {
  await withStore(async store => {
    const w = world();
    await fn(createMonthReview(store, { month: w.month, health: w.health, now: () => new Date(NOW) }), w.state, store);
  });
}

test('a month before it is reviewed: its figures, what is unsorted, and what the data checks flag', () =>
  setup(async (review, state) => {
    const view = await review.get({ month: '2026-09', currency: 'EUR' });
    assert.equal(view.ended, true);
    assert.deepEqual(view.figures, { income: 2000, spending: 140, saved: 1860, count: 3 });
    assert.equal(view.steps.uncategorized, 1);
    assert.equal(view.steps.attention, 1);
    assert.equal(view.steps.unchecked, 0);
    // A check that couldn't run is counted apart: it is information, not an all-clear.
    state.issues.push({
      id: 'transfers:unavailable',
      area: 'transfers',
      severity: 'info',
      title: 'Check not completed',
      detail: 'Synthetic',
      affected: [],
      action: { label: 'Review transfers', route: '#/cash-flow' },
    });
    const partial = await review.get({ month: '2026-09', currency: 'EUR' });
    assert.deepEqual([partial.steps.attention, partial.steps.unchecked], [1, 1]);
    state.issues.pop();
    assert.deepEqual(
      view.steps.issues.map(i => [i.id, i.severity, i.action.route]),
      [
        ['sources:stale', 'attention', '#/sources'],
        ['fx:old', 'info', '#/assets'],
      ],
    );
    assert.equal(view.record, null);
    assert.equal(view.changed, null);
    assert.deepEqual(view.reviewed, []);
    // The month still running can be looked at and isn't final; one that hasn't started can't.
    const running = await review.get({ currency: 'EUR' });
    assert.deepEqual([running.month, running.ended], ['2026-10', false]);
    await assert.rejects(review.get({ month: '2026-11' }), /hasn’t started/);
    // The page's own day decides when a day off the server's: a month's first hour further east opens the new month.
    const here = localDate(new Date(NOW));
    const next = new Date(Date.parse(here) + 86_400_000).toISOString().slice(0, 10);
    assert.equal((await review.get({ month: '2026-10', today: next })).ended, false);
    const edge = createMonthReviewAt(new Date(2026, 9, 31, 22, 30));
    assert.equal((await edge.get({ month: '2026-10', today: '2026-11-01' })).ended, true);
    assert.equal((await edge.get({ month: '2026-11', today: '2026-11-01' })).month, '2026-11');
    await assert.rejects(edge.get({ month: '2026-11' }), /hasn’t started/);
    // A day that is nowhere near the server's is not believed.
    await assert.rejects(review.get({ month: '2027-03', today: '2027-03-05' }), /hasn’t started/);
    await assert.rejects(review.get({ month: '2026-11', today: 'tomorrow' }), /hasn’t started/);
    await assert.rejects(review.get({ month: '2026-13' }), /Choose a month/);
    await assert.rejects(review.get({ month: '2026-09', currency: 'XXX' }), /currency/);
  }));

test('reviewed: the record keeps the day, the note and the figures; a later change shows what moved', () =>
  setup(async (review, state, store) => {
    const closed = await review.close({
      month: '2026-09',
      note: '  Synthetic:  all   sorted \n second line ',
      currency: 'EUR',
    });
    assert.deepEqual(closed.record, {
      closedAt: NOW,
      note: 'Synthetic: all sorted \n second line',
      currency: 'EUR',
      figures: { income: 2000, spending: 140, saved: 1860, count: 3 },
    });
    assert.equal(closed.changed, null);
    assert.deepEqual(closed.reviewed, ['2026-09']);
    assert.deepEqual(closed.history, [
      { month: '2026-09', closedAt: NOW, note: 'Synthetic: all sorted \n second line' },
    ]);
    // In another currency the figures are converted; the record is unchanged.
    const dollars = await review.get({ month: '2026-09', currency: 'USD' });
    assert.equal(dollars.figures.spending, 280);
    assert.equal(dollars.changed, null);
    // A recategorised transaction changes what was reviewed but no figure.
    state.rows[1] = { ...state.rows[1], category: 'Dining' };
    const sorted = await review.get({ month: '2026-09', currency: 'EUR' });
    assert.deepEqual(sorted.changed, { currency: 'EUR', transactions: true, figures: [] });
    // A transaction added later moves the figures (was and now), in the review's own currency.
    state.rows.push(row('4', '2026-09-28', '60.00'));
    state.asked.length = 0;
    const moved = await review.get({ month: '2026-09', currency: 'USD' });
    assert.deepEqual(moved.changed, {
      currency: 'EUR',
      transactions: true,
      figures: [
        { id: 'spending', was: 140, now: 200 },
        { id: 'saved', was: 1860, now: 1800 },
        { id: 'count', was: 3, now: 4 },
      ],
    });
    assert.deepEqual(state.asked, ['2026-09 USD', '2026-09 EUR']);
    // The figures can move with no transaction changing, as when an exchange rate is corrected: that shows too.
    await review.close({ month: '2026-09', note: '', currency: 'USD' });
    state.rate.USD = 2.5;
    const rated = await review.get({ month: '2026-09', currency: 'EUR' });
    assert.equal(rated.changed.transactions, false);
    assert.deepEqual(
      rated.changed.figures.find(f => f.id === 'spending'),
      { id: 'spending', was: 400, now: 500 },
    );
    state.rate.USD = 2;
    assert.equal((await review.get({ month: '2026-09', currency: 'EUR' })).changed, null);
    assert.equal((await review.get({ month: '2026-10', currency: 'EUR' })).changed, null);
    // Reviewed again: the record takes the month as it is now.
    const again = await review.close({ month: '2026-09', note: '', currency: 'USD' });
    assert.equal(again.changed, null);
    assert.deepEqual(again.record.figures, { income: 4000, spending: 400, saved: 3600, count: 4 });
    assert.equal(store.cache.get(MONTH_REVIEWS_KEY).length, 1);
    // Taken back: nothing else changes.
    const open = await review.reopen({ month: '2026-09', currency: 'EUR' });
    assert.equal(open.record, null);
    assert.deepEqual(open.reviewed, []);
    assert.equal(state.rows.length, 4);
  }));

test('notes and stored records are checked', () =>
  setup(async (review, _state, store) => {
    await assert.rejects(review.close({ month: '2026-09', note: 'x'.repeat(501) }), /up to 500/);
    await assert.rejects(review.close({ month: '2026-12', note: '' }), /hasn’t started/);
    const good = {
      month: '2026-09',
      closedAt: NOW,
      note: '',
      currency: 'EUR',
      figures: { income: 1, spending: 1, saved: 0, count: 2 },
      digest: 'a'.repeat(64),
    };
    assert.ok(validateMonthReviews([good]));
    for (const bad of [
      { ...good, month: '2026-9' },
      { ...good, closedAt: 'soon' },
      { ...good, currency: 'XXX' },
      { ...good, figures: { income: 1 } },
      { ...good, digest: 'short' },
      { ...good, note: ' padded ' },
    ]) {
      assert.throws(() => validateMonthReviews([bad]), /Invalid month reviews/);
    }
    assert.throws(() => validateMonthReviews([good, good]), /Invalid month reviews/);
    // A damaged store reads as no reviews rather than failing the page.
    store.cache.put(MONTH_REVIEWS_KEY, [{ month: 'nope' }]);
    assert.equal((await review.get({ month: '2026-09' })).record, null);
  }));

test('the digest follows what a review looked at, in any order; the month end is the calendar’s', () => {
  const rows = [row('1', '2026-09-03', '100.00'), row('2', '2026-09-10', '40.00')];
  assert.equal(monthDigest(rows), monthDigest([...rows].reverse()));
  assert.notEqual(monthDigest(rows), monthDigest([rows[0], { ...rows[1], amount: '41.00' }]));
  assert.notEqual(monthDigest(rows), monthDigest([rows[0], { ...rows[1], reviewed: 'oneoff' }]));
  // A refund linked to a payment moves it from income to spending: the digest follows, in any field order.
  assert.notEqual(monthDigest(rows), monthDigest([rows[0], { ...rows[1], refundOf: '1' }]));
  assert.notEqual(
    monthDigest(rows),
    monthDigest([rows[0], { ...rows[1], splits: [{ category: 'Dining', amount: '10.00' }] }]),
  );
  const { id, ...rest } = rows[1];
  assert.equal(monthDigest(rows), monthDigest([rows[0], { ...rest, id }]));
  assert.deepEqual(
    [monthEnd('2026-02'), monthEnd('2028-02'), monthEnd('2026-12')],
    ['2026-02-28', '2028-02-29', '2026-12-31'],
  );
});

test('unusual spending: categories well above their usual, by an amount that matters, biggest jump first', async () => {
  const changes = {
    usual: 2000,
    soFar: false,
    compared: [{ from: '2026-08-01' }, { from: '2026-07-01' }, { from: '2026-06-01' }],
    categories: [
      { name: 'Rent', current: 1000, usual: 1000, change: 0 },
      // Half as much again, and more than a twentieth of all usual spending.
      { name: 'Dining', current: 420, usual: 180, change: 240 },
      // Double, but a small amount against the month: not worth a look.
      { name: 'Coffee', current: 40, usual: 20, change: 20 },
      // A big amount, but not far from usual for it.
      { name: 'Groceries', current: 700, usual: 500, change: 200 },
      // New this month: usual is nothing, so only the size counts.
      { name: 'Travel', current: 900.004, usual: 0, change: 900.004 },
      { name: 'Less', current: 10, usual: 400, change: -390 },
      { name: 'Unknown', current: 500, usual: null, change: null },
      // Refunds outweighed spending before: usual is nothing, never less.
      { name: 'Refunded', current: 300, usual: -200, change: 500 },
    ],
  };
  assert.deepEqual(unusualCategories(changes), [
    { name: 'Travel', current: 900, usual: 0 },
    { name: 'Refunded', current: 300, usual: 0 },
    { name: 'Dining', current: 420, usual: 180 },
  ]);
  // No comparison while the month runs, against a single earlier month, or against the month the records start in.
  assert.deepEqual(unusualCategories({ ...changes, soFar: true }), []);
  assert.deepEqual(unusualCategories({ ...changes, compared: [{ from: '2026-08-01' }] }), []);
  assert.deepEqual(unusualCategories(changes, { since: '2026-06-21' }), []);
  assert.equal(unusualCategories(changes, { since: '2026-06-01' }).length, 3);
  // No history to compare with: nothing is called unusual. At most five are named.
  assert.deepEqual(unusualCategories({ ...changes, usual: null }), []);
  assert.deepEqual(unusualCategories({ ...changes, usual: 0 }), []);
  assert.deepEqual(unusualCategories(null), []);
  const many = {
    usual: 100,
    compared: changes.compared,
    categories: Array.from({ length: 8 }, (_, i) => ({ name: `c${i}`, current: 100 + i, usual: 10, change: 90 + i })),
  };
  assert.deepEqual(
    unusualCategories(many).map(c => c.name),
    ['c7', 'c6', 'c5', 'c4', 'c3'],
  );
  // The review carries what the month source found, on the day it was asked, and none when it says nothing.
  const asked = [];
  const review = createMonthReview(
    { cache: { get: () => [], put: () => {} } },
    {
      month: (month, currency, day) => {
        asked.push(day);
        return {
          figures: { income: 0, spending: 0, saved: 0, count: 0 },
          uncategorized: 0,
          rows: [],
          unusual: [{ name: 'Dining', current: 420, usual: 180 }],
        };
      },
      health: () => ({ issues: [] }),
      now: () => new Date(NOW),
    },
  );
  assert.deepEqual((await review.get({ month: '2026-09', currency: 'EUR', today: '2026-10-21' })).steps.unusual, [
    { name: 'Dining', current: 420, usual: 180 },
  ]);
  assert.deepEqual(asked, ['2026-10-21']);
  assert.deepEqual((await createMonthReviewAt(NOW).get({ month: '2026-09' })).steps.unusual, []);
});
