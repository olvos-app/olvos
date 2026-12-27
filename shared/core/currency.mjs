// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exact currency conversion in minor units, via EUR-quoted reference rates.
import { currencies, euroMinor, minor, toAmount } from './domain.mjs';
/** Markets that quote in a currency's hundredths (London pence, Johannesburg cents): the currency and what to divide by. */
export const MINOR_QUOTES = { GBp: ['GBP', 100], GBX: ['GBP', 100], ZAc: ['ZAR', 100], ILA: ['ILS', 100] };
export function convertMinor(amount, from, to, rates) {
  if (!Object.hasOwn(currencies, from) || !Object.hasOwn(currencies, to)) throw Error('Unsupported currency.');
  const value = minor(String(amount), currencies[from]);
  if (from === to) return value;
  const a = rates?.[from],
    b = rates?.[to];
  if (a === undefined || b === undefined) throw Error('Exchange rates are unavailable for this currency.');
  const source = minor(String(a), 10),
    target = minor(String(b), 10);
  if (source <= 0n || target <= 0n) throw Error('Invalid exchange rate.');
  const numerator = value * target * 10n ** BigInt(currencies[to]),
    denominator = source * 10n ** BigInt(currencies[from]);
  return numerator < 0n
    ? -((-numerator + denominator / 2n) / denominator)
    : (numerator + denominator / 2n) / denominator;
}
/** @param {{currency?: string, rates?: Record<string,string>|null}} [options] */
export function reportMinor(amount, account, options = {}) {
  const { currency = 'EUR', rates = null } = options;
  if (account.currency === currency) return minor(amount, currencies[currency]);
  if (rates?.[account.currency] !== undefined && rates?.[currency] !== undefined) {
    return convertMinor(amount, account.currency, currency, rates);
  }
  if (currency === 'EUR') return euroMinor(amount, account);
  throw Error('Exchange rates are unavailable.');
}

/**
 * Decimal text rounded, halves away from zero, to a currency's precision, so a broker's extra decimals ("12.3456", or a
 * fee to eight places) convert instead of being refused as no amount at all. Text that isn't a number comes back as is.
 */
export function fitted(amount, code) {
  const places = currencies[code] ?? 2;
  const parts = /^(-?)(\d+)(?:\.(\d*))?$/.exec(String(amount).trim());
  if (!parts) {
    const number = Number(amount);
    return Number.isFinite(number) ? number.toFixed(places) : String(amount);
  }
  const [, sign, whole, fraction = ''] = parts;
  if (fraction.length <= places) return String(amount).trim();
  let units = BigInt(whole + fraction.slice(0, places));
  if (Number(fraction[places]) >= 5) units += 1n;
  return (units === 0n ? '' : sign) + toAmount(units, places);
}
