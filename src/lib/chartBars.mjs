// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The price chart's bars, worked out from a listing's history: one a day (or within it), by week or by month.
import { appLocale } from '../../shared/core/locale.mjs';
import { DAY } from '../../shared/core/period.mjs';

export const EVERY = /** @type {const} */ (['day', 'week', 'month']);
/** @typedef {typeof EVERY[number]} Every */
/** @typedef {import('klinecharts').KLineData} Bar */
/**
 * @typedef {{ date: string, time?: string, close: number, open?: number, high?: number, low?: number, volume?: number }} PricePoint
 */

/**
 * A point's moment: its own midnight in UTC, or its time within the day.
 * @param {{ date: string, time?: string }} point
 */
export const stamp = point =>
  Date.parse(point.time ? `${point.date.slice(0, 10)}T${point.time}:00Z` : `${point.date.slice(0, 10)}T00:00:00Z`);

/**
 * The history as bars, oldest first. One with only a close is a point on the line (the chart is then an area, never
 * candles).
 * @param {PricePoint[]} points
 * @returns {Bar[]}
 */
export const barsOf = points =>
  points
    .filter(p => Number.isFinite(p.close))
    .map(p => ({
      timestamp: stamp(p),
      open: p.open ?? p.close,
      high: p.high ?? p.close,
      low: p.low ?? p.close,
      close: p.close,
      volume: p.volume ?? 0,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

/**
 * Whether the bars are whole days, close enough together to group by week or month.
 * @param {Bar[]} bars
 * @param {{ time?: string }[]} points
 */
export const areDaily = (bars, points) =>
  bars.length > 2 &&
  !points.some(p => p.time) &&
  (bars.at(-1).timestamp - bars[0].timestamp) / (bars.length - 1) < 2.5 * DAY;

/**
 * Daily bars gathered into weeks (from Monday) or months: the open of the first day, the close of the last, the high
 * and low between, and the volume of all.
 * @param {Bar[]} days
 * @param {'week' | 'month'} every
 * @returns {Bar[]}
 */
export function gathered(days, every) {
  const out = [];
  let key = '';
  for (const bar of days) {
    const at = new Date(bar.timestamp);
    const monday = new Date(bar.timestamp - ((at.getUTCDay() + 6) % 7) * DAY);
    const now = every === 'month' ? `${at.getUTCFullYear()}-${at.getUTCMonth()}` : monday.toISOString().slice(0, 10);
    const open = out.at(-1);
    if (now !== key || !open) {
      key = now;
      out.push({ ...bar });
    } else {
      open.high = Math.max(open.high, bar.high);
      open.low = Math.min(open.low, bar.low);
      open.close = bar.close;
      open.volume = (open.volume ?? 0) + (bar.volume ?? 0);
    }
  }
  return out;
}

/**
 * Trades by the day they were made, whatever the chart's bars span.
 * @template {{ date: string }} T
 * @param {T[]} trades
 * @returns {{ date: string, trades: T[] }[]}
 */
export function tradesByDay(trades) {
  const days = new Map();
  for (const trade of trades) {
    const date = trade.date.slice(0, 10);
    days.set(date, [...(days.get(date) ?? []), trade]);
  }
  return [...days].map(([date, trades]) => ({ date, trades }));
}

/**
 * A time axis label from the library's template: a year, a month, a day or a time of day, in the browser's locale.
 * @param {number} timestamp
 * @param {string} template
 */
export function axisDate(timestamp, template) {
  const options = template.includes('HH')
    ? { hour: '2-digit', minute: '2-digit' }
    : template === 'YYYY'
      ? { year: 'numeric' }
      : template === 'YYYY-MM'
        ? // A month on its own, and its year where a new year begins.
          new Date(timestamp).getUTCMonth() === 0
          ? { month: 'short', year: 'numeric' }
          : { month: 'short' }
        : { month: 'short', day: 'numeric' };
  return new Intl.DateTimeFormat(appLocale(), { ...options, timeZone: 'UTC' }).format(timestamp);
}
