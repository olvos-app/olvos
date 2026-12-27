// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reporting periods (month, year, YTD, rolling, custom) as inclusive YYYY-MM-DD ranges.
import { appLocale } from './locale.mjs';

/** A day in milliseconds. */
export const DAY = 86_400_000;
/** How many points a longer daily history is thinned to: up to this many days arrive whole, a missing one a real gap. */
export const SERIES_POINTS = 180;
/** The calendar day on this device's clock, YYYY-MM-DD: "today" as the person sees it. */
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
/** A YYYY-MM month moved by whole months. */
export function shiftMonth(month, by) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}
/** Whole months from one YYYY-MM month to another; negative when `to` is earlier. */
export function monthsBetween(from, to) {
  const [y1, m1] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
/** Whole months from one day to a later one, by calendar month and day; never negative. */
export function wholeMonthsBetween(from, to) {
  const months = monthsBetween(from.slice(0, 7), to.slice(0, 7)) - (to.slice(8, 10) < from.slice(8, 10) ? 1 : 0);
  return Math.max(0, months);
}
/** The last day of a YYYY-MM month. */
export function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}
/** Days in a YYYY-MM month. */
export function daysInMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}
/** The calendar day in UTC, YYYY-MM-DD: for what providers date in UTC. A person's "today" is `localDate`. */
export const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);
/** A YYYY-MM-DD date moved by whole months, kept within the target month (31 Jan + 1 is 28 or 29 Feb). */
export function addMonthsClamped(date, months) {
  const target = new Date(`${date}T00:00:00Z`);
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const end = new Date(target);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const lastDay = end.getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().split('T')[0];
}
/** A YYYY-MM-DD date moved by whole days, as calendar arithmetic with no time zone. */
export function addDays(date, days) {
  const target = new Date(`${date}T00:00:00Z`);
  target.setUTCDate(target.getUTCDate() + days);
  return target.toISOString().split('T')[0];
}
/** Whole days from one YYYY-MM-DD date to another; negative when `to` is earlier, NaN when either isn't a date. */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export function periodRange(mode, anchor = localDate(), end = anchor) {
  const year = anchor.slice(0, 4),
    month = anchor.slice(0, 7);
  if (mode === 'all') return { start: '', end: '' };
  if (mode === 'year') return { start: `${year}-01-01`, end: `${year}-12-31` };
  if (mode === 'ytd') return { start: `${year}-01-01`, end: anchor };
  if (mode === 'month') {
    return { start: `${month}-01`, end: localDate(new Date(Number(year), Number(anchor.slice(5, 7)), 0)) };
  }
  // Rolling months ending on the anchor day: 3, 6 or 12 months.
  const months = { '3months': 3, '6months': 6, '12months': 12 }[mode];
  if (months) {
    // Ending on a month's last day, it is that many whole months; otherwise the day after the same day months back
    // (kept within that month, so the 31st never spills into the next one).
    const atMonthEnd = addDays(anchor, 1).slice(8) === '01';
    const start = atMonthEnd
      ? `${addMonthsClamped(`${month}-01`, 1 - months)}`
      : addDays(addMonthsClamped(anchor, -months), 1);
    return { start, end: anchor };
  }
  if (mode === '7days' || mode === '30days') {
    const d = new Date(`${anchor}T12:00:00`);
    d.setDate(d.getDate() - (mode === '7days' ? 6 : 29));
    return { start: localDate(d), end: anchor };
  }
  return { start: anchor, end: mode === 'custom' ? end : anchor };
}
export function inPeriod(date, period) {
  if (typeof period === 'string') return date.startsWith(period);
  return (!period.start || date >= period.start) && (!period.end || date <= period.end);
}
/** Which preset mode produced this range (for stepping and labels), or 'custom'. */
export function modeOf(range, today = localDate()) {
  if (!range.start && !range.end) return 'all';
  if (range.start === range.end) return 'day';
  for (const mode of ['month', 'year']) {
    const r = periodRange(mode, range.start);
    if (r.start === range.start && r.end === range.end) return mode;
  }
  for (const mode of ['ytd', '7days', '30days', '3months', '6months', '12months']) {
    const r = periodRange(mode, today);
    if (r.start === range.start && r.end === range.end) return mode;
  }
  return 'custom';
}
export function shiftPeriod(range, mode, direction) {
  if (!range.start || !range.end) return range;
  const start = new Date(`${range.start}T12:00:00`),
    end = new Date(`${range.end}T12:00:00`);
  if (mode === 'month') {
    const d = new Date(start.getFullYear(), start.getMonth() + direction, 1);
    return periodRange('month', localDate(d));
  }
  if (mode === 'year') return periodRange('year', `${start.getFullYear() + direction}-01-01`);
  const days =
    Math.round(
      (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) -
        Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) /
        DAY,
    ) + 1;
  start.setDate(start.getDate() + days * direction);
  end.setDate(end.getDate() + days * direction);
  return { start: localDate(start), end: localDate(end) };
}
/** The period in words. `allTime` is what an open range is called, in the page's language. */
export function formatPeriod(range, allTime = 'All time') {
  if (!range.start || !range.end) return allTime;
  const start = new Date(`${range.start}T12:00:00`),
    end = new Date(`${range.end}T12:00:00`);
  // A whole calendar month or year is said by its name ("October 2026", "2026"), as people say it.
  const lastOfMonth = new Date(end.getFullYear(), end.getMonth() + 1, 0, 12).getDate();
  const wholeMonths = start.getDate() === 1 && end.getDate() === lastOfMonth;
  if (wholeMonths && start.getFullYear() === end.getFullYear()) {
    if (start.getMonth() === end.getMonth()) {
      return new Intl.DateTimeFormat(appLocale(), { month: 'long', year: 'numeric' }).format(start);
    }
    if (start.getMonth() === 0 && end.getMonth() === 11) return String(start.getFullYear());
  }
  const fmt = new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  if (range.start === range.end) return fmt.format(start);
  return fmt.formatRange(start, end);
}
/**
 * The pay period holding `anchor`: from the payday on or before it to the day before the next one. `pay` is
 * `{ dates, next }`: the days the pay arrived and the next expected one. While a pay is late, the period runs on to
 * the anchor. Null before the first payday seen.
 */
export function payPeriod(pay, anchor = localDate()) {
  const dates = pay?.dates ?? [];
  const index = dates.findLastIndex(date => date <= anchor);
  if (index < 0) return null;
  const following = dates[index + 1] ?? pay.next;
  const end = following ? addDays(following, -1) : anchor;
  return { start: dates[index], end: end < anchor && index === dates.length - 1 ? anchor : end };
}
/** Whether `range` is a whole pay period. */
export function isPayPeriod(range, pay) {
  if (!range.start || !pay?.dates?.includes(range.start)) return false;
  const period = payPeriod(pay, range.start);
  if (period.end === range.end) return true;
  // The latest period's end moves on while its pay is late; a shorter range from that payday is someone's own.
  if (range.start === pay.dates.at(-1)) return !!pay.next && range.end >= addDays(pay.next, -1);
  // A pay that came a few days early ends the period chosen before it sooner: that range is still this pay period.
  return range.end > period.end && daysBetween(period.end, range.end) <= 7;
}
/** The pay period before or after `range` (one of them), or null past the first or the current one. */
export function shiftPayPeriod(range, pay, direction, today = localDate()) {
  const index = pay.dates.indexOf(range.start);
  const date = pay.dates[index + direction];
  if (index < 0 || !date) return null;
  return direction > 0 && date === pay.dates.at(-1) ? payPeriod(pay, today) : payPeriod(pay, date);
}
