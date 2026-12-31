// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Daily balances for a synced bank account: a day between syncs is the next verified balance minus later movements,
// only where the ledger is proven complete for the stretch; anything else stays unknown rather than guessed.
import { currencies, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays, DAY } from '../../shared/core/period.mjs';
import { coveredLedger } from '../storage/evidence.mjs';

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
    .map(r => ({ date: r.date, amount: minor(r.amount, precision) }));
  const sumBetween = (after, through) =>
    movements.filter(m => m.date > after && m.date <= through).reduce((s, m) => s + m.amount, 0n);
  // A proven stretch is reused for every day it covers: the ledger check is the expensive part.
  const provenThrough = new Map();
  const proven = (start, end) => {
    const key = `${start}|${end}`;
    if (!provenThrough.has(key)) provenThrough.set(key, Boolean(coveredLedger(ledger, coverage, start, end, currency)));
    return provenThrough.get(key);
  };
  const points = [];
  const last = anchorDays.at(-1);
  for (let time = Date.parse(`${from}T12:00:00Z`); time <= Date.parse(`${to}T12:00:00Z`); time += DAY) {
    const date = new Date(time).toISOString().slice(0, 10);
    if (verified.has(date)) {
      points.push({ date, total: toAmount(verified.get(date), precision) });
      continue;
    }
    if (date > last) continue; // after the latest sync nothing is verified yet: the account's current value stands
    const anchor = anchorDays.find(d => d > date);
    if (!proven(addDays(date, 1), anchor)) continue;
    // Worked out from records proven complete, not guessed: drawn as recorded, and said to be derived.
    points.push({ date, total: toAmount(verified.get(anchor) - sumBetween(date, anchor), precision), derived: true });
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
