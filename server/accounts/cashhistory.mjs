// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Daily balances for a synced bank account: a day between syncs is the next verified balance minus later movements,
// only where the ledger is proven complete for the stretch; anything else stays unknown rather than guessed.
import { currencies, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays, DAY } from '../../shared/core/period.mjs';
import { coveringDays, verifiedCoverage } from '../storage/evidence.mjs';

const day = value => String(value).slice(0, 10);

/**
 * @param {object} input
 * @param {{ asOf: string, amount: string, currency: string }[]} input.valuations verified balances per sync
 * @param {{ date: string, amount: string, currency: string, dateBasis: string }[]} input.ledger signed movements
 * @param {{ asOf: string, amount: string, currency: string }[]} [input.overdrafts] what was owed on the same account, as
 *   its overdraft's values: the balance is then below zero, and so may the points be
 * @param {object[]} input.coverage ledger coverage records (status, dateBasis, from, to, count, digest, observedAt)
 * @returns {{ date: string, total: string, derived?: true }[]} one point per day from `from` to `to` that is known
 */
export function cashAccountSeries({ valuations, overdrafts = [], ledger, coverage, currency, from, to }) {
  const precision = currencies[currency];
  if (precision === undefined || !from || !to || from > to) return [];
  // The last verified balance of each day, in the account currency.
  const verified = new Map();
  const owed = new Map(overdrafts.filter(v => v.currency === currency).map(v => [v.asOf, minor(v.amount, precision)]));
  for (const v of [...valuations]
    .filter(v => v.currency === currency && typeof v.amount === 'string')
    .sort((a, b) => a.asOf.localeCompare(b.asOf))) {
    verified.set(day(v.asOf), minor(v.amount, precision) - (owed.get(v.asOf) ?? 0n));
  }
  if (!verified.size) return [];
  const anchorDays = [...verified.keys()].sort();
  const movements = ledger
    .filter(r => r.currency === currency && r.dateBasis === 'booking' && typeof r.amount === 'string')
    .map(r => ({ date: r.date, amount: minor(r.amount, precision) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Checked against the ledger once for every day: that is the expensive part.
  const verifiedStretches = verifiedCoverage(ledger, coverage, currency);
  const points = [];
  const last = anchorDays.at(-1);
  // Nothing is known before the first balance or stretch, however early the period starts.
  const known = [anchorDays[0], ...verifiedStretches.map(c => addDays(c.from, -1))].sort()[0];
  let anchorAt = 0;
  let through = 0; // how many movements are on or before the day
  let sum = 0n; // and what they add up to
  const sums = new Map(); // the same, on each anchor's day
  let moved = 0n;
  let counted = 0;
  for (const anchor of anchorDays) {
    while (counted < movements.length && movements[counted].date <= anchor) moved += movements[counted++].amount;
    sums.set(anchor, moved);
  }
  for (
    let time = Date.parse(`${from > known ? from : known}T12:00:00Z`);
    time <= Date.parse(`${to}T12:00:00Z`);
    time += DAY
  ) {
    const date = new Date(time).toISOString().slice(0, 10);
    while (through < movements.length && movements[through].date <= date) sum += movements[through++].amount;
    if (verified.has(date)) {
      points.push({ date, total: toAmount(verified.get(date), precision) });
      continue;
    }
    if (date > last) continue; // after the latest sync nothing is verified yet: the account's current value stands
    while (anchorDays[anchorAt] <= date) anchorAt++;
    const anchor = anchorDays[anchorAt];
    if (!coveringDays(verifiedStretches, addDays(date, 1), anchor)) continue;
    // Worked out from records proven complete, not guessed: drawn as recorded, and said to be derived.
    points.push({ date, total: toAmount(verified.get(anchor) - (sums.get(anchor) - sum), precision), derived: true });
  }
  return points;
}

/** An overdrawn account's days as its two lines keep them: what it held, and what it owed. */
export function splitOverdraft(points) {
  const below = p => p.total.startsWith('-');
  const none = p => (0).toFixed(p.total.split('.')[1]?.length ?? 0);
  return {
    held: points.map(p => (below(p) ? { ...p, total: none(p) } : p)),
    owed: points.map(p => ({ ...p, total: below(p) ? p.total.slice(1) : none(p) })),
  };
}
