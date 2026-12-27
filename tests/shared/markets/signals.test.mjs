// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signals from a listing's daily closes, each with its own record. Synthetic prices, worked out by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addDays } from '../../../shared/core/period.mjs';
import {
  calendarOf,
  listingSignals,
  MIN_CASES,
  READING_EDGES,
  readingOf,
  USUAL_CALENDAR,
} from '../../../shared/markets/signals.mjs';

const START = '2024-01-01';
/** One close a day from START; the last day is "today". */
const points = closes => closes.map((close, i) => ({ date: addDays(START, i), close }));
// Hand-worked cases use a listed share's calendar (252 closes a year, 63 a quarter, 21 a month).
const read = closes => listingSignals(points(closes), addDays(START, closes.length - 1), USUAL_CALENDAR);
const run = (level, days) => Array(days).fill(level);

test('the price against its 50-day average: side, distance, since when, and what followed earlier crossings', () => {
  // After ten days at 101 and fifty at 100, four rises (110 for 21 days, 121 for 39, 100 for sixty), the last thirty days old. Each
  // crossed above the average after a settled spell below and was 10% higher 21 days on.
  const up = [...run(110, 21), ...run(121, 39)];
  const closes = [
    ...run(101, 10),
    ...run(100, 50),
    ...up,
    ...run(100, 60),
    ...up,
    ...run(100, 60),
    ...up,
    ...run(100, 60),
    ...up.slice(0, 30),
  ];
  assert.equal(closes.length, 450);
  const { signals, asOf, days, stale } = read(closes);
  assert.deepEqual([asOf, days, stale], [addDays(START, 449), 450, false]);
  // The average of the last fifty closes: twenty at 100, twenty-one at 110, nine at 121 = 107.98; 121 is 12.1% above.
  assert.deepEqual(signals.trend50, {
    available: true,
    side: 'above',
    distance: 12.1,
    since: addDays(START, 420),
    settled: true,
    record: { cases: 4, after: 'month', enough: true, higher: 4, average: 10 },
  });
  // Crossings every sixty days give the 200-day average few cases, said as such.
  assert.equal(signals.trend200.available, true);
  assert.equal(signals.trend200.record.after, 'quarter');
});

test('a crossing counts only after a settled spell on the other side, and only with its afterwards known', () => {
  // Above the average from day 60, level on day 109, below from 110: the crossing is the day it went below.
  const closes = [...run(100, 60), ...run(110, 50), ...run(109, 22)];
  const { trend50 } = read(closes).signals;
  // The last fifty closes: twenty-eight at 110 and twenty-two at 109 average 109.56; 109 is 0.5% below.
  assert.deepEqual(trend50, {
    available: true,
    side: 'below',
    distance: -0.5,
    since: addDays(START, 110),
    settled: true,
    record: { cases: 1, after: 'month', enough: false },
  });
  assert.equal(MIN_CASES, 3);
  // One day short of having its afterwards: the case isn't counted yet.
  assert.deepEqual(read(closes.slice(0, 131)).signals.trend50.record, { cases: 0, after: 'month', enough: false });
  // Quick back-and-forth settles nowhere: no cases, whatever the count of crossings.
  const choppy = [...run(100, 60), ...Array.from({ length: 80 }, (_, i) => (i % 2 ? 99 : 101))];
  assert.equal(read(choppy).signals.trend50.record.cases, 0);
  // Its latest change of side is not a settled crossing.
  assert.equal(read(choppy).signals.trend50.settled, false);
  // Exactly on its average is level: a neutral vote, no crossing. A price that never moved reads neutral, not sell.
  const flat = read(run(100, 400));
  const levelWith = after => ({
    available: true,
    side: 'level',
    distance: 0,
    since: null,
    settled: false,
    record: { cases: 0, after, enough: false },
  });
  assert.deepEqual(flat.signals.trend200, levelWith('quarter'));
  assert.deepEqual(flat.signals.trend50, levelWith('month'));
  assert.deepEqual(flat.signals.cross, {
    available: true,
    side: 'level',
    distance: 0,
    since: null,
    record: { cases: 0, after: 'quarter', enough: false },
  });
  assert.deepEqual(
    [flat.reading.label, flat.reading.buy, flat.reading.sell, flat.reading.neutral],
    ['neutral', 0, 0, 6],
  );
  // The same at a price a hundred million times smaller.
  assert.equal(read(run(0.000001, 400)).reading.label, 'neutral');
});

test('the fall from the year’s high: how far, since which day, and the record only for a fall of a tenth or more', () => {
  // 100 for three hundred days, a single close at 200, then 150: a quarter below the high.
  const fallen = read([...run(100, 300), 200, ...run(150, 149)]).signals.drawdown;
  assert.deepEqual(fallen, {
    available: true,
    below: -25,
    high: addDays(START, 300),
    depth: 20,
    // Where the last close sits between the year's lowest and highest closes, for drawing.
    range: { low: 100, high: 200, close: 150 },
    // The day the fall first went this deep, in the fall still under way.
    reached: addDays(START, 301),
    deepest: true,
    record: { cases: 1, after: 'quarter', enough: false },
  });
  // Hovering at the line is one fall, not a new one each time it is crossed: back above a fifth by a hair it is a
  // tenth down but not at its deepest; across again, it is the fall of the first day still.
  const hover = [...run(100, 300), 80, 80.1, 80];
  assert.deepEqual(
    [301, 302, 303]
      .map(length => read(hover.slice(0, length)).signals.drawdown)
      .map(d => [d.depth, d.reached, d.deepest]),
    [
      [20, addDays(START, 300), true],
      [10, addDays(START, 300), false],
      [20, addDays(START, 300), true],
    ],
  );
  // A fall that recovered to within half its depth and came back is a new one, with its own day.
  const again = read([...run(100, 300), ...run(80, 5), ...run(95, 5), ...run(80, 5)]).signals.drawdown;
  assert.deepEqual([again.depth, again.reached, again.deepest], [20, addDays(START, 310), true]);
  // Deeper later on: the day that depth was reached, not the day the fall began.
  const deeper = read([...run(100, 300), 200, ...run(150, 40), ...run(130, 60)]).signals.drawdown;
  assert.deepEqual([deeper.depth, deeper.reached, deeper.deepest], [30, addDays(START, 341), true]);
  // A few percent below the high is no fall: no depth, no record.
  const near = read([...run(100, 300), 200, ...run(194, 149)]).signals.drawdown;
  assert.deepEqual(near, {
    available: true,
    below: -3,
    high: addDays(START, 300),
    depth: null,
    range: { low: 100, high: 200, close: 194 },
  });
  // A high older than a year no longer counts: the high is the highest close of the last 252.
  const old = read([200, ...run(100, 300)]).signals.drawdown;
  assert.deepEqual([old.below, old.depth], [0, null]);
  // Exactly a tenth, and exactly a fifth, are falls of a tenth and a fifth, whatever the arithmetic's last digit says.
  assert.deepEqual(
    [90, 80, 70]
      .map(level => read([...run(100, 300), ...run(level, 80)]).signals.drawdown)
      .map(d => [d.below, d.depth, d.record.cases]),
    [
      [-10, 10, 1],
      [-20, 20, 1],
      [-30, 30, 1],
    ],
  );
});

test('a fall counts as an earlier case only with a full year of closes behind it', () => {
  // A fall in the first year of history, when the year's high can't be told, is no case; today's fall is still
  // measured.
  const early = read([...run(100, 100), 200, ...run(150, 320)]).signals.drawdown;
  assert.deepEqual([early.below, early.depth, early.record], [0, null, undefined]);
  const stillFallen = read([...run(100, 100), 200, ...run(150, 200)]).signals.drawdown;
  assert.deepEqual([stillFallen.below, stillFallen.depth], [-25, 20]);
  assert.deepEqual(stillFallen.record, { cases: 0, after: 'quarter', enough: false });
  // Nor is the day it went that deep, so no alert can be raised from it.
  assert.equal(stillFallen.reached, null);
  // Less than a year of closes: "the last year's high" can't be said at all.
  assert.deepEqual(read(run(100, 251)).signals.drawdown, { available: false, needs: 252 });
});

test('a year, a quarter and a month are counted in the listing’s own closes: a share’s weekdays, a coin’s every day', () => {
  const weekdays = [];
  for (let date = '2021-01-04'; weekdays.length < 1300; date = addDays(date, 1)) {
    if (![0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay())) weekdays.push(date);
  }
  assert.deepEqual(calendarOf(weekdays), { year: 261, quarter: 65, month: 22 });
  const everyDay = Array.from({ length: 1300 }, (_, i) => addDays('2021-01-04', i));
  assert.deepEqual(calendarOf(everyDay), { year: 365, quarter: 91, month: 30 });
  // Less than a year of history: its pace so far. Next to none: the usual calendar of listed shares.
  assert.deepEqual(calendarOf(everyDay.slice(0, 120)), { year: 365, quarter: 91, month: 30 });
  // (A stretch needn't begin and end on the same weekday: near 261, not exactly it.)
  const paced = calendarOf(weekdays.slice(0, 120)).year;
  assert.ok(paced >= 255 && paced <= 266, String(paced));
  assert.deepEqual(calendarOf(['2026-01-05']), USUAL_CALENDAR);
  assert.deepEqual(calendarOf([]), USUAL_CALENDAR);
  // No calendar given: read from the dates. A coin needs 365 closes for a year's high; its month is thirty closes.
  const coin = closes => listingSignals(points(closes), addDays(START, closes.length - 1));
  assert.deepEqual(coin(run(100, 300)).signals.drawdown, { available: false, needs: 365 });
  // Above its 50-day average from day 60 to 108, level with it on 109 and below from 110: that crossing's "month
  // later" is day 140.
  const steps = [...run(100, 60), ...run(110, 50), ...run(109, 31)];
  assert.deepEqual(coin(steps.slice(0, 140)).signals.trend50.record, { cases: 0, after: 'month', enough: false });
  assert.deepEqual(coin(steps).signals.trend50.record, { cases: 1, after: 'month', enough: false });
});

test('swings: the last month against what is usual for the listing over the last year', () => {
  // Up 1% and down again every day for a year and more: the same swings throughout.
  const steady = Array.from({ length: 320 }, (_, i) => (i % 2 ? 101 : 100));
  const usual = read(steady).signals.swings;
  assert.equal(usual.level, 'usual');
  assert.equal(usual.now, usual.usual);
  // The last month swings 5% a day instead.
  const wild = [...steady.slice(0, 298), ...Array.from({ length: 22 }, (_, i) => (i % 2 ? 105 : 100))];
  const unsettled = read(wild).signals.swings;
  assert.equal(unsettled.level, 'unsettled');
  assert.ok(unsettled.now > unsettled.usual * 3);
  // And a month that hardly moves, after a year that did.
  const still = [...steady.slice(0, 298), ...Array.from({ length: 22 }, (_, i) => (i % 2 ? 100.1 : 100))];
  assert.equal(read(still).signals.swings.level, 'calm');
  // A price that never moves has no usual swing to compare with.
  assert.deepEqual(read(run(100, 320)).signals.swings, { available: false, needs: null });
});

test('too little history says how much is needed; old closes are not presented as the present; bad points are left out', () => {
  const short = read(run(100, 40)).signals;
  assert.deepEqual(short.trend200, { available: false, needs: 210 });
  assert.deepEqual(short.trend50, { available: false, needs: 60 });
  assert.deepEqual(short.drawdown, { available: false, needs: 252 });
  assert.deepEqual(short.swings, { available: false, needs: 274 });
  assert.deepEqual(short.strength, { available: false, needs: 60 });
  assert.deepEqual(short.pace, { available: false, needs: 273 });
  const closes = run(100, 300);
  assert.deepEqual(listingSignals(points(closes), addDays(START, 299 + 8)), {
    asOf: addDays(START, 299),
    days: 300,
    stale: true,
    signals: null,
  });
  assert.equal(listingSignals(points(closes), addDays(START, 299 + 7)).stale, false);
  assert.deepEqual(listingSignals([], '2026-11-18'), { asOf: null, days: 0, stale: true, signals: null });
  assert.deepEqual(listingSignals(null, '2026-11-18'), { asOf: null, days: 0, stale: true, signals: null });
  const dirty = [
    ...points(closes),
    { date: addDays(START, 300), close: null },
    { date: addDays(START, 301), close: -5 },
    { date: 5, close: 100 },
    null,
  ];
  assert.equal(listingSignals(dirty, addDays(START, 301)).days, 300);
});

test('the strength of the recent run: one-sided closes read 100 or 0, balanced ones the middle', () => {
  const rising = Array.from({ length: 80 }, (_, i) => 100 + i);
  // All of the last fourteen moves are gains: as strong as it reads, with no start day and no earlier cases.
  assert.deepEqual(read(rising).signals.strength, {
    available: true,
    value: 100,
    run: 'strong',
    since: null,
    record: { cases: 0, after: 'month', enough: false },
  });
  const falling = Array.from({ length: 80 }, (_, i) => 200 - i);
  assert.deepEqual([read(falling).signals.strength.value, read(falling).signals.strength.run], [0, 'weak']);
  // A gain, a loss, a gain: neither side has the run, and the middle makes no claim (no record is offered).
  const even = Array.from({ length: 80 }, (_, i) => (i % 2 ? 101 : 100));
  // Seven gains and seven losses of the same size among the last fourteen moves: exactly the middle.
  assert.deepEqual(read(even).signals.strength, { available: true, value: 50, run: 'middle' });
  // Only the last fourteen moves count, whatever came before: after a long rise, fourteen small losses read 0, and
  // one gain among them of the same size reads a fourteenth of the way up.
  const turned = [...rising, ...Array.from({ length: 14 }, (_, i) => 179 - (i + 1) * 0.001)];
  assert.deepEqual([read(turned).signals.strength.value, read(turned).signals.strength.run], [0, 'weak']);
  const oneGain = [...turned.slice(0, -1), turned.at(-2) + 0.001];
  assert.deepEqual([read(oneGain).signals.strength.value, read(oneGain).signals.strength.run], [7, 'weak']);
  // The price's scale makes no difference.
  for (const closes of [rising, falling, turned, oneGain]) {
    const tiny = read(closes.map(close => close * 1e-8)).signals.strength;
    assert.deepEqual([tiny.value, tiny.run], [read(closes).signals.strength.value, read(closes).signals.strength.run]);
  }
  const micro = Array.from({ length: 80 }, (_, i) => 0.000001 + i * 1e-11);
  assert.deepEqual([read(micro).signals.strength.value, read(micro).signals.strength.run], [100, 'strong']);
  // Moves are weighed by size: thirteen small losses and one large gain is a strong run, not a weak one.
  const oneBig = [...turned.slice(0, -1), turned.at(-2) + 1];
  assert.equal(read(oneBig).signals.strength.run, 'strong');
  // A price that never moves has no gains or losses to weigh: the middle.
  assert.deepEqual(read(run(100, 80)).signals.strength, { available: true, value: 50, run: 'middle' });
});

test('a strong run’s record: the earlier times one began after the index had been back to the middle', () => {
  // Sixty even days, then three times: twenty gains, ten losses (back through the middle), thirty even days; and a
  // fourth run of gains under way at the end. Twenty-one closes after each earlier run began, the price was higher.
  const closes = [];
  let price = 100;
  const push = (days, step) => {
    for (let i = 0; i < days; i++) closes.push((price += typeof step === 'function' ? step(i) : step));
  };
  const even = i => (i % 2 ? -1 : 1);
  push(60, even);
  const starts = [];
  for (let round = 0; round < 3; round++) {
    starts.push(closes.length);
    push(20, 2);
    push(10, -2);
    push(30, even);
  }
  starts.push(closes.length);
  push(20, 2);
  const strong = read(closes).signals.strength;
  assert.equal(strong.run, 'strong');
  // The run under way began within its first days of gains.
  const began = (Date.parse(strong.since) - Date.parse(START)) / 86_400_000;
  assert.ok(began >= starts[3] && began <= starts[3] + 8, `${began} against ${starts[3]}`);
  // Three earlier runs have a month after them (the fourth is under way): higher each time.
  assert.equal(strong.record.cases, 3);
  assert.deepEqual([strong.record.after, strong.record.enough, strong.record.higher], ['month', true, 3]);
  assert.ok(strong.record.average > 0);
  // Staying in the run is not entering it again, and neither is dipping out without going back to the middle.
  const wobble = [...closes];
  let level = wobble.at(-1);
  for (const step of [-3, 2, 2, 2, 2]) wobble.push((level += step));
  assert.equal(read(wobble).signals.strength.since, strong.since);
});

test('the last month’s move, ranked among the listing’s month-long moves of the last year', () => {
  // Flat for a year and more, then up a tenth over the last 21 closes: the largest month of the year.
  const up = [...run(100, 379), ...Array.from({ length: 21 }, (_, i) => 100 + ((i + 1) * 10) / 21)];
  assert.deepEqual(read(up).signals.pace, { available: true, move: 10, lean: 'up', rank: 100 });
  // Down a tenth instead: the smallest.
  const down = [...run(100, 379), ...Array.from({ length: 21 }, (_, i) => 100 - ((i + 1) * 10) / 21)];
  assert.deepEqual(read(down).signals.pace, { available: true, move: -10, lean: 'down', rank: 0 });
  // Never moving: no month was smaller than this one.
  assert.deepEqual(read(run(100, 400)).signals.pace, { available: true, move: 0, lean: 'flat', rank: 0 });
  // Just short of 1% shows as 1% but is not a move of 1%: it leans neither way and casts no vote.
  const nearly = read([...run(100, 399), 100.96]);
  assert.deepEqual([nearly.signals.pace.move, nearly.signals.pace.lean], [1, 'flat']);
  assert.deepEqual(nearly.reading.votes.at(-1), { id: 'pace', vote: 'neutral' });
  const just = read([...run(100, 399), 101]);
  assert.deepEqual([just.signals.pace.move, just.signals.pace.lean, just.reading.votes.at(-1).vote], [1, 'up', 'buy']);
  // Exactly 1% down at a tiny price, where the arithmetic's last digit falls short of it: still a move of 1%.
  const tiny = read([...run(0.01, 399), 0.0099]);
  assert.deepEqual([tiny.signals.pace.lean, tiny.reading.votes.at(-1).vote], ['down', 'sell']);
  // A year in which half the months were bigger: around the middle.
  const wave = Array.from({ length: 400 }, (_, i) => 100 + 10 * Math.sin(i / 20));
  const ranked = read(wave).signals.pace.rank;
  assert.ok(ranked > 5 && ranked < 95, String(ranked));
  assert.deepEqual(read(run(100, 272)).signals.pace, { available: false, needs: 273 });
});

test('the 50-day average against the 200-day one: which is above, since the day they crossed, and the year drawn', () => {
  // 110, then 100 for two hundred days: the 50-day average is below. At 120 it rises past the 200-day one at once.
  const closes = [...run(110, 100), ...run(100, 200), ...run(120, 100)];
  const result = read(closes);
  const { cross } = result.signals;
  assert.equal(cross.available, true);
  assert.deepEqual([cross.side, cross.since], ['above', addDays(START, 300)]);
  // Fifty closes at 120 against two hundred of which a hundred are 120: 120 over 110.
  assert.equal(cross.distance, 9.1);
  assert.deepEqual(cross.record, { cases: 1, after: 'quarter', enough: false });
  assert.deepEqual(read(run(100, 150)).signals.cross, { available: false, needs: 210 });
  // A price that never moved is on neither side, so its first move takes a side without crossing from the other.
  const moved = read([...run(100, 300), ...run(120, 40)]).signals;
  assert.deepEqual([moved.cross.side, moved.cross.since, moved.cross.record.cases], ['above', null, 0]);
  assert.deepEqual([moved.trend50.side, moved.trend50.since, moved.trend50.settled], ['above', null, false]);
  // Lines already apart on the first comparable day show no crossing: a steady 400-close rise never crossed anything.
  const rising = read(Array.from({ length: 400 }, (_, i) => 100 + i)).signals;
  for (const key of ['cross', 'trend200', 'trend50']) {
    assert.deepEqual([rising[key].side, rising[key].since, rising[key].record.cases], ['above', null, 0], key);
  }
  assert.equal(rising.trend200.settled, false);
  // And falling all the way: below from the start, with no day it "went" below.
  const falling = read(Array.from({ length: 400 }, (_, i) => 1000 - i)).signals;
  assert.deepEqual([falling.cross.side, falling.cross.since, falling.trend50.since], ['below', null, null]);
  // Back to 100 after three hundred days at 120: the averages meet at 120 (both level from day 499) and part when the
  // 50-day one falls, on day 600. That is the day of the crossing, and of the case counted, not the day they met.
  const back = read([...run(100, 300), ...run(120, 300), ...run(100, 100)]).signals.cross;
  assert.deepEqual([back.side, back.since], ['below', addDays(START, 600)]);
  assert.deepEqual(back.record, { cases: 1, after: 'quarter', enough: false });
  // The same for the price against an average: at 120 it is level with its 50-day average from day 349, and below
  // from the day it falls.
  const price = read([...run(100, 300), ...run(120, 300), ...run(100, 100)]).signals.trend50;
  assert.deepEqual([price.side, price.since === null], ['level', true]);
  const fell = read([...run(100, 300), ...run(120, 300), ...run(100, 20)]).signals.trend50;
  assert.deepEqual([fell.side, fell.since, fell.settled], ['below', addDays(START, 600), true]);
  // The chart: the last year's closes (252 of them) with both averages, the same dates throughout.
  const { chart } = result;
  assert.deepEqual(
    [chart.dates.length, chart.close.length, chart.average50.length, chart.average200.length],
    [252, 252, 252, 252],
  );
  assert.deepEqual([chart.dates[0], chart.dates.at(-1)], [addDays(START, 148), addDays(START, 399)]);
  assert.deepEqual([chart.close.at(-1), chart.average50.at(-1), chart.average200.at(-1)], [120, 120, 110]);
  // An average that isn't known yet is null, not a guess: with 220 closes the 200-day one starts at the 200th.
  const young = read(run(100, 220)).chart;
  assert.deepEqual([young.average200[178], young.average200[199]], [null, 100]);
});

test('the reading: each indicator’s vote by fixed rules, and what the votes add up to', () => {
  const side = which => ({ available: true, side: which });
  const all = (trend200, trend50, cross, run, move) => ({
    trend200: side(trend200),
    trend50: side(trend50),
    cross: side(cross),
    strength: { available: true, run },
    pace: { available: true, move, lean: move >= 1 ? 'up' : move <= -1 ? 'down' : 'flat' },
  });
  // Above both averages, the 50-day above the 200-day, the month up: four buys; a stretched run votes sell.
  assert.deepEqual(readingOf(all('above', 'above', 'above', 'strong', 4)), {
    available: true,
    label: 'strongBuy',
    score: 0.6,
    buy: 4,
    sell: 1,
    neutral: 0,
    votes: [
      { id: 'trend200', vote: 'buy' },
      { id: 'trend50', vote: 'buy' },
      { id: 'cross', vote: 'buy' },
      { id: 'strength', vote: 'sell' },
      { id: 'pace', vote: 'buy' },
    ],
  });
  const label = (...args) => readingOf(all(...args)).label;
  assert.equal(label('above', 'above', 'above', 'weak', 4), 'strongBuy');
  assert.equal(label('above', 'above', 'below', 'middle', 0.5), 'buy'); // 2 buys, 1 sell, 2 neutral: 0.2
  assert.equal(label('above', 'below', 'above', 'strong', -3), 'sell'); // 2 buys, 3 sells: -0.2
  assert.equal(label('above', 'below', 'above', 'middle', 0), 'buy'); // 2 buys, 1 sell: 0.2
  assert.equal(label('above', 'below', 'above', 'strong', 0.9), 'neutral'); // 2 buys, 2 sells
  assert.equal(label('below', 'below', 'below', 'middle', -4), 'strongSell');
  // A washed-out run votes buy; a month within 1% either way votes nothing.
  assert.deepEqual(readingOf(all('below', 'below', 'below', 'weak', -0.99)).votes.slice(3), [
    { id: 'strength', vote: 'buy' },
    { id: 'pace', vote: 'neutral' },
  ]);
  assert.deepEqual(READING_EDGES, { lean: 0.1, strong: 0.5 });
  // Fewer than three indicators to go by: no reading at all.
  const few = readingOf({
    trend50: side('above'),
    pace: { available: true, move: 3, lean: 'up' },
    trend200: { available: false },
    cross: { available: false },
    strength: { available: false },
  });
  assert.deepEqual(few, {
    available: false,
    votes: [
      { id: 'trend50', vote: 'buy' },
      { id: 'pace', vote: 'buy' },
    ],
  });
  // Worked out with the signals: the listing that rose and stayed up reads as its votes say.
  const result = read([...run(100, 300), ...run(120, 100)]);
  assert.equal(result.reading.available, true);
  assert.deepEqual(
    result.reading.votes.map(entry => entry.id),
    ['trend200', 'trend50', 'cross', 'trend20', 'strength', 'pace'],
  );
});

test('the 20-day average votes like the other averages, and only once the 50-day average is known', () => {
  const side = which => ({ available: true, side: which });
  const base = { trend200: side('above'), trend50: side('above'), cross: side('above') };
  assert.deepEqual(readingOf({ ...base, trend20: side('below') }).votes.at(-1), { id: 'trend20', vote: 'sell' });
  assert.deepEqual(readingOf({ ...base, trend20: side('level') }).votes.at(-1), { id: 'trend20', vote: 'neutral' });
  // A short history: the 50-day average isn't known yet, so the quickest average doesn't vote on its own.
  const early = readingOf({
    trend200: { available: false },
    trend50: { available: false },
    trend20: side('above'),
    pace: { available: true, lean: 'up' },
  });
  assert.equal(
    early.votes.some(entry => entry.id === 'trend20'),
    false,
  );
  // Worked out from the closes: a steady rise is above its 20-day average.
  const rising = read(Array.from({ length: 120 }, (_, i) => 100 + i * 0.5));
  assert.deepEqual([rising.signals.trend20.available, rising.signals.trend20.side], [true, 'above']);
  assert.equal(
    rising.reading.votes.some(entry => entry.id === 'trend20'),
    true,
  );
});

test('volume: this month’s trading against its usual month, the price’s way while busy, nothing without volumes', () => {
  // A year and a month of closes rising gently, with a steady 1000 units a day; the last month then trades at `last`.
  const withVolume = (last, { drop = false } = {}) => {
    const days = 252 + 21 + 10;
    return listingSignals(
      Array.from({ length: days }, (_, i) => ({
        date: addDays(START, i),
        close: drop && i >= days - 21 ? 100 - (i - (days - 21)) : 100 + i * 0.01,
        volume: i >= days - 21 ? last : 1000,
      })),
      addDays(START, days - 1),
      USUAL_CALENDAR,
    ).signals.volume;
  };
  assert.deepEqual(withVolume(1000), { available: true, ratio: 1, level: 'usual' });
  assert.deepEqual(withVolume(400), { available: true, ratio: 0.4, level: 'quiet' });
  const busyFall = withVolume(3000, { drop: true });
  assert.deepEqual([busyFall.level, busyFall.price], ['busy', 'down']);
  assert.ok(busyFall.ratio > 1.5);
  // No volumes, or only zeros (many funds and indices): not available, and not claimed.
  assert.equal(read(run(100, 400)).signals.volume.available, false);
  const zeros = listingSignals(
    Array.from({ length: 300 }, (_, i) => ({ date: addDays(START, i), close: 100, volume: 0 })),
    addDays(START, 299),
    USUAL_CALENDAR,
  ).signals.volume;
  assert.equal(zeros.available, false);
  // A last month with no volume reported (the service stopped, or trading was suspended) is no reading, not "quiet".
  assert.equal(withVolume(0).available, false);
  assert.deepEqual(read(run(100, 100)).signals.volume, { available: false, needs: 273 });
});
