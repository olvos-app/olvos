// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment plan: each line buys on a schedule, holding money in reserve until the minimum trade is reached.
// Months are assumed to go as planned; a logged amount records only a month that went differently.
import { DAY, daysInMonth, monthsBetween, shiftMonth } from '../core/period.mjs';

/** How often a line buys, and roughly how many buys that makes in a month (for splitting a budget). */
export const EVERY = {
  day: { unit: 'day', perMonth: 365.25 / 12 },
  week: { unit: 'week', perMonth: 52.1775 / 12 },
  fortnight: { unit: 'week', perMonth: 26.08875 / 12 },
  month: { unit: 'month', perMonth: 1 },
};

/** How many weeks or months apart a line may buy: every 2 to 8 weeks, every 2 to 12 months. */
export const INTERVALS = { week: 8, month: 12 };
/** Which week of the month a monthly line buys in when it names a weekday: the first to the fourth, or the last. */
export const NTH = [1, 2, 3, 4, -1];
/** A monthly line on day 31 buys on the month's last day. */
export const LAST_DAY = 31;

const date = (month, day) => `${month}-${String(day).padStart(2, '0')}`;
const weekday = iso => new Date(`${iso}T12:00:00Z`).getUTCDay();
const dayNumber = iso => Math.round(Date.parse(`${iso}T12:00:00Z`) / DAY);

// Sums of decimal amounts, without what binary fractions leave behind (three times 10.10 is 30.30).
const exact = value => Math.round(value * 1e6) / 1e6;
const total = amounts => exact(amounts.reduce((sum, amount) => sum + amount, 0));

/**
 * A line without a frequency is monthly: its `monthly` amount is one buy a month. `interval` spaces weekly and monthly
 * buys (every 3 weeks, every 6 months; two weeks is also `fortnight`), and `nth` makes a monthly line buy on a weekday
 * of one week of the month (the first Monday, the last Friday) instead of a date.
 */
export const normalise = line => {
  const every = Object.hasOwn(EVERY, line.every) ? line.every : 'month';
  const most = INTERVALS[every];
  const interval = most && Number.isInteger(line.interval) ? Math.min(Math.max(line.interval, 1), most) : 1;
  return {
    ...line,
    every,
    interval,
    nth: every === 'month' && NTH.includes(line.nth) ? line.nth : null,
    perBuy: line.perBuy ?? line.monthly ?? 0,
    day: line.day ?? 1,
  };
};

/** Roughly how many buys a line makes in a month, for turning amounts per buy into amounts per month. */
export const perMonthOf = input => {
  const line = normalise(input);
  return EVERY[line.every].perMonth / line.interval;
};

/** Weeks between buys: two for `fortnight`, the interval for weekly lines. */
const weeksApart = line => (line.every === 'fortnight' ? 2 : line.interval);

/** The `nth` weekday (0 is Sunday) of `month`, or its last one for -1. */
export function nthWeekday(month, nth, day) {
  const matching = Array.from({ length: daysInMonth(month) }, (_, i) => date(month, i + 1)).filter(
    d => weekday(d) === day,
  );
  return nth === -1 ? matching.at(-1) : matching[nth - 1];
}

/** The first date in `month` that falls on `day` of the week: where a two-weekly line starts counting. */
export const firstWeekday = (month, day) => {
  for (let d = 1; d <= 7; d++) if (weekday(date(month, d)) === day) return date(month, d);
  return date(month, 1);
};

/** The dates a line buys on in `month`, by its schedule; lines more than a week or month apart count from `anchor`. */
export function buyDates(input, month) {
  const line = normalise(input);
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => date(month, i + 1));
  if (line.every === 'day') return days;
  if (line.every === 'month') {
    if (line.interval > 1) {
      const apart = monthsBetween(line.anchor?.slice(0, 7) ?? line.startMonth ?? month, month);
      if (apart < 0 || apart % line.interval !== 0) return [];
    }
    if (line.nth !== null) {
      const when = nthWeekday(month, line.nth, line.day);
      return when ? [when] : [];
    }
    const day = line.day >= LAST_DAY ? daysInMonth(month) : Math.min(Math.max(1, line.day), 28);
    return [date(month, day)];
  }
  const step = weeksApart(line);
  if (step === 1) return days.filter(d => weekday(d) === line.day);
  const anchor = dayNumber(line.anchor ?? firstWeekday(line.startMonth ?? month, line.day));
  return days.filter(d => dayNumber(d) >= anchor && (dayNumber(d) - anchor) % (7 * step) === 0);
}

/** One month of buys from a starting reserve: each buy adds to what waits, and goes in once it reaches the minimum. */
function runMonth(line, reserve, month) {
  let waiting = reserve;
  const buys = buyDates(line, month).map(when => {
    waiting = exact(waiting + line.perBuy);
    const amount = waiting >= line.minTrade && waiting > 0 ? waiting : 0;
    waiting = exact(waiting - amount);
    return { date: when, amount };
  });
  return { buys, setAside: exact(buys.length * line.perBuy) };
}

/** One month as it went: a logged amount in place of the planned one, and what then waits. */
function passMonth(line, log, reserve, month) {
  const { buys, setAside } = runMonth(line, reserve, month);
  const planned = total(buys.map(b => b.amount));
  const logged = log[month]?.[line.id];
  const amount = logged ?? planned;
  const available = exact(reserve + setAside);
  return {
    buys,
    setAside,
    planned,
    logged: logged !== undefined,
    amount,
    available,
    reserveOut: Math.max(0, exact(available - amount)),
  };
}
/** What waits at the start of `month`, from the line's first one. */
function reserveBefore(line, log, month) {
  let reserve = line.reserve ?? 0;
  for (let m = line.startMonth; m < month; m = shiftMonth(m, 1)) reserve = passMonth(line, log, reserve, m).reserveOut;
  return reserve;
}

/** What one line does in `month`, given the reserve built up since it started. */
export function lineMonth(input, log, month) {
  const line = normalise(input);
  const reserve = reserveBefore(line, log, month);
  const { buys, setAside, planned, logged, amount, available, reserveOut } = passMonth(line, log, reserve, month);
  return {
    ...line,
    monthly: setAside,
    buys,
    reserveIn: reserve,
    available,
    amount,
    planned,
    logged,
    action: amount > 0 ? 'invest' : 'wait',
    reserveOut,
    // Buys until the minimum is reached, counting the next one as the first.
    buysToTrade: amount > 0 || line.perBuy <= 0 ? null : Math.ceil((line.minTrade - available) / line.perBuy),
  };
}

/**
 * What one line goes on to invest in each of `months` calendar months from `month`, by its schedule: buy dates, the
 * minimum trade and the reserve, as `lineMonth` works them out (one engine, so the projection and the plan agree).
 * `log` holds months already known; later months follow the plan. Each entry is { month, amount }.
 */
export function projectLine(input, log, month, months) {
  const line = normalise(input);
  let reserve = reserveBefore(line, log, month);
  const out = [];
  for (let i = 0, m = month; i < months; i++, m = shiftMonth(m, 1)) {
    if (line.startMonth > m) {
      out.push({ month: m, amount: 0, buys: [] });
      continue;
    }
    const { buys, amount, logged, reserveOut } = passMonth(line, log, reserve, m);
    reserve = reserveOut;
    out.push({ month: m, amount, buys, logged });
  }
  return out;
}

/** The whole plan for a month: each line, the total, how much goes to each platform, and each day's buys. */
export function planMonth(lines, log, month) {
  const rows = lines.filter(l => l.startMonth <= month).map(l => lineMonth(l, log, month));
  const groups = new Map();
  for (const row of rows) groups.set(row.group || '', exact((groups.get(row.group || '') ?? 0) + row.amount));
  // Days only follow the plan: a logged month has no dates to put its amount on.
  const days = new Map();
  for (const row of rows.filter(r => !r.logged)) {
    for (const buy of row.buys.filter(b => b.amount > 0)) {
      days.set(buy.date, exact((days.get(buy.date) ?? 0) + buy.amount));
    }
  }
  return {
    month,
    rows,
    invest: total(rows.map(r => r.amount)),
    reserve: total(rows.map(r => r.reserveOut)),
    monthly: total(rows.map(r => r.monthly)),
    groups: [...groups].map(([group, amount]) => ({ group, amount })),
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([when, amount]) => ({ date: when, amount })),
  };
}

/** Lines at a new start: the reserve so far becomes their starting reserve, so edits don't rewrite past months. */
export function rebase(lines, log, month) {
  return lines.map(l =>
    l.startMonth < month ? { ...l, reserve: lineMonth(l, log, month).reserveIn, startMonth: month } : l,
  );
}

/** A budget split by weight into one amount per buy for each line, rounded to the currency's decimals (`places`). */
export function splitBudget(amount, every, lines, places = 2) {
  const monthly = amount * (EVERY[every] ?? EVERY.month).perMonth;
  const unit = 10 ** places;
  return lines.map(l => Math.round(((monthly * (l.weight ?? 0)) / 100 / perMonthOf(l)) * unit) / unit);
}
