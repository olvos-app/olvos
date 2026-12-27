// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How closely the plan was followed, month by month, with unknown buys left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMonthlyPlan } from '../../../server/planning/monthlyplan.mjs';
import { monthsBack, planFollowed } from '../../../shared/planning/planfollowed.mjs';
import { withStore } from '../../lib/store.mjs';

const check = (status, due = '100.00') => ({ planned: due, due, actual: status === 'unknown' ? null : due, status });

test('money set aside whose due amount is unknown (no rate) counts as an unknown check, not as nothing due', () => {
  const unknownDue = { planned: null, due: null, actual: null, status: 'unknown' };
  assert.deepEqual(planFollowed({ rows: [check('on-plan')], deposits: unknownDue }), {
    checks: 2,
    followed: 1,
    behind: 0,
    ahead: 0,
    unknown: 1,
  });
  // Nothing due is still no check at all.
  assert.equal(planFollowed({ rows: [check('on-plan')], deposits: check('on-plan', '0.00') }).checks, 1);
});

test('each scheduled buy and the money set aside are one check each; unknown is left out, never guessed', () => {
  const result = planFollowed({
    rows: [check('on-plan'), check('behind'), check('ahead'), check('unknown'), check('on-plan')],
    deposits: check('on-plan'),
  });
  assert.deepEqual(result, { checks: 6, followed: 3, behind: 1, ahead: 1, unknown: 1 });
});

test('nothing due yet is not a check: a line that starts later, or no set-aside', () => {
  assert.deepEqual(
    planFollowed({ rows: [check('on-plan', '0.00'), check('behind')], deposits: check('on-plan', '0.00') }),
    {
      checks: 1,
      followed: 0,
      behind: 1,
      ahead: 0,
      unknown: 0,
    },
  );
  for (const empty of [null, undefined, {}, { rows: [], deposits: null }]) {
    assert.deepEqual(planFollowed(empty), { checks: 0, followed: 0, behind: 0, ahead: 0, unknown: 0 });
  }
});

test('the months before a month, oldest first, across a year’s end', () => {
  assert.deepEqual(monthsBack('2026-02', 4), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthsBack('2026-11', 1), ['2026-11']);
});

test('the server follows the plan month by month, from the month the plan starts', async () => {
  await withStore(store => {
    const buy = (date, amount) => ({
      externalId: `buy-${date}`,
      kind: 'TradeOpen',
      symbol: 'SAMPLE',
      date,
      currency: 'EUR',
      amount,
    });
    const deposit = date => ({ externalId: `in-${date}`, kind: 'Deposit', date, currency: 'EUR', amount: '100.00' });
    const service = createMonthlyPlan(store, {
      today: () => '2026-11-05',
      history: () => ({
        positions: [{ symbol: 'SAMPLE' }],
        // Bought: September as planned, October short, November as planned so far. Set aside: every month but
        // September.
        activities: [
          buy('2026-09-01', '100.00'),
          buy('2026-10-01', '40.00'),
          buy('2026-11-02', '100.00'),
          deposit('2026-10-01'),
          deposit('2026-11-02'),
        ],
        coverage: { activityFrom: '2026-01-01', activityTo: '2026-11-30' },
      }),
    });
    // No plan (an empty one saved, so the sample's isn't shown): nothing to follow.
    store.cache.put('monthlyPlan', { currency: 'EUR', lines: [], log: {} });
    assert.deepEqual(service.followed(), { tolerance: 5, months: [] });
    // A plan that began in September (saving one through the service starts it this month).
    store.cache.put('monthlyPlan', {
      currency: 'EUR',
      log: {},
      lines: [
        {
          id: 'fund',
          name: 'Sample fund',
          symbol: 'SAMPLE',
          accountIds: ['ibkr'],
          startMonth: '2026-09',
          every: 'month',
          day: 1,
          perBuy: 100,
          minTrade: 0,
          reserve: 0,
        },
      ],
    });
    const result = service.followed({ months: 6 });
    assert.equal(result.tolerance, 5);
    assert.deepEqual(
      result.months.map(m => m.month),
      ['2026-09', '2026-10', '2026-11'],
      'no months from before the plan',
    );
    assert.deepEqual(
      result.months.map(m => [m.followed, m.behind]),
      [
        [1, 1],
        [1, 1],
        [2, 0],
      ],
      'two checks a month: the buy and the money set aside',
    );
    assert.deepEqual(
      result.months.map(m => m.checks),
      [2, 2, 2],
    );
    for (const months of [0, 25, 1.5, 'six']) assert.throws(() => service.followed({ months }), /months/);
    assert.throws(() => service.followed({ tolerance: 101 }), /tolerance/);
  });
});
