// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investing fees without double counting. Mixed figures are left out and reported; a silent source is named, never
// shown as free.

import { minor, toAmount } from '../core/domain.mjs';

const day = date => String(date).slice(0, 10);

const IDENTITY = ['symbol', 'isin', 'assetClass'];
/**
 * What is known about who a fee row is, kept only while every trade under its name agrees: a name two securities share
 * gets no symbol, ISIN or class, so no one logo is put on both.
 */
export function joinIdentity(known, next) {
  if (known === null) return null;
  const joined = { ...(known ?? {}) };
  for (const key of IDENTITY) {
    const value = next?.[key] ?? null;
    if (known === undefined) joined[key] = value;
    else if (joined[key] !== value) return null;
  }
  return joined;
}
/** A fee row with what is known of its security, when every part of it agreed. */
export const feeRow = (name, amount, identity) => ({
  name,
  amount,
  ...Object.fromEntries(Object.entries(identity ?? {}).filter(([, value]) => value)),
});

/**
 * One account's fees in [from, to] as positive costs; a trade's `fees` total counts only without a breakdown. Fees in
 * another currency count through `convert(amount, fromCurrency)` (a number in the account's currency, or null); one
 * without a rate is counted in `unconverted`, never as nothing.
 */
export function accountFees(details, { from, to, currency, convert = null }) {
  const sums = { commission: 0, spread: 0, other: 0 };
  const holdings = new Map();
  const identities = new Map();
  let mixed = false;
  let unconverted = 0;
  const inPeriod = date => (!from || date >= from) && (!to || date <= to);
  // In the account's currency, or null when it can't be converted.
  const valued = (amount, code) => {
    if (!code || code === currency) return Number(amount);
    const value = convert ? convert(String(amount), code) : null;
    return value === null || !Number.isFinite(value) ? null : value;
  };
  for (const t of details.trades ?? []) {
    if (!t.closedAt || !inPeriod(day(t.closedAt))) continue;
    const rate = valued(1, t.currency);
    const hasFees = (t.feeBreakdown && Object.keys(t.feeBreakdown).length) || t.fees != null;
    if (rate === null) {
      if (hasFees) unconverted++;
      continue;
    }
    // A trade's fees are in its own currency: converted at the rate of one unit, as its other figures are.
    const inAccount = amount => (t.currency && t.currency !== currency ? valued(amount, t.currency) : Number(amount));
    let cost = 0;
    const breakdown = t.feeBreakdown;
    if (breakdown && Object.keys(breakdown).length) {
      const parts = [inAccount(breakdown.spread ?? 0), inAccount(breakdown.marketSpread ?? 0)];
      // A part that can't be converted is left out and counted, never read as nothing.
      unconverted += parts.filter(part => part === null).length;
      const spread = parts.reduce((sum, part) => sum + Math.abs(part ?? 0), 0);
      sums.spread += spread;
      cost += spread;
      if (Number(breakdown.overnight ?? 0) !== 0) mixed = true; // overnight fees and dividends share one figure
    } else if (t.fees != null) {
      const fee = inAccount(t.fees);
      if (fee === null) unconverted++;
      const commission = Math.abs(fee ?? 0);
      sums.commission += commission;
      cost += commission;
    }
    if (cost > 0) {
      const name = t.name ?? t.symbol ?? 'Other';
      holdings.set(name, (holdings.get(name) ?? 0) + cost);
      identities.set(name, joinIdentity(identities.get(name), t));
    }
  }
  for (const a of details.activities ?? []) {
    if (a.kind !== 'Fee' || !inPeriod(day(a.date))) continue;
    const value = valued(a.amount, a.currency);
    if (value === null) unconverted++;
    else sums.other += -value; // a refund reduces the total
  }
  const total = sums.commission + sums.spread + sums.other;
  return {
    ...sums,
    total,
    holdings: [...holdings].map(([name, amount]) => feeRow(name, amount, identities.get(name))),
    mixed,
    unconverted,
    reported: total !== 0 || unconverted > 0,
  };
}

/** Fees per year across all history, with how many had no exchange rate and are left out of the year. */
export function feesByYear(details, currency, convert = null) {
  const years = new Set(
    [
      ...(details.trades ?? []).map(t => day(t.closedAt ?? '')),
      ...(details.activities ?? []).filter(a => a.kind === 'Fee').map(a => day(a.date)),
    ]
      .map(date => date.slice(0, 4))
      .filter(Boolean),
  );
  return [...years].map(year => {
    const { total, unconverted } = accountFees(details, {
      from: `${year}-01-01`,
      to: `${year}-12-31`,
      currency,
      convert,
    });
    return { year, amount: total, unconverted };
  });
}

/** How many years the fee comparison runs. */
export const FEE_YEARS = 10;
// Percentages are held in ten-thousandths of a percent, so up to four decimals ("0.0725") are exact.
const RATE_SCALE = 1000000n;
const rateOf = (text, { min, max }) => {
  const value = String(text ?? '').trim();
  if (!/^-?\d{1,3}(?:\.\d{1,4})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace('-', '').split('.');
  const scaled = (BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'))) * (value.startsWith('-') ? -1n : 1n);
  return scaled < min || scaled > max ? null : scaled;
};
// The largest result shown exactly: a display number keeps any 15 significant digits, so up to 15 in minor units.
const LARGEST = 10n ** 15n - 1n;
// Rounds half away from zero, in minor units.
const scaleBy = (amount, factor) => {
  const product = amount * factor;
  const half = RATE_SCALE / 2n;
  return product >= 0n ? (product + half) / RATE_SCALE : -((-product + half) / RATE_SCALE);
};

/**
 * What two yearly charges do to the same amount over `years`: growth first, then the charge, rounded each year. A
 * comparison, not a record. Null when an input is out of range.
 * @param {{ start: string, precision: number, chargeA: string, chargeB: string, growth?: string, years?: number }} input
 */
export function feeGap({ start, precision, chargeA, chargeB, growth = '0', years = FEE_YEARS }) {
  let amount;
  try {
    amount = minor(String(start), precision);
  } catch {
    return null;
  }
  if (amount < 0n) return null;
  const a = rateOf(chargeA, { min: 0n, max: 99_9999n });
  const b = rateOf(chargeB, { min: 0n, max: 99_9999n });
  const g = rateOf(growth, { min: -99_9999n, max: 100_0000n });
  if (a === null || b === null || g === null) return null;
  let endA = amount;
  let endB = amount;
  for (let year = 0; year < years; year++) {
    endA = scaleBy(scaleBy(endA, RATE_SCALE + g), RATE_SCALE - a);
    endB = scaleBy(scaleBy(endB, RATE_SCALE + g), RATE_SCALE - b);
  }
  // Past this many minor units a figure can't be shown to the cent, so none is shown.
  if (endA > LARGEST || endB > LARGEST) return null;
  return {
    a: toAmount(endA, precision),
    b: toAmount(endB, precision),
    difference: toAmount(endA > endB ? endA - endB : endB - endA, precision),
    years,
  };
}
