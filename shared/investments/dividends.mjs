// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dividend income received and estimated. Dividends are seasonal, so an estimate needs a full year of complete
// history: it repeats the past year for holdings still owned, a guide rather than a forecast.
import { addDays, daysBetween, shiftMonth } from '../core/period.mjs';

const FULL_YEAR_DAYS = 350;
const day = date => String(date).slice(0, 10);

/** The holding a payment's description starts with ("EXA(US0000) CASH DIVIDEND…", "EXA/USD", "Dividend EXA"). */
export function dividendHolding(description) {
  const text = String(description ?? '').replace(/^\s*dividends?(?=\s+\S)(\s+(from|on|for|payment))*/i, '');
  return /^\s*([A-Za-z0-9.-]+)/.exec(text)?.[1]?.toUpperCase() ?? null;
}

/**
 * Names who paid each dividend of an account, in capitals: the symbol the source gave, that of the position it names, a
 * holding its description starts with, else the description's first word.
 */
export function dividendPayer(details) {
  const listings = [...(details.positions ?? []), ...(details.trades ?? [])];
  const upper = value => (value ? String(value).toUpperCase() : null);
  const byPosition = new Map();
  for (const p of listings) {
    const name = upper(p.symbol || p.name);
    for (const id of [p.externalId, p.instrumentId, p.positionId]) {
      if (id != null && name && !byPosition.has(String(id))) byPosition.set(String(id), name);
    }
  }
  const names = [...new Map(listings.filter(p => p.name).map(p => [upper(p.name), upper(p.symbol || p.name)]))].sort(
    ([a], [b]) => b.length - a.length,
  );
  return a =>
    upper(a.symbol) ??
    (a.positionId == null ? null : byPosition.get(String(a.positionId))) ??
    names.find(([name]) => `${upper(a.description)} `.startsWith(`${name} `))?.[1] ??
    dividendHolding(a.description);
}

/** Tests whether a tax was taken from a dividend: its text says so, or its position was paid one the same day. */
export function dividendTax(activities) {
  const paid = new Set(
    activities.filter(a => a.kind === 'Dividend' && a.positionId != null).map(a => `${a.positionId}|${day(a.date)}`),
  );
  return a =>
    a.kind === 'Tax' &&
    (/dividend|withhold/i.test(a.description ?? '') ||
      (a.positionId != null && paid.has(`${a.positionId}|${day(a.date)}`)));
}

/**
 * Dividends and tax withheld for one account in its currency, others converted with `convert(amount, fromCurrency)`;
 * without a rate they're counted as `unconverted`, never dropped. `value(amount, fromCurrency)`, when given, values
 * every row instead, from its decimal text, so a caller can convert each payment exactly once.
 */
export function accountDividends(details, { currency, from, to, convert = null, value: valued = null }) {
  let unconverted = 0;
  const inAccount = a => {
    if (valued) {
      const result = valued(String(a.amount), a.currency ?? currency);
      if (result === null || !Number.isFinite(result)) unconverted++;
      return result;
    }
    if (a.currency === currency) return Number(a.amount);
    const value = convert ? convert(Number(a.amount), a.currency) : null;
    if (value === null || !Number.isFinite(value)) unconverted++;
    return value;
  };
  const activities = details.activities ?? [];
  const payerOf = dividendPayer(details);
  const isDividendTax = dividendTax(activities);
  const paid = activities
    .filter(a => a.kind === 'Dividend')
    .map(a => ({ date: day(a.date), amount: inAccount(a), name: payerOf(a) }));
  const isKnown = r => r.amount !== null && Number.isFinite(r.amount);
  const rows = paid.filter(isKnown);
  const inPeriod = date => date >= from && date <= to;
  const received = rows.filter(r => inPeriod(r.date));
  const taxes = activities
    .filter(a => inPeriod(day(a.date)) && isDividendTax(a))
    .map(inAccount)
    .filter(v => v !== null && Number.isFinite(v))
    .reduce((s, v) => s - v, 0);
  const holdings = new Map();
  for (const r of received) holdings.set(r.name ?? 'Other', (holdings.get(r.name ?? 'Other') ?? 0) + r.amount);
  const months = new Map();
  for (const r of rows) months.set(r.date.slice(0, 7), (months.get(r.date.slice(0, 7)) ?? 0) + r.amount);
  return {
    rows,
    received: received.reduce((s, r) => s + r.amount, 0),
    taxes,
    holdings: [...holdings].map(([name, amount]) => ({ name, amount })),
    months,
    unconverted,
    // The days of the dividends left out for want of a rate.
    missing: paid.filter(r => !isKnown(r)).map(r => r.date),
  };
}

/**
 * The next 12 months: each month repeats the same month of the past year, for holdings still owned. Null without a
 * complete year behind it. `known` is the complete period of cash movements; `held` the names held now, null when they
 * aren't known (then every payer stays).
 */
export function estimateYear(rows, { known, today, held }) {
  if (!known || daysBetween(known.from, today) < FULL_YEAR_DAYS || known.to < addDays(today, -45)) {
    return null;
  }
  const thisMonth = today.slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: shiftMonth(thisMonth, i + 1), amount: 0 }));
  // This round is paid when a payer paid this month, or last month where it hadn't the year before (early, a day
  // before the month turned); a monthly payer's last month is its own round, not this one.
  const lastMonth = shiftMonth(thisMonth, -1);
  const paidIn = month => new Set(rows.filter(r => r.date.slice(0, 7) === month).map(r => r.name ?? ''));
  const now = paidIn(thisMonth);
  const before = paidIn(lastMonth);
  const yearBefore = paidIn(shiftMonth(lastMonth, -12));
  const paidRecently = new Set([...now, ...[...before].filter(name => !yearBefore.has(name))]);
  for (const row of rows) {
    if (row.name && held && !held.has(row.name)) continue; // sold since: it won't pay again
    const target = shiftMonth(row.date.slice(0, 7), 12);
    const slot = months.find(m => m.month === target);
    if (slot) {
      slot.amount += row.amount;
    } else if (row.date.slice(0, 7) === thisMonth) {
      months[11].amount += row.amount;
    } // this month repeats in a year
    // Last year's payment for this month, not paid yet this time: it stands for the one a year on.
    else if (target === thisMonth && !paidRecently.has(row.name ?? '')) {
      months[11].amount += row.amount;
    }
  }
  return months;
}

/** What holdings still owned paid in the last 365 days, as estimateYear counts them (unnamed payments stay in). */
export function paidByHeld(rows, { today, held }) {
  const since = addDays(today, -365);
  return rows
    .filter(r => r.date > since && r.date <= today && !(r.name && held && !held.has(r.name)))
    .reduce((s, r) => s + r.amount, 0);
}
