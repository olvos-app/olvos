// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Time- and money-weighted returns, combined accounts, and benchmarks in other currencies.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  benchmarkIn,
  combineValues,
  convertRows,
  dailyChanges,
  moneyWeighted,
  monthOfChanges,
  rebased,
  timeWeighted,
} from '../../../shared/investments/returns.mjs';

const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const v = (date, value) => ({ date, value });

test('time-weighted: a deposit is never a gain', () => {
  // Flat market: 1,000 plus a 500 deposit is a 0% return, not +50%.
  assert.equal(
    timeWeighted([v('2026-01-01', 1000), v('2026-01-02', 1500)], [{ date: '2026-01-02', amount: 500 }]).percent,
    0,
  );
  // +10% then a deposit then +10%: 21%, whatever the sizes.
  const values = [v('2026-01-01', 100), v('2026-01-02', 110), v('2026-01-03', 1110), v('2026-01-04', 1221)];
  near(timeWeighted(values, [{ date: '2026-01-03', amount: 1000 }]).percent, 21);
  const withdrawal = timeWeighted(
    [v('2026-01-01', 1000), v('2026-01-02', 600)],
    [{ date: '2026-01-02', amount: -400 }],
  );
  assert.equal(withdrawal.percent, 0);
  assert.equal(timeWeighted([v('2026-01-01', 100)], []), null);
});

test('time-weighted: flows on closed days count on the next value, and an empty start doesn’t break it', () => {
  const r = timeWeighted([v('2026-01-02', 100), v('2026-01-05', 200)], [{ date: '2026-01-03', amount: 100 }]);
  assert.equal(r.percent, 0);
  near(
    timeWeighted(
      [v('2026-01-01', 0), v('2026-01-02', 100), v('2026-01-03', 110)],
      [{ date: '2026-01-02', amount: 100 }],
    ).percent,
    10,
  );
  assert.deepEqual(
    timeWeighted([v('2026-01-01', 100), v('2026-01-02', 110)], []).series.map(p => Math.round(p.value)),
    [100, 110],
  );
});

test('money-weighted: bad timing shows up here, not in time-weighted', () => {
  near(moneyWeighted([v('2025-01-01', 1000), v('2026-01-01', 1100)], []).yearly, 10);
  near(moneyWeighted([v('2025-01-01', 1000), v('2026-01-01', 1100)], []).percent, 10);
  // A year flat, then a big deposit just before a 10% rise.
  const values = [v('2025-01-01', 1000), v('2025-12-01', 11000), v('2026-01-01', 12100)];
  const flows = [{ date: '2025-12-01', amount: 10000 }];
  assert.ok(moneyWeighted(values, flows).yearly > 11, 'most of the money earned the rise');
  near(timeWeighted(values, flows).percent, 10);
  // Short periods aren't scaled up.
  near(moneyWeighted([v('2026-01-01', 1000), v('2026-01-11', 1010)], []).percent, 1, 0.001);
  assert.equal(moneyWeighted([v('2026-01-01', 1000)], []), null);
});

test('combined values carry forward and start once every account has one', () => {
  const combined = combineValues([
    [v('2026-01-01', 100), v('2026-01-03', 120)],
    [v('2026-01-02', 50), v('2026-01-03', 60)],
  ]);
  assert.deepEqual(combined, [v('2026-01-02', 150), v('2026-01-03', 180)]);
  assert.deepEqual(combineValues([]), []);
});

test('benchmarks rebase to 100 and use the total-return price', () => {
  const b = rebased([
    { date: '2026-01-01', adjClose: '50' },
    { date: '2026-01-02', adjClose: '55' },
  ]);
  assert.deepEqual(
    b.series.map(p => Math.round(p.value)),
    [100, 110],
  );
  near(b.percent, 10);
  assert.equal(rebased([]), null);
});

test('a benchmark in another currency converts at each day’s rate; days without a rate are left out', () => {
  const rows = [
    { date: '2026-01-02', adjClose: '100' },
    { date: '2026-01-05', adjClose: '110' },
    { date: '2026-01-06', adjClose: '120' },
  ];
  // Rates per euro: USD 1.25 then 1.10 (the dollar got stronger), none on the last day.
  const rates = {
    '2026-01-02': { EUR: '1', USD: '1.25' },
    '2026-01-05': { EUR: '1', USD: '1.10' },
    '2026-01-06': { EUR: '1' },
  };
  const converted = convertRows(rows, 'USD', 'EUR', date => rates[date]);
  assert.deepEqual(converted, [
    { date: '2026-01-02', adjClose: '80' },
    { date: '2026-01-05', adjClose: '100' },
  ]);
  // In euros the index rose 25%, not the 10% it rose in dollars.
  assert.equal(Math.round(rebased(converted).percent), 25);
  assert.equal(
    convertRows(rows, 'EUR', 'EUR', () => null),
    rows,
  );
});

test('a benchmark converts only when every day has a rate, so the period is never shortened', () => {
  const rows = [
    { date: '2026-01-02', adjClose: '100' },
    { date: '2026-01-05', adjClose: '120' },
    { date: '2026-01-06', adjClose: '132' },
  ];
  const full = { '2026-01-02': { USD: '1' }, '2026-01-05': { USD: '1' }, '2026-01-06': { USD: '1' } };
  const ratesOn = table => date => (table[date] ? { EUR: '1', ...table[date] } : { EUR: '1' });
  assert.equal(Math.round(rebased(benchmarkIn(rows, 'USD', 'EUR', ratesOn(full))).percent), 32);
  // No rate on the first day: not converted at all (it would read 10% over a shorter stretch).
  const { ['2026-01-02']: _, ...gap } = full;
  assert.equal(benchmarkIn(rows, 'USD', 'EUR', ratesOn(gap)), null);
  assert.equal(
    benchmarkIn(rows, 'EUR', 'EUR', () => null),
    rows,
  );
});

test('daily changes: a deposit is never a gain, a gap carries its change to the next value, and a month adds up', () => {
  const values = [
    { date: '2026-03-30', value: 1000 },
    { date: '2026-03-31', value: 1010 },
    { date: '2026-04-01', value: 1500 }, // 500 added, then a loss of 10
    { date: '2026-04-02', value: 1500 },
    { date: '2026-04-06', value: 1530 }, // after a weekend, with 15 withdrawn on the Saturday
  ];
  const flows = [
    { date: '2026-04-01', amount: 500 },
    { date: '2026-04-04', amount: -15 },
  ];
  const days = dailyChanges(values, flows);
  assert.deepEqual(
    days.map(day => [day.date, day.change]),
    [
      ['2026-03-31', 10],
      ['2026-04-01', -10],
      ['2026-04-02', 0],
      ['2026-04-06', 45],
    ],
  );
  assert.equal(days[0].percent, 1);
  // A day's money counts from its start: the 10 lost is out of the 1,510 there once the 500 arrived.
  assert.ok(Math.abs(days[1].percent - (-10 / 1510) * 100) < 1e-9);
  // The 15 withdrawn leaves at the day's end: the 45 gained is on the 1,500 there before.
  assert.equal(days[3].percent, 3);
  const april = monthOfChanges(days, '2026-04');
  assert.deepEqual([april.days, april.change, april.up, april.down], [3, 35, 1, 1]);
  // The same as the time-weighted return from the end of March: the calendar and the return figures agree.
  assert.ok(Math.abs(april.percent - timeWeighted(values.slice(1), flows).percent) < 1e-9);
  assert.ok(Math.abs(april.percent - ((1500 / 1510) * 1.03 - 1) * 100) < 1e-9);
  assert.deepEqual(monthOfChanges(days, '2026-05'), {
    month: '2026-05',
    days: 0,
    change: 0,
    percent: null,
    up: 0,
    down: 0,
  });
});

test('daily changes: nothing to measure against gives a change without a percentage, and one value gives no days', () => {
  assert.deepEqual(dailyChanges([{ date: '2026-04-01', value: 100 }], []), []);
  const empty = [
    { date: '2026-04-01', value: 0 },
    { date: '2026-04-02', value: 200 },
  ];
  const days = dailyChanges(empty, []);
  assert.deepEqual(days, [{ date: '2026-04-02', change: 200, exact: 200, percent: null }]);
  assert.equal(monthOfChanges(days, '2026-04').percent, null);
  // A first deposit into an empty account measures against itself: 190 in, worth 200 at the close.
  const first = dailyChanges(empty, [{ date: '2026-04-02', amount: 190 }]);
  assert.ok(Math.abs(first[0].percent - (10 / 190) * 100) < 1e-9);
});

test('returns: a deposit takes part in its own day’s move', () => {
  const values = [
    { date: '2026-05-01', value: 100 },
    { date: '2026-05-02', value: 10201 },
  ];
  const result = timeWeighted(values, [{ date: '2026-05-02', amount: 10000 }]);
  assert.ok(Math.abs(result.percent - 1) < 1e-9);
  // Money taken out leaves after the day's move: 100 up 1%, then 99 withdrawn, is still 1%.
  const out = timeWeighted(
    [
      { date: '2026-05-01', value: 100 },
      { date: '2026-05-02', value: 2 },
    ],
    [{ date: '2026-05-02', amount: -99 }],
  );
  assert.ok(Math.abs(out.percent - 1) < 1e-9);
  // Everything withdrawn after a down day is that day's loss, never -100% for good.
  const closed = [
    { date: '2026-05-01', value: 1000 },
    { date: '2026-05-02', value: 0 },
    { date: '2026-05-03', value: 1000 },
    { date: '2026-05-04', value: 1010 },
  ];
  const flows = [
    { date: '2026-05-02', amount: -980 },
    { date: '2026-05-03', amount: 1000 },
  ];
  assert.ok(Math.abs(timeWeighted(closed, flows).percent - (0.98 * 1.01 - 1) * 100) < 1e-9);
  const days = dailyChanges(closed, flows);
  assert.ok(Math.abs(days[0].percent - -2) < 1e-9);
});

test('daily changes: a day on which only a deposit arrived is exactly zero, in the currency’s own smallest unit', () => {
  const cents = dailyChanges(
    [
      { date: '2026-04-01', value: 100.01 },
      { date: '2026-04-02', value: 100.02 },
      { date: '2026-04-03', value: 100.32 },
    ],
    [{ date: '2026-04-02', amount: 0.01 }],
  );
  assert.deepEqual(
    cents.map(day => day.change),
    [0, 0.3],
  );
  const month = monthOfChanges(cents, '2026-04');
  assert.deepEqual([month.change, month.up, month.down], [0.3, 1, 0]);
  // At a 40% share the same day is 40.004 -> 40.008 with 0.004 added: still nothing gained.
  const shared = dailyChanges(
    [
      { date: '2026-04-01', value: 40.004 },
      { date: '2026-04-02', value: 40.008 },
    ],
    [{ date: '2026-04-02', amount: 0.004 }],
  );
  assert.equal(shared[0].change, 0);
  assert.ok(Object.is(shared[0].change, 0), 'a plain zero, not minus zero');
  assert.ok(Math.abs(shared[0].percent) < 1e-9);
  // A currency without cents counts in whole units.
  const whole = dailyChanges(
    [
      { date: '2026-04-01', value: 1000 },
      { date: '2026-04-02', value: 1000.4 },
    ],
    [],
    0,
  );
  assert.equal(whole[0].change, 0);
  // The percentage is not rounded with the money: it agrees with the time-weighted return.
  assert.ok(Math.abs(whole[0].percent - 0.04) < 1e-9);
});

test('a month of changes: fractions of the smallest unit add up before rounding', () => {
  // A currency without decimals, at a share: each day gains 0.4, which shows as 0 on its own.
  const values = Array.from({ length: 31 }, (_, i) => ({
    date: `2026-04-${String(i).padStart(2, '0')}`,
    value: 1000 + i * 0.4,
  }));
  values[0].date = '2026-03-31';
  const days = dailyChanges(values, [], 0);
  assert.ok(days.every(day => day.change === 0));
  const month = monthOfChanges(days, '2026-04', 0);
  assert.equal(month.change, 12);
  assert.ok(month.percent > 0);
});

test('daily changes: half a smallest unit rounds away from zero, for a loss as for a gain', () => {
  const change = (from, to) => dailyChanges([v('2026-04-01', from), v('2026-04-02', to)], [])[0].change;
  assert.equal(change(100, 99.875), -0.13);
  assert.equal(change(100, 100.125), 0.13);
  // 100.005 - 100 comes out a hair under half a cent: still a cent.
  assert.equal(change(100, 100.005), 0.01);
  assert.equal(change(100, 99.995), -0.01);
  assert.equal(change(100, 100.004), 0);
  const month = monthOfChanges(
    dailyChanges([v('2026-03-31', 100), v('2026-04-01', 99.9), v('2026-04-02', 99.875)], []),
    '2026-04',
  );
  assert.equal(month.change, -0.13);
});

test('a combined day never carries an account’s old value past money moved into it', () => {
  const a = [
    { date: '2026-03-02', value: 100 },
    { date: '2026-03-04', value: 200 },
  ];
  const b = [
    { date: '2026-03-02', value: 100 },
    { date: '2026-03-03', value: 100 },
    { date: '2026-03-04', value: 100 },
  ];
  const flows = [[{ date: '2026-03-03', amount: 100 }], []];
  const values = combineValues([a, b], flows);
  assert.deepEqual(
    values.map(p => p.date),
    ['2026-03-02', '2026-03-04'],
    'the 3rd would count the deposit without its value',
  );
  assert.equal(timeWeighted(values, flows.flat()).percent, 0);
  assert.equal(combineValues([a, b]).length, 3, 'without flows each is carried forward');
});

test('money-weighted: a strong short period still has a return', () => {
  const tenDays = moneyWeighted(
    [
      { date: '2026-05-01', value: 1000 },
      { date: '2026-05-11', value: 1300 },
    ],
    [],
  );
  assert.ok(Math.abs(tenDays.percent - 30) < 1e-6);
  const twenty = moneyWeighted(
    [
      { date: '2026-05-01', value: 1000 },
      { date: '2026-05-21', value: 1500 },
    ],
    [],
  );
  assert.ok(Math.abs(twenty.percent - 50) < 1e-6);
  // A year of +10% stays +10% a year.
  const year = moneyWeighted(
    [
      { date: '2025-05-01', value: 1000 },
      { date: '2026-05-01', value: 1100 },
    ],
    [],
  );
  assert.ok(Math.abs(year.yearly - 10) < 1e-6 && Math.abs(year.percent - 10) < 1e-6);
});

test('money in and out on one day are timed apart, not netted into nothing', () => {
  const values = [
    { date: '2026-12-01', value: 100 },
    { date: '2026-12-02', value: 110 },
  ];
  const flows = [
    { date: '2026-12-02', amount: 100 },
    { date: '2026-12-02', amount: -100 },
  ];
  // In at the start, out at the end: (110 + 100) / (100 + 100) - 1.
  assert.ok(Math.abs(timeWeighted(values, flows).percent - 5) < 1e-9);
  const [day] = dailyChanges(values, flows);
  assert.equal(day.change, 10);
  assert.ok(Math.abs(day.percent - 5) < 1e-9);
});

test('money moved between two of your accounts is neither in nor out of the whole', () => {
  const values = [
    { date: '2026-12-01', value: 200 },
    { date: '2026-12-02', value: 220 },
  ];
  const moved = [
    { date: '2026-12-02', amount: -100, account: 'a' },
    { date: '2026-12-02', amount: 100, account: 'b' },
  ];
  assert.ok(Math.abs(timeWeighted(values, moved).percent - 10) < 1e-9);
  assert.ok(Math.abs(dailyChanges(values, moved)[0].percent - 10) < 1e-9);
  // A real deposit beside the move still counts at the start of the day.
  const withDeposit = [...moved, { date: '2026-12-02', amount: 50, account: 'b' }];
  assert.ok(Math.abs(timeWeighted(values, withDeposit).percent - (220 / 250 - 1) * 100) < 1e-9);
});

test('a withdrawal from one account and a different deposit into another both count', () => {
  const values = [
    { date: '2026-12-01', value: 200 },
    { date: '2026-12-02', value: 220 },
  ];
  const flows = (left, arrived) => [
    { date: '2026-12-02', amount: -left, account: 'a' },
    { date: '2026-12-02', amount: arrived, account: 'b' },
  ];
  // 250 in at the start of the day, 100 out at its end.
  assert.ok(Math.abs(timeWeighted(values, flows(100, 250)).percent - (320 / 450 - 1) * 100) < 1e-9);
  // The same move less a small fee is still one move; only the fee went out.
  assert.ok(Math.abs(timeWeighted(values, flows(100, 99.5)).percent - (220.5 / 200 - 1) * 100) < 1e-9);
  // Money can't move from an account to itself.
  const same = flows(100, 100).map(f => ({ ...f, account: 'a' }));
  assert.ok(Math.abs(timeWeighted(values, same).percent - (320 / 300 - 1) * 100) < 1e-9);
});
