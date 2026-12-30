// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The exchange rates built into the demo: checked as the server checks them, and how long they can be used.
import { normalizeHistory, normalizeRates } from '../server/markets/fx.mjs';
import { DAY } from '../shared/core/period.mjs';

/** The server converts with no rate older than this (server/markets/fx.mjs). */
const USABLE = 7 * DAY;
/** Rates come on working days, about 250 a year. */
const YEAR_OF_DAYS = 240;

/**
 * Today's rates and the past ones, packed as a list of days and each currency's rates on them: a tenth of the size.
 * `expires` is when the server stops converting with them. Throws when they aren't fit to publish.
 */
export function packRates(latest, rows, codes, now = new Date()) {
  const expires = Date.parse(normalizeRates(latest, now).date) + USABLE;
  if (expires <= now.getTime()) throw Error('The exchange rates are out of date.');
  const known = normalizeHistory(rows, codes, now);
  const days = [...new Set(known.map(([date]) => date))].sort();
  if (days.length < YEAR_OF_DAYS) throw Error('The past exchange rates are incomplete.');
  const at = new Map(days.map((day, i) => [day, i]));
  const past = Object.fromEntries(codes.map(code => [code, days.map(() => null)]));
  for (const [date, code, rate] of known) past[code][at.get(date)] = Number(rate);
  return { latest, days, past, expires };
}
