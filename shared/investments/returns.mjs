// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Time- and money-weighted returns from daily values and flows. A deposit is never a gain, so both need complete cash
// movements: callers pass only dates where those are known.
import { daysBetween } from '../core/period.mjs';

// How far apart the two ends of one move may be: a transfer fee or an exchange rate of the day.
const SAME_MOVE = 0.01;

/**
 * Money in and out between two dates, each kept whole. A move between your own accounts cancels out: money leaving one
 * and as much arriving in another. Different amounts are separate deposits and withdrawals.
 * @param {{ date: string, amount: number, account?: string }[]} flows
 */
function gross(flows) {
  return (/** @type {string} */ after, /** @type {string} */ upTo) => {
    const between = flows.filter(f => f.date > after && f.date <= upTo);
    const arrived = between.filter(f => f.amount > 0);
    let into = arrived.reduce((sum, f) => sum + f.amount, 0);
    let out = 0;
    for (const f of between) {
      if (f.amount >= 0) continue;
      const left = -f.amount;
      out += left;
      const apart = other => Math.abs(other.amount - left);
      const match = arrived
        .filter(o => o.account !== f.account && apart(o) <= SAME_MOVE * Math.max(o.amount, left))
        .sort((a, b) => apart(a) - apart(b))[0];
      if (!match) continue;
      arrived.splice(arrived.indexOf(match), 1);
      const moved = Math.min(match.amount, left);
      into -= moved;
      out -= moved;
    }
    return { into, out };
  };
}

/** Time-weighted return and a growth index from 100. `values` oldest first; `flows` with money in as positive. */
export function timeWeighted(values, flows) {
  if (values.length < 2) return null;
  const between = gross(flows);
  let growth = 1;
  const series = [{ date: values[0].date, value: 100 }];
  for (let i = 1; i < values.length; i++) {
    const previous = values[i - 1];
    const current = values[i];
    // Flows between two value dates (markets closed) count on the later one: money in at its start, so a deposit
    // takes part in that day's move (10,000 added to 100 on a day up 1% is 1%, not 101%), and money out at its end, so
    // a withdrawal is measured after the move it was part of.
    const { into, out } = between(previous.date, current.date);
    const base = previous.value + into;
    if (base > 0) growth *= (current.value + out) / base;
    series.push({ date: current.date, value: growth * 100 });
  }
  return { percent: (growth - 1) * 100, series };
}

/**
 * Rounded to the currency's minor unit as the app formats it: halves away from zero, with a nudge so float error
 * doesn't turn half a unit into less. Zero is a plain zero.
 */
function rounded(value, precision) {
  const scale = 10 ** precision;
  return (Math.sign(value) * Math.round(Math.abs(value) * scale + 1e-6)) / scale + 0;
}

/**
 * Each day's change in money and percent with flows taken out, as `timeWeighted` does. Values carry fractions of a
 * minor unit, so only the result is rounded (a deposit-only day is exactly zero); `exact` is unrounded for summing.
 */
export function dailyChanges(values, flows, precision = 2) {
  const between = gross(flows);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const previous = values[i - 1];
    const current = values[i];
    const flow = between(previous.date, current.date);
    const exact = current.value - (flow.into - flow.out) - previous.value;
    // Against what was there once the day's money in had arrived, as in timeWeighted.
    const base = previous.value + flow.into;
    out.push({
      date: current.date,
      change: rounded(exact, precision),
      exact,
      percent: base > 0 ? (exact / base) * 100 : null,
    });
  }
  return out;
}

/** One month of daily changes: money gained, return compounded from the days (null if none), days up and down. */
export function monthOfChanges(days, month, precision = 2) {
  const inMonth = days.filter(day => day.date.startsWith(month));
  const measured = inMonth.filter(day => day.percent !== null);
  return {
    month,
    days: inMonth.length,
    // The unrounded changes added up and rounded once, so fractions of a minor unit aren't lost day by day.
    change: rounded(
      inMonth.reduce((sum, day) => sum + (day.exact ?? day.change), 0),
      precision,
    ),
    percent: measured.length ? (measured.reduce((growth, day) => growth * (1 + day.percent / 100), 1) - 1) * 100 : null,
    up: inMonth.filter(day => day.change > 0).length,
    down: inMonth.filter(day => day.change < 0).length,
  };
}

/** Money-weighted return (null when no rate fits); `percent` is for the period, never annualised from a few weeks. */
export function moneyWeighted(values, flows) {
  if (values.length < 2) return null;
  const start = values[0];
  const end = values.at(-1);
  const span = daysBetween(start.date, end.date);
  if (span <= 0) return null;
  // Solved for the whole period's rate, each move at its share of the period: a strong few weeks (+30% in ten days)
  // has a rate there even when, made yearly, it is beyond any bound.
  const moves = [
    { t: 0, amount: -start.value },
    ...flows
      .filter(f => f.date > start.date && f.date <= end.date)
      .map(f => ({ t: daysBetween(start.date, f.date) / span, amount: -f.amount })),
    { t: 1, amount: end.value },
  ];
  const npv = rate => moves.reduce((s, m) => s + m.amount / (1 + rate) ** m.t, 0);
  let low = -0.9999;
  let high = 1;
  while (npv(low) * npv(high) > 0 && high < 1e6) high *= 10;
  if (npv(low) * npv(high) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (npv(low) * npv(middle) <= 0) high = middle;
    else low = middle;
  }
  const period = (low + high) / 2;
  // Made yearly only while that means something: a few weeks' rate compounded to a year can run to infinity.
  const yearly = ((1 + period) ** (365 / span) - 1) * 100;
  return { yearly: Number.isFinite(yearly) && yearly < 1e6 ? yearly : null, percent: period * 100 };
}

/**
 * Several accounts' daily values added up, each carried forward on days it has no value, except past money moved in
 * or out of it (`flowsList`, one list per account): such a day is left out.
 */
export function combineValues(seriesList, flowsList = []) {
  const dates = [...new Set(seriesList.flatMap(s => s.map(p => p.date)))].sort();
  const pointers = seriesList.map(() => 0);
  const last = seriesList.map(() => null);
  const lastDate = seriesList.map(() => null);
  // An account's last value stands for a later day only while no money moved in or out of it since: otherwise that
  // day would count the movement without the value it changed.
  const moved = (i, date) => (flowsList[i] ?? []).some(f => f.date > lastDate[i] && f.date <= date);
  return dates
    .map(date => {
      seriesList.forEach((series, i) => {
        while (pointers[i] < series.length && series[pointers[i]].date <= date) {
          last[i] = series[pointers[i]].value;
          lastDate[i] = series[pointers[i]++].date;
        }
      });
      const complete = last.every((v, i) => v !== null && (lastDate[i] === date || !moved(i, date)));
      return { date, value: last.reduce((s, v) => s + (v ?? 0), 0), complete };
    })
    .filter(p => p.complete)
    .map(({ date, value }) => ({ date, value }));
}

/** A price series as growth from 100, for comparing with a portfolio. */
export function rebased(rows) {
  if (!rows.length) return null;
  const first = Number(rows[0].adjClose);
  const series = rows.map(r => ({ date: r.date, value: (Number(r.adjClose) / first) * 100 }));
  return { percent: series.at(-1).value - 100, series };
}

/** Daily closes at each day's rates per euro; a day without a rate is dropped, never given another day's rate. */
export function convertRows(rows, from, to, ratesOn) {
  if (from === to) return rows;
  return rows.flatMap(row => {
    const rates = ratesOn(row.date) ?? {};
    const a = Number(rates[from]);
    const b = Number(rates[to]);
    if (!(a > 0 && b > 0)) return [];
    return [{ ...row, adjClose: String(Number(((Number(row.adjClose) / a) * b).toPrecision(12))) }];
  });
}

/** A benchmark in the reporting currency, or null when any day lacks a rate (dropping days would skew the period). */
export function benchmarkIn(rows, from, to, ratesOn) {
  if (from === to) return rows;
  const converted = convertRows(rows, from, to, ratesOn);
  return converted.length === rows.length && rows.length >= 2 ? converted : null;
}

/** A series on another series' dates, using the latest earlier value, so two lines share one axis. */
export function alignTo(dates, series) {
  let i = 0;
  let last = series[0]?.value ?? null;
  return dates.map(date => {
    while (i < series.length && series[i].date <= date) last = series[i++].value;
    return { date, value: last };
  });
}

/** Monthly returns from a growth index, each from the previous month's last value; a partial first month is partial. */
export function monthlyReturns(series) {
  if (series.length < 2) return [];
  const ends = new Map();
  for (const point of series) ends.set(point.date.slice(0, 7), point.value);
  // A first month holding only the starting value has nothing to measure yet.
  const first = series[0].date.slice(0, 7);
  const startOnly = series[1].date.slice(0, 7) !== first;
  const out = [];
  let before = series[0].value;
  for (const [month, end] of ends) {
    if (before > 0 && !(month === first && startOnly)) out.push({ month, percent: (end / before - 1) * 100 });
    before = end;
  }
  return out;
}

/** The return over each 12 months ending at a month's end, once a year of months is known. */
export function rollingYear(months) {
  const growth = [];
  let index = 1;
  for (const m of months) growth.push({ month: m.month, index: (index *= 1 + m.percent / 100) });
  const at = new Map(growth.map(g => [g.month, g.index]));
  const back = month => {
    const [y, mo] = month.split('-').map(Number);
    return `${y - 1}-${String(mo).padStart(2, '0')}`;
  };
  return growth
    .filter(g => at.has(back(g.month)))
    .map(g => ({ month: g.month, percent: (g.index / at.get(back(g.month)) - 1) * 100 }));
}

/** Each year's return, compounded from its months, with how many months it covers. */
export function yearlyFromMonths(months) {
  const years = new Map();
  for (const m of months) {
    const year = m.month.slice(0, 4);
    const y = years.get(year) ?? { growth: 1, months: 0 };
    years.set(year, { growth: y.growth * (1 + m.percent / 100), months: y.months + 1 });
  }
  return [...years].map(([year, y]) => ({ year, percent: (y.growth - 1) * 100, months: y.months }));
}
