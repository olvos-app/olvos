// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The price chart's indicators: which there are, what each needs from the history, and the periods it is worked out over.

// The library's own names, over the price itself, then in panes of their own.
export const ON_PRICE = /** @type {const} */ (['MA', 'EMA', 'BOLL', 'SAR', 'BBI']);
export const BELOW = /** @type {const} */ ([
  'VOL',
  'MACD',
  'RSI',
  'KDJ',
  'OBV',
  'CCI',
  'WR',
  'DMI',
  'ROC',
  'MTM',
  'TRIX',
  'AO',
]);
/** @typedef {typeof ON_PRICE[number] | typeof BELOW[number]} Study */
/** @typedef {Partial<Record<Study, number[]>>} Periods */

// Worked out from closes alone, and those that need volume.
const CLOSES = ['MA', 'EMA', 'BOLL', 'BBI', 'VOL', 'MACD', 'RSI', 'ROC', 'MTM', 'TRIX', 'OBV'];
const VOLUMES = ['VOL', 'OBV'];

/**
 * Whether a history can work an indicator out: some need each bar's high and low, some its volume.
 * @param {Study} study
 * @param {{ everyBar: boolean, hasVolume: boolean }} history
 */
export const canStudy = (study, { everyBar, hasVolume }) =>
  (everyBar || CLOSES.includes(study)) && (hasVolume || !VOLUMES.includes(study));

/**
 * The periods each indicator is worked out over, as the library sets them; a person may give their own. Averages take
 * any few; the others take exactly as many as they have.
 * @type {Periods}
 */
export const PERIODS = {
  MA: [5, 10, 30, 60],
  EMA: [6, 12, 20],
  BOLL: [20, 2],
  BBI: [3, 6, 12, 24],
  VOL: [5, 10, 20],
  MACD: [12, 26, 9],
  RSI: [6, 12, 24],
  KDJ: [9, 3, 3],
  CCI: [20],
  WR: [6, 10, 14],
  DMI: [14, 6],
  ROC: [12, 6],
  MTM: [12, 6],
  TRIX: [12, 9],
  AO: [5, 34],
};
const FREE = ['MA', 'EMA'];

/**
 * "20, 50, 200" as periods for an indicator, or null when it isn't a list it can take.
 * @param {Study} study
 * @param {string} text
 * @returns {number[] | null}
 */
export function periodsOf(study, text) {
  const usual = PERIODS[study];
  if (!usual) return null;
  const values = text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number);
  const whole = values.every(n => Number.isInteger(n) && n >= 1 && n <= 400);
  const count = FREE.includes(study) ? values.length >= 1 && values.length <= 5 : values.length === usual.length;
  return whole && count ? values : null;
}
