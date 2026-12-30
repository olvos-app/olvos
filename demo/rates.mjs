// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The exchange rates built into the demo: checked as the server checks them, and how long they can be used.
import { normalizeHistory, normalizeRates } from '../server/markets/fx.mjs';
import { DAY } from '../shared/core/period.mjs';

/** The server converts with no rate older than this (server/markets/fx.mjs). */
const USABLE = 7 * DAY;
/** Rates come on working days, some 270 in the 400 days asked for, and pause for a few days at most. */
const ENOUGH_DAYS = 240;
const PAUSE = 7 * DAY;

/**
 * Today's rates and the past ones since a day, packed as a list of days and each currency's rates on them: a tenth of
 * the size. `expires` is when the server stops converting with them. Throws when they aren't fit to publish: too old, or
 * a currency with a rate today whose past ones don't run from that day until now without a longer pause.
 */
export function packRates(latest, rows, codes, since, now = new Date()) {
  const { date: newest, rates } = normalizeRates(latest, now);
  const expires = Date.parse(newest) + USABLE;
  if (expires <= now.getTime()) throw Error('The exchange rates are out of date.');
  const known = normalizeHistory(rows, codes, now).filter(([date]) => date >= since);
  const days = [...new Set(known.map(([date]) => date))].sort();
  const at = new Map(days.map((day, i) => [day, i]));
  const past = Object.fromEntries(codes.map(code => [code, days.map(() => null)]));
  for (const [date, code, rate] of known) past[code][at.get(date)] = Number(rate);
  for (const code of codes.filter(each => rates[each])) {
    const has = days.filter((_, i) => past[code][i] !== null);
    const whole =
      has.length >= ENOUGH_DAYS &&
      [since, ...has, newest].every((day, i, all) => i === 0 || Date.parse(day) - Date.parse(all[i - 1]) <= PAUSE);
    if (!whole) throw Error(`The past exchange rates of ${code} are incomplete.`);
  }
  return { latest, days, past, expires };
}
