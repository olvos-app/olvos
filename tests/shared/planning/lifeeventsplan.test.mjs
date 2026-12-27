// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Life events as a plan reads them: costs by year and month, and the years saving pauses.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lifeEventsByMonth, lifeEventsForPlan } from '../../../shared/planning/lifeevents.mjs';

const same = amount => amount;

test('life events become dated costs and paused ages from this year on', () => {
  const { events, pauses } = lifeEventsForPlan(
    [
      { name: 'A home', kind: 'once', year: 2027, years: 1, amount: 60000, currency: 'EUR' },
      { name: 'A child', kind: 'monthly', year: 2025, years: 3, amount: 500, currency: 'EUR' },
      { name: 'Career break', kind: 'pause', year: 2026, years: 2, amount: 0 },
      { name: 'Career break again', kind: 'pause', year: 2027, years: 1, amount: 0 },
    ],
    { age: 40, thisYear: 2026, convert: same },
  );
  assert.deepEqual(events, [
    { name: 'A home', age: 41, cost: 60000 },
    // 2025 has passed; 2026 and 2027 remain, twelve months each.
    { name: 'A child', age: 40, cost: 6000 },
    { name: 'A child', age: 41, cost: 6000 },
  ]);
  assert.deepEqual(pauses, [40, 41], 'overlapping pauses count once');
});

test('an amount that cannot be converted is left out rather than guessed', () => {
  const { events } = lifeEventsForPlan(
    [{ name: 'A home', kind: 'once', year: 2030, years: 1, amount: 1000, currency: 'JPY' }],
    {
      age: 40,
      thisYear: 2026,
      convert: () => null,
    },
  );
  assert.deepEqual(events, []);
});

test('life events month by month for the next year: a one-off in its first month, spending and pauses in every month', () => {
  // Today is in November 2026: the window is December 2026 to November 2027.
  const result = lifeEventsByMonth(
    [
      { name: 'A home', kind: 'once', year: 2027, years: 1, amount: 60000, currency: 'EUR' },
      { name: 'A child', kind: 'monthly', year: 2027, years: 18, amount: 500, currency: 'EUR' },
      { name: 'Year off', kind: 'pause', year: 2026, years: 1, amount: 0 },
      { name: 'Later', kind: 'once', year: 2030, years: 1, amount: 1000, currency: 'EUR' },
    ],
    { today: '2026-11-11', convert: same },
  );
  assert.equal(result.costs[0], 0, 'December 2026: nothing to pay');
  assert.equal(result.costs[1], 60500, 'January 2027: the home and the first month of the child');
  assert.equal(result.costs[11], 500);
  assert.deepEqual(
    result.paused.map((p, i) => (p ? i : null)).filter(i => i !== null),
    [0],
    'only December 2026 is in the paused year',
  );
  assert.deepEqual(result.names, ['A home', 'A child', 'Year off'], 'events outside the window are left out');
  const thisYear = lifeEventsByMonth(
    [{ name: 'Car', kind: 'once', year: 2026, years: 1, amount: 9000, currency: 'EUR' }],
    {
      today: '2026-11-11',
      convert: same,
    },
  );
  assert.equal(thisYear.costs[0], 9000, "this year's one-off lands next month");
});
