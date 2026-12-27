// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signals for one listing from its daily closes, each with its record here: earlier cases and what followed. Never
// advice. Cases are chosen only on what was known that day; spans count the listing's own closes (252 or 365 a year).

import { DAY } from '../core/period.mjs';
import { median } from '../core/stats.mjs';

/** The calendar most listed shares keep, for a listing with too little history to read its own from. */
export const USUAL_CALENDAR = { year: 252, quarter: 63, month: 21 };
/** Tolerance for float noise: 90 after a high of 100 is a fall of exactly a tenth. */
const HAIR = 1e-9;
/** Fewer earlier cases than this are counted but not summed up. */
export const MIN_CASES = 3;
/** A crossing counts once the price had been on the other side at least this long: quick back-and-forth isn't one. */
const SETTLED = 10;
const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

/** What followed the cases: their count, how often the price was higher `closes` later, and the average move. */
function recordOf(closes, cases, after, later) {
  const moves = cases.filter(i => i + later < closes.length).map(i => (closes[i + later] / closes[i] - 1) * 100);
  if (moves.length < MIN_CASES) return { cases: moves.length, after, enough: false };
  return {
    cases: moves.length,
    after,
    enough: true,
    higher: moves.filter(move => move > 0).length,
    average: round(moves.reduce((sum, move) => sum + move, 0) / moves.length),
  };
}

/** Whether two prices are the same to the last digit that means anything, at any price scale. */
const level = (a, b) => Math.abs(a - b) <= Math.abs(b) * 1e-9;

/** The average of the last `span` closes on each day (null until there are that many). */
function averages(closes, span) {
  const out = Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= span) sum -= closes[i - span];
    if (i >= span - 1) out[i] = sum / span;
  }
  return out;
}

/**
 * The days one line changed side of another, from index `from` on: `sideAt(i)` is 1 above, -1 below, 0 level.
 * A crossing is dated to the first day plainly on the new side, not where the lines merely met; leaving a level start
 * takes a side without crossing.
 */
function sideChanges(from, last, sideAt) {
  const changes = [];
  // The first comparable day starts the record, not a crossing: what came before is out of sight.
  let side = sideAt(from);
  let since = from;
  for (let i = from + 1; i <= last; i++) {
    const now = sideAt(i);
    if (now === 0 || now === side) continue;
    if (side !== 0) changes.push({ at: i, to: now, held: i - since });
    side = now;
    since = i;
  }
  return { changes, side: sideAt(last) === 0 ? 0 : side };
}

/** The price against its `span`-day average: above or below, by how much, since when, and what followed before. */
function trend(dates, closes, span, after, later) {
  if (closes.length < span + SETTLED) return { available: false, needs: span + SETTLED };
  const average = averages(closes, span);
  const last = closes.length - 1;
  const { changes, side } = sideChanges(span - 1, last, i =>
    level(closes[i], average[i]) ? 0 : closes[i] > average[i] ? 1 : -1,
  );
  // Exactly on its average is on neither side: nothing to say about a crossing.
  if (side === 0) {
    return {
      available: true,
      side: 'level',
      distance: 0,
      since: null,
      settled: false,
      record: { cases: 0, after, enough: false },
    };
  }
  // Settled crossing: one after a spell on the other side, the kind the record counts and alerts are raised for.
  const latest = changes.at(-1);
  // Oldest first; recordOf leaves out cases too recent to have an "afterwards".
  const crossings = changes.filter(change => change.to === side && change.held >= SETTLED).map(change => change.at);
  return {
    available: true,
    side: side === 1 ? 'above' : 'below',
    distance: round((closes[last] / average[last] - 1) * 100),
    since: latest ? dates[latest.at] : null,
    settled: Boolean(latest) && latest.held >= SETTLED,
    record: recordOf(closes, crossings, after, later),
  };
}

/** How far the price is below its highest close of the last year, and what followed earlier falls that deep. */
function drawdown(dates, closes, { year, quarter }) {
  // "Of the last year" needs a year of closes: with fewer, an earlier high out of sight could be the real one.
  if (closes.length < year) return { available: false, needs: year };
  // Fall from the trailing year's high, on days with a full year behind them.
  const fall = Array(closes.length).fill(null);
  const highAt = Array(closes.length).fill(null);
  for (let i = year - 1; i < closes.length; i++) {
    let high = i;
    for (let j = i - year + 1; j <= i; j++) if (closes[j] >= closes[high]) high = j;
    highAt[i] = high;
    fall[i] = (closes[i] / closes[high] - 1) * 100;
  }
  const last = closes.length - 1;
  const depth = Math.floor((-fall[last] + HAIR) / 10) * 10;
  // For drawing where the last close sits in the year's range.
  const range = { low: Math.min(...closes.slice(last - year + 1)), high: closes[highAt[last]], close: closes[last] };
  const out = {
    available: true,
    below: round(fall[last]),
    high: dates[highAt[last]],
    depth: depth >= 10 ? depth : null,
    range,
  };
  if (!out.depth) return out;
  // Earlier days the fall first reached this depth after recovering to within half of it; full-year days only.
  const reached = i => fall[i] <= -depth + HAIR;
  const cases = [];
  let armed = true;
  for (let i = year; i <= last; i++) {
    if (armed && reached(i) && !reached(i - 1)) {
      cases.push(i);
      armed = false;
    } else if (!armed && fall[i] > -depth / 2 + HAIR) {
      armed = true;
    }
  }
  // The fall under way keeps the day it first went this deep, however often it hovers across the line.
  out.reached = !armed && cases.length ? dates[cases.at(-1)] : null;
  // A fall that was deeper and came back up a step is no new event (a fall begins when last within 5% of the high).
  let began = last;
  while (began > year - 1 && fall[began - 1] <= -5 + HAIR) began--;
  let lowest = 0;
  for (let k = began; k <= last; k++) lowest = Math.min(lowest, fall[k]);
  out.deepest = depth >= Math.floor((-lowest + HAIR) / 10) * 10;
  return { ...out, record: recordOf(closes, cases, 'quarter', quarter) };
}

/** How much the price has been swinging over the last month against what is usual for it over the last year. */
function swings(closes, { year, month }) {
  if (closes.length < year + month + 1) return { available: false, needs: year + month + 1 };
  const moves = closes.slice(1).map((close, i) => Math.log(close / closes[i]));
  // Annualised at the listing's own count of closes in a year.
  const spread = end => {
    const window = moves.slice(end - month + 1, end + 1);
    const mean = window.reduce((sum, move) => sum + move, 0) / month;
    return Math.sqrt((window.reduce((sum, move) => sum + (move - mean) ** 2, 0) / (month - 1)) * year) * 100;
  };
  const last = moves.length - 1;
  const months = Array.from({ length: year }, (_, back) => spread(last - back));
  const usual = median(months);
  const now = spread(last);
  if (!(usual > 0)) return { available: false, needs: null };
  const ratio = now / usual;
  return {
    available: true,
    now: round(now),
    usual: round(usual),
    level: ratio >= 1.5 ? 'unsettled' : ratio <= 0.67 ? 'calm' : 'usual',
  };
}

/**
 * The last month's average volume against the year's median month, with the month's move. None when the service
 * reports no volume (or only zeros, as for many funds). Described, never counted in the reading.
 */
function volume(closes, volumes, { year, month }) {
  const needs = year + month;
  if (volumes.length < needs) return { available: false, needs };
  // A day without a reported volume, or with none at all, is a gap rather than a quiet day.
  const recent = volumes.slice(-needs).map(v => (typeof v === 'number' && v > 0 ? v : null));
  const reported = list => list.filter(v => v !== null).length;
  // A few gaps are holidays; many mean no volume is kept, which is no reading of how busy it was.
  if (reported(recent) < needs * 0.9 || reported(recent.slice(-month)) < month * 0.8) {
    return { available: false, needs: null };
  }
  const mean = end => {
    const window = recent.slice(end - month + 1, end + 1).filter(v => v !== null);
    return window.length ? window.reduce((sum, v) => sum + v, 0) / window.length : 0;
  };
  const last = recent.length - 1;
  const months = Array.from({ length: year }, (_, back) => mean(last - back));
  const usual = median(months);
  const now = mean(last);
  if (!(usual > 0)) return { available: false, needs: null };
  const ratio = now / usual;
  const level = ratio >= 1.5 ? 'busy' : ratio <= 0.67 ? 'quiet' : 'usual';
  const move = closes.at(-1) / closes.at(-1 - month) - 1;
  return {
    available: true,
    ratio: round(ratio, 2),
    level,
    ...(level === 'busy' ? { price: move >= 0.01 ? 'up' : move <= -0.01 ? 'down' : 'flat' } : {}),
  };
}

/** The 50-day average against the 200-day one: which side, since when, and what followed earlier crossings. */
function cross(dates, closes, later) {
  const needs = 200 + SETTLED;
  if (closes.length < needs) return { available: false, needs };
  const fast = averages(closes, 50);
  const slow = averages(closes, 200);
  const last = closes.length - 1;
  const { changes, side } = sideChanges(199, last, i => (level(fast[i], slow[i]) ? 0 : fast[i] > slow[i] ? 1 : -1));
  if (side === 0) {
    return {
      available: true,
      side: 'level',
      distance: 0,
      since: null,
      record: { cases: 0, after: 'quarter', enough: false },
    };
  }
  return {
    available: true,
    side: side === 1 ? 'above' : 'below',
    distance: round((fast[last] / slow[last] - 1) * 100),
    since: changes.length ? dates[changes.at(-1).at] : null,
    record: recordOf(
      closes,
      changes.filter(change => change.to === side).map(change => change.at),
      'quarter',
      later,
    ),
  };
}

/** The fewest votes a reading is made from. */
const MIN_VOTES = 3;
/** Past these shares of the votes (buys less sells, over all votes) the reading has a direction, or a strong one. */
export const READING_EDGES = { lean: 0.1, strong: 0.5 };

/**
 * The indicators' votes and their reading, by fixed rules: price against each average, the 50-day against the 200-day,
 * a strong run votes sell and a weak one buy, the month's move at 1% or more. The 20-day counts only once the 50-day is
 * known. Buys less sells over all votes: 0.5 or more is strong, 0.1 or more a direction. Never a forecast.
 */
export function readingOf(signals) {
  const side = value => (value?.available ? ({ above: 'buy', below: 'sell' }[value.side] ?? 'neutral') : null);
  const votes = [
    ['trend200', side(signals.trend200)],
    ['trend50', side(signals.trend50)],
    ['cross', side(signals.cross)],
    ['trend20', signals.trend50?.available ? side(signals.trend20) : null],
    [
      'strength',
      signals.strength?.available ? { weak: 'buy', strong: 'sell', middle: 'neutral' }[signals.strength.run] : null,
    ],
    ['pace', signals.pace?.available ? { up: 'buy', down: 'sell', flat: 'neutral' }[signals.pace.lean] : null],
  ].flatMap(([id, vote]) => (vote ? [{ id, vote }] : []));
  if (votes.length < MIN_VOTES) return { available: false, votes };
  const count = vote => votes.filter(entry => entry.vote === vote).length;
  const score = (count('buy') - count('sell')) / votes.length;
  const label =
    score >= READING_EDGES.strong
      ? 'strongBuy'
      : score >= READING_EDGES.lean
        ? 'buy'
        : score <= -READING_EDGES.strong
          ? 'strongSell'
          : score <= -READING_EDGES.lean
            ? 'sell'
            : 'neutral';
  return {
    available: true,
    label,
    score: round(score, 2),
    buy: count('buy'),
    sell: count('sell'),
    neutral: count('neutral'),
    votes,
  };
}

/** The last year's closes with their 50- and 200-day averages, for drawing (null where an average isn't known yet). */
function yearOf(dates, closes, year) {
  const fast = averages(closes, 50);
  const slow = averages(closes, 200);
  const from = Math.max(0, closes.length - year);
  const tidy = value => (value === null ? null : Number(value.toPrecision(7)));
  return {
    dates: dates.slice(from),
    close: closes.slice(from).map(tidy),
    average50: fast.slice(from).map(tidy),
    average200: slow.slice(from).map(tidy),
  };
}

/** The moves the strength reading looks back over, and how many closes it needs before its record means anything. */
const STRENGTH_SPAN = 14;
const STRENGTH_NEEDS = 60;

/**
 * Gains as a share of gains and losses over exactly the last fourteen moves, 0 to 100 (50 when nothing moved).
 * 70 or more is a strong run, 30 or less a weak one; the record counts entries after a return to 50.
 */
function strength(dates, closes, later) {
  if (closes.length < STRENGTH_NEEDS) return { available: false, needs: STRENGTH_NEEDS };
  // Summed afresh each day: a running total would drift, and tiny prices must read like large ones.
  const index = Array(closes.length).fill(null);
  for (let i = STRENGTH_SPAN; i < closes.length; i++) {
    let gain = 0;
    let loss = 0;
    for (let k = i - STRENGTH_SPAN + 1; k <= i; k++) {
      const move = closes[k] - closes[k - 1];
      if (move > 0) gain += move;
      else loss -= move;
    }
    index[i] = gain + loss > 0 ? (100 * gain) / (gain + loss) : 50;
  }
  const runOf = value => (value >= 70 - HAIR ? 'strong' : value <= 30 + HAIR ? 'weak' : 'middle');
  const last = closes.length - 1;
  const run = runOf(index[last]);
  const out = { available: true, value: Math.round(index[last]), run };
  if (run === 'middle') return out;
  // The first readings lean on too few closes to count.
  const cases = [];
  let armed = true;
  for (let i = STRENGTH_SPAN * 2; i <= last; i++) {
    const inRun = runOf(index[i]) === run;
    if (armed && inRun && runOf(index[i - 1]) !== run) {
      cases.push(i);
      armed = false;
    } else if (!armed && (run === 'strong' ? index[i] <= 50 : index[i] >= 50)) {
      armed = true;
    }
  }
  return {
    ...out,
    since: !armed && cases.length ? dates[cases.at(-1)] : null,
    record: recordOf(closes, cases, 'month', later),
  };
}

/** The move over the last month, and how it ranks among the listing's month-long moves of the last year. */
function pace(closes, { year, month }) {
  if (closes.length < year + month) return { available: false, needs: year + month };
  const last = closes.length - 1;
  const moveAt = i => (closes[i] / closes[i - month] - 1) * 100;
  const now = moveAt(last);
  let smaller = 0;
  for (let i = last - year + 1; i <= last; i++) if (moveAt(i) < now - HAIR) smaller++;
  // Decided on the exact move, not a rounded one, with a hair's tolerance so exactly 1% counts.
  const lean = now >= 1 - HAIR ? 'up' : now <= -1 + HAIR ? 'down' : 'flat';
  return { available: true, move: round(now), lean, rank: Math.round((smaller / (year - 1)) * 100) };
}

/** Closes per year, quarter and month, read from the listing's dates (its pace so far, before a year of history). */
export function calendarOf(dates) {
  if (dates.length < 2) return USUAL_CALENDAR;
  const last = Date.parse(dates.at(-1));
  const days = (last - Date.parse(dates[0])) / DAY;
  const counted =
    days >= 365 ? dates.filter(date => last - Date.parse(date) < 365 * DAY).length : (dates.length / (days + 1)) * 365;
  const year = Math.min(366, Math.max(200, Math.round(counted)));
  return { year, quarter: Math.round(year / 4), month: Math.round(year / 12) };
}

/**
 * `points`: daily closes, oldest first, `{ date: 'YYYY-MM-DD', close }` (non-positive closes are dropped). Closes older
 * than a week before `today` are not presented as the present. `calendar` is read from the dates when not given.
 */
export function listingSignals(points, today, calendar = null) {
  const rows = (Array.isArray(points) ? points : []).filter(
    point =>
      typeof point?.date === 'string' &&
      typeof point.close === 'number' &&
      Number.isFinite(point.close) &&
      point.close > 0,
  );
  const dates = rows.map(row => row.date);
  const closes = rows.map(row => row.close);
  const volumes = rows.map(row => (typeof row.volume === 'number' && Number.isFinite(row.volume) ? row.volume : null));
  const asOf = dates.at(-1) ?? null;
  const stale = !asOf || Date.parse(today) - Date.parse(asOf) > 7 * DAY;
  if (stale) return { asOf, days: closes.length, stale: true, signals: null };
  const kept = calendar ?? calendarOf(dates);
  const signals = {
    trend200: trend(dates, closes, 200, 'quarter', kept.quarter),
    trend50: trend(dates, closes, 50, 'month', kept.month),
    drawdown: drawdown(dates, closes, kept),
    swings: swings(closes, kept),
    volume: volume(closes, volumes, kept),
    strength: strength(dates, closes, kept.month),
    pace: pace(closes, kept),
    // Counted in the reading, without a tile of its own.
    trend20: trend(dates, closes, 20, 'month', kept.month),
    cross: cross(dates, closes, kept.quarter),
  };
  return {
    asOf,
    days: closes.length,
    stale: false,
    signals,
    reading: readingOf(signals),
    chart: yearOf(dates, closes, kept.year),
  };
}
