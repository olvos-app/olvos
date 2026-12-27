// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly investing plan: buy days, broker minimums, money set aside, and splitting a budget.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createMonthlyPlan } from '../../../server/planning/monthlyplan.mjs';
import { shiftMonth } from '../../../shared/core/period.mjs';
import { buyDates, lineMonth, planMonth, rebase, splitBudget } from '../../../shared/planning/monthly.mjs';
import { withStore } from '../../lib/store.mjs';

const line = extra => ({
  id: 'a',
  name: 'Fund',
  group: 'Broker',
  monthly: 100,
  minTrade: 0,
  reserve: 0,
  startMonth: '2026-01',
  ...extra,
});

test('no minimum: invest the monthly amount', () => {
  const row = lineMonth(line(), {}, '2026-03');
  assert.deepEqual([row.action, row.amount, row.reserveOut, row.buysToTrade], ['invest', 100, 0, null]);
});

test('below the minimum the money waits, then the whole reserve is invested', () => {
  const l = line({ minTrade: 250 });
  const months = ['2026-01', '2026-02', '2026-03', '2026-04'].map(m => lineMonth(l, {}, m));
  assert.deepEqual(
    months.map(r => [r.action, r.amount, r.reserveOut]),
    [
      ['wait', 0, 100],
      ['wait', 0, 200],
      ['invest', 300, 0],
      ['wait', 0, 100],
    ],
  );
  assert.equal(months[0].buysToTrade, 2);
  assert.equal(months[1].buysToTrade, 1);
});

test('a month that went differently is logged, and later months follow from it', () => {
  const l = line({ minTrade: 250 });
  const log = { '2026-03': { a: 100 } }; // invested only 100 of the 300 available
  assert.deepEqual([lineMonth(l, log, '2026-03').amount, lineMonth(l, log, '2026-03').logged], [100, true]);
  assert.equal(lineMonth(l, log, '2026-04').reserveIn, 200);
  assert.equal(lineMonth(l, log, '2026-04').amount, 300);
  assert.equal(lineMonth(l, { '2026-01': { a: 0 } }, '2026-02').reserveIn, 100, 'logging zero is a real answer');
});

test('a starting reserve counts, and a zero-amount line does nothing', () => {
  assert.equal(lineMonth(line({ minTrade: 250, reserve: 200 }), {}, '2026-01').amount, 300);
  const idle = lineMonth(line({ monthly: 0, minTrade: 100 }), {}, '2026-01');
  assert.deepEqual([idle.action, idle.buysToTrade], ['wait', null]);
  assert.equal(lineMonth(line({ monthly: 0 }), {}, '2026-01').action, 'wait');
});

test('the plan totals by platform, and only includes lines that have started', () => {
  const plan = planMonth(
    [
      line(),
      line({ id: 'b', monthly: 50 }),
      line({ id: 'c', group: 'Other', minTrade: 500 }),
      line({ id: 'd', startMonth: '2027-01' }),
    ],
    {},
    '2026-01',
  );
  assert.equal(plan.rows.length, 3);
  assert.deepEqual([plan.invest, plan.reserve, plan.monthly], [150, 100, 250]);
  assert.deepEqual(plan.groups, [
    { group: 'Broker', amount: 150 },
    { group: 'Other', amount: 0 },
  ]);
});

test('editing a line keeps what was saved so far, without rewriting the past', () => {
  const [moved] = rebase([line({ minTrade: 500 })], {}, '2026-04');
  assert.deepEqual([moved.reserve, moved.startMonth], [300, '2026-04']);
  assert.equal(lineMonth({ ...moved, monthly: 300 }, {}, '2026-04').available, 600);
});

test('the plan saves, keeps reserves, logs, converts and rejects bad input', async () => {
  await withStore(store => {
    const plan = createMonthlyPlan(store);
    plan.save({
      currency: 'EUR',
      lines: [{ name: ' Fund ', group: 'Broker', monthly: 100, minTrade: 250, assetClass: 'ETF' }],
    });
    const first = plan.status({ currency: 'EUR' });
    assert.equal(first.rows[0].name, 'Fund');
    assert.equal(first.rows[0].action, 'wait');
    const id = first.rows[0].id;
    plan.log({ lineId: id, amount: 40 });
    assert.deepEqual(
      [plan.status({ currency: 'EUR' }).rows[0].amount, plan.status({ currency: 'EUR' }).rows[0].logged],
      [40, true],
    );
    plan.log({ lineId: id, amount: null });
    assert.equal(plan.status({ currency: 'EUR' }).rows[0].logged, false);
    const usd = plan.status({ currency: 'USD', rates: { EUR: '1', USD: '2' } });
    assert.deepEqual([usd.currency, usd.rows[0].monthly], ['USD', 200]);
    assert.equal(
      plan.status({ currency: 'USD', rates: null }).currency,
      'EUR',
      'no rate: keep the plan’s own currency',
    );
    plan.save({ currency: 'EUR', lines: [{ id, name: 'Fund', monthly: 150, minTrade: 0 }] });
    assert.equal(plan.status({ currency: 'EUR' }).rows[0].id, id, 'an edited line stays the same line');
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: '', monthly: 1 }] }), /name/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', monthly: -1 }] }), /each buy/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', every: 'hourly' }] }), /how often/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', every: 'week', day: 7 }] }), /weekday/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', every: 'month', day: 29 }] }), /1 to 28/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', weight: 120 }] }), /100%/);
    assert.throws(() => plan.save({ currency: 'EUR', lines: [{ name: 'X', assetClass: 'Nope' }] }), /asset classes/);
    assert.throws(() => plan.log({ lineId: 'nope', amount: 1 }), /not found/);
  });
});

test('buys fall on real dates: every day, each Monday, every other Friday, or a day of the month', () => {
  // November 2026 has 30 days and five Mondays (2, 9, 16, 23, 30); its first Friday is the 6th.
  assert.equal(buyDates({ every: 'day' }, '2026-11').length, 30);
  assert.deepEqual(buyDates({ every: 'week', day: 1 }, '2026-11'), [
    '2026-11-02',
    '2026-11-09',
    '2026-11-16',
    '2026-11-23',
    '2026-11-30',
  ]);
  assert.deepEqual(buyDates({ every: 'fortnight', day: 5, anchor: '2026-11-06' }, '2026-11'), [
    '2026-11-06',
    '2026-11-20',
  ]);
  assert.deepEqual(buyDates({ every: 'fortnight', day: 5, anchor: '2026-11-06' }, '2026-12'), [
    '2026-12-04',
    '2026-12-18',
  ]);
  assert.deepEqual(buyDates({ every: 'fortnight', day: 5, startMonth: '2026-11' }, '2026-11'), [
    '2026-11-06',
    '2026-11-20',
  ]);
  assert.deepEqual(buyDates({ every: 'month', day: 15 }, '2026-11'), ['2026-11-15']);
  assert.deepEqual(buyDates({}, '2026-11'), ['2026-11-01'], 'a line with no schedule buys once a month');
});

test('a weekly line adds up each buy, and holds small buys back until they reach the minimum', () => {
  const weekly = line({ every: 'week', day: 1, perBuy: 30, startMonth: '2026-11' });
  const row = lineMonth(weekly, {}, '2026-11');
  assert.deepEqual([row.monthly, row.amount, row.buys.length], [150, 150, 5]);
  const held = lineMonth({ ...weekly, minTrade: 50 }, {}, '2026-11');
  assert.deepEqual(
    held.buys.map(b => b.amount),
    [0, 60, 0, 60, 0],
  );
  assert.deepEqual([held.amount, held.reserveOut, held.buysToTrade], [120, 30, null]);
  // December has four Mondays; it starts with the 30 left over.
  assert.deepEqual(
    lineMonth({ ...weekly, minTrade: 50 }, {}, '2026-12').buys.map(b => b.amount),
    [60, 0, 60, 0],
  );
  const waiting = lineMonth({ ...weekly, perBuy: 10, minTrade: 100 }, {}, '2026-11');
  assert.deepEqual([waiting.action, waiting.reserveOut, waiting.buysToTrade], ['wait', 50, 5]);
});

test('the plan totals each day, leaving out logged lines, and a budget splits by weight into amounts per buy', () => {
  const plan = planMonth(
    [
      line({ id: 'w', every: 'week', day: 1, perBuy: 25, startMonth: '2026-11' }),
      line({ id: 'm', every: 'month', day: 2, perBuy: 100, startMonth: '2026-11' }),
      line({ id: 'x', every: 'month', day: 3, perBuy: 100, startMonth: '2026-11' }),
    ],
    { '2026-11': { x: 50 } },
    '2026-11',
  );
  assert.deepEqual(plan.days.slice(0, 2), [
    { date: '2026-11-02', amount: 125 },
    { date: '2026-11-09', amount: 25 },
  ]);
  assert.equal(plan.days.length, 5);
  assert.equal(plan.invest, 275);
  // 1,000 a month: 60% bought monthly, 40% bought weekly (about 4.35 buys a month).
  assert.deepEqual(
    splitBudget(1000, 'month', [{ every: 'month', weight: 60 }, { every: 'week', weight: 40 }, { every: 'day' }]),
    [600, 91.99, 0],
  );
  assert.equal(splitBudget(100, 'week', [{ every: 'week', weight: 100 }])[0], 100);
});

test('the server keeps a two-weekly start date until the weekday changes, and remembers the split', async () => {
  await withStore(store => {
    const plan = createMonthlyPlan(store);
    const split = { amount: 400, every: 'month' };
    plan.save({
      currency: 'EUR',
      split,
      lines: [{ name: 'Fund', every: 'fortnight', day: 5, perBuy: 50, weight: 100 }],
    });
    const [row] = plan.status({ currency: 'EUR' }).rows;
    assert.match(row.anchor, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${row.anchor}T12:00:00Z`).getUTCDay(), 5);
    assert.deepEqual([row.every, row.weight, plan.status({ currency: 'EUR' }).split], ['fortnight', 100, split]);
    plan.save({ currency: 'EUR', lines: [{ id: row.id, name: 'Fund', every: 'fortnight', day: 5, perBuy: 60 }] });
    assert.equal(plan.status({ currency: 'EUR' }).rows[0].anchor, row.anchor);
    plan.save({ currency: 'EUR', lines: [{ id: row.id, name: 'Fund', every: 'fortnight', day: 2, perBuy: 60 }] });
    assert.equal(new Date(`${plan.status({ currency: 'EUR' }).rows[0].anchor}T12:00:00Z`).getUTCDay(), 2);
    assert.equal(plan.status({ currency: 'EUR' }).split, null, 'saving without a split forgets it');
  });
});

test('a line can name the asset it buys, and the plan remembers which buys were recorded as holdings', async () => {
  await withStore(store => {
    const plan = createMonthlyPlan(store);
    const month = new Date().toISOString().slice(0, 7);
    plan.save({
      currency: 'EUR',
      lines: [{ name: 'Fund', every: 'week', day: 1, perBuy: 50, symbol: 'exon.de', symbolCurrency: 'EUR' }],
    });
    const [row] = plan.status({ currency: 'EUR' }).rows;
    assert.deepEqual([row.symbol, row.symbolCurrency, row.recorded], ['EXON.DE', 'EUR', []]);
    plan.record({ lineId: row.id, upTo: `${month}-10`, entryId: 'manual:a' });
    plan.record({ lineId: row.id, upTo: `${month}-03`, entryId: 'manual:b' });
    assert.deepEqual(
      plan.status({ currency: 'EUR' }).rows[0].recorded.map(r => r.upTo.slice(8)),
      ['03', '10'],
      'kept in date order',
    );
    // Editing the plan keeps what was recorded; a bad symbol is simply not linked.
    plan.save({
      currency: 'EUR',
      lines: [{ id: row.id, name: 'Fund', every: 'week', day: 1, perBuy: 60, symbol: '<bad>' }],
    });
    const edited = plan.status({ currency: 'EUR' }).rows[0];
    assert.deepEqual([edited.symbol, edited.recorded.length], [undefined, 2]);
    plan.record({ lineId: row.id, upTo: `${month}-10`, entryId: null });
    assert.equal(plan.status({ currency: 'EUR' }).rows[0].recorded.length, 1, 'the last record can be taken back');
    assert.throws(() => plan.record({ lineId: row.id, upTo: '1999-01-01', entryId: 'x' }), /this month/);
    assert.throws(() => plan.record({ lineId: 'nope', upTo: `${month}-01`, entryId: 'x' }), /not found/);
  });
});

test('a plan line that begins in a later month is listed apart, with its rate, so a projection keeps it', async () => {
  await withStore(store => {
    const plan = createMonthlyPlan(store);
    plan.save({
      currency: 'EUR',
      lines: [{ name: 'Fund', group: 'Broker', monthly: 100, minTrade: 0, assetClass: 'ETF' }],
    });
    const begins = plan.status({ currency: 'EUR' }).nativeLines[0].startMonth;
    const before = shiftMonth(begins, -1);
    const status = plan.status({ currency: 'USD', rates: { EUR: '1', USD: '2' }, month: before });
    assert.equal(status.rows.length, 0);
    assert.equal(status.later.length, 1);
    assert.equal(status.later[0].startMonth, begins);
    assert.equal(status.later[0].factor, 2);
    // No rate to the shown currency: the plan is shown in its own, and the line is still listed.
    assert.equal(plan.status({ currency: 'USD', rates: null, month: before }).later.length, 1);
  });
});

test('every few weeks counts from its anchor, whatever the month', () => {
  // 2 Nov 2026 is a Monday.
  const line = { every: 'week', interval: 3, day: 1, anchor: '2026-11-02', startMonth: '2026-11' };
  assert.deepEqual(buyDates(line, '2026-11'), ['2026-11-02', '2026-11-23']);
  assert.deepEqual(buyDates(line, '2026-12'), ['2026-12-14']);
  assert.deepEqual(buyDates({ ...line, interval: 1 }, '2026-11'), [
    '2026-11-02',
    '2026-11-09',
    '2026-11-16',
    '2026-11-23',
    '2026-11-30',
  ]);
  // An interval of two weeks reads the same as "fortnight".
  assert.deepEqual(buyDates({ ...line, interval: 2 }, '2026-11'), buyDates({ ...line, every: 'fortnight' }, '2026-11'));
  assert.deepEqual(buyDates(line, '2026-10'), []);
});

test('every few months buys only in the months its schedule lands on', () => {
  const line = { every: 'month', interval: 3, day: 15, anchor: '2026-11', startMonth: '2026-11' };
  assert.deepEqual(buyDates(line, '2026-11'), ['2026-11-15']);
  assert.deepEqual(buyDates(line, '2026-12'), []);
  assert.deepEqual(buyDates(line, '2027-01'), []);
  assert.deepEqual(buyDates(line, '2027-02'), ['2027-02-15']);
  assert.deepEqual(buyDates(line, '2026-08'), []);
  // A later start (an edit that rebases the line) keeps the months the schedule was chosen for.
  assert.deepEqual(buyDates({ ...line, startMonth: '2027-01' }, '2027-02'), ['2027-02-15']);
});

test('a weekday of one week of the month, and the last day of the month', () => {
  const first = { every: 'month', nth: 1, day: 1 };
  assert.deepEqual(buyDates(first, '2026-11'), ['2026-11-02']);
  assert.deepEqual(buyDates({ ...first, nth: 2 }, '2026-11'), ['2026-11-09']);
  assert.deepEqual(buyDates({ ...first, nth: -1, day: 5 }, '2026-11'), ['2026-11-27']);
  assert.deepEqual(buyDates({ ...first, nth: 4, day: 0 }, '2027-02'), ['2027-02-28']);
  assert.deepEqual(buyDates({ every: 'month', day: 31 }, '2027-02'), ['2027-02-28']);
  assert.deepEqual(buyDates({ every: 'month', day: 31 }, '2026-12'), ['2026-12-31']);
  // A day past 28 that isn't the last day buys on the 28th.
  assert.deepEqual(buyDates({ every: 'month', day: 30 }, '2026-12'), ['2026-12-28']);
  // An nth on a weekly line, or an interval past its limit, is ignored rather than guessed.
  assert.deepEqual(buyDates({ every: 'week', nth: 1, day: 1 }, '2026-11').length, 5);
  assert.deepEqual(buyDates({ every: 'month', interval: 99, day: 1, anchor: '2026-01' }, '2027-01'), ['2027-01-01']);
});

test('a quarterly line sets money aside only in its buy months and reserves toward its minimum across them', () => {
  const line = {
    id: 'q',
    every: 'month',
    interval: 3,
    day: 1,
    anchor: '2026-11',
    startMonth: '2026-11',
    perBuy: 300,
    minTrade: 500,
    reserve: 0,
  };
  assert.equal(lineMonth(line, {}, '2026-11').amount, 0);
  assert.equal(lineMonth(line, {}, '2026-12').monthly, 0);
  assert.equal(lineMonth(line, {}, '2027-02').amount, 600);
});

test('splitting a budget counts how often each line buys', () => {
  const [monthly, quarterly, threeWeeks] = splitBudget(1200, 'month', [
    { every: 'month', weight: 50 },
    { every: 'month', interval: 3, weight: 25 },
    { every: 'week', interval: 3, weight: 25 },
  ]);
  assert.equal(monthly, 600);
  assert.equal(quarterly, 900);
  assert.ok(Math.abs(threeWeeks - 300 / (52.1775 / 12 / 3)) < 0.01);
});

test('the server keeps how far apart a line buys, which week of the month, and where its count starts', async () => {
  await withStore(store => {
    const plan = createMonthlyPlan(store);
    const month = new Date().toISOString().slice(0, 7);
    plan.save({
      currency: 'EUR',
      lines: [
        { name: 'Quarterly', every: 'month', interval: 3, day: 15, perBuy: 300 },
        { name: 'Three weeks', every: 'week', interval: 3, day: 1, perBuy: 50 },
        { name: 'First Monday', every: 'month', nth: 1, day: 1, perBuy: 100 },
        { name: 'Month end', every: 'month', day: 31, perBuy: 100 },
        { name: 'Two weeks', every: 'week', interval: 2, day: 5, perBuy: 20 },
      ],
    });
    const rows = Object.fromEntries(plan.status({ currency: 'EUR' }).rows.map(r => [r.name, r]));
    assert.deepEqual([rows.Quarterly.interval, rows.Quarterly.anchor], [3, month]);
    assert.equal(rows['Three weeks'].interval, 3);
    assert.equal(new Date(`${rows['Three weeks'].anchor}T12:00:00Z`).getUTCDay(), 1);
    assert.deepEqual([rows['First Monday'].nth, rows['First Monday'].day], [1, 1]);
    assert.equal(rows['Month end'].day, 31);
    // Two weeks apart is stored as "fortnight".
    assert.deepEqual([rows['Two weeks'].every, rows['Two weeks'].interval], ['fortnight', 1]);
    // An unchanged schedule keeps its start; a new spacing starts again from this month.
    plan.save({
      currency: 'EUR',
      lines: [{ id: rows.Quarterly.id, name: 'Quarterly', every: 'month', interval: 3, day: 15, perBuy: 400 }],
    });
    assert.equal(plan.status({ currency: 'EUR' }).rows[0].anchor, month);
    for (const bad of [
      { every: 'month', interval: 13, day: 1 },
      { every: 'week', interval: 9, day: 1 },
      { every: 'month', nth: 5, day: 1 },
      { every: 'month', nth: 1, day: 7 },
      { every: 'month', day: 32 },
      { every: 'month', day: 30 },
    ]) {
      assert.throws(
        () => plan.save({ currency: 'EUR', lines: [{ name: 'Bad', perBuy: 10, ...bad }] }),
        JSON.stringify(bad),
      );
    }
  });
});

test('amounts add up as written: three buys of 10.10 reach a minimum of 30.30', () => {
  const line = { id: 'a', every: 'week', perBuy: 10.1, minTrade: 30.3, day: 1, startMonth: '2026-10' };
  // Mondays in October 2026: 5, 12, 19 and 26.
  const month = lineMonth(line, {}, '2026-10');
  assert.deepEqual(
    month.buys.map(b => b.amount),
    [0, 0, 30.3, 0],
  );
  assert.equal(month.reserveOut, 10.1);
});

test('a budget in a currency without cents is split into whole units', () => {
  const lines = [{ weight: 33 }, { weight: 67 }].map(line => ({ ...line, every: 'month' }));
  assert.deepEqual(splitBudget(10_001, 'month', lines, 0), [3300, 6701]);
});
