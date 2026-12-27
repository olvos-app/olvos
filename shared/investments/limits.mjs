// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Country-independent tax-year boundaries and exact contribution allowance calculations.
import { convertMinor } from '../core/currency.mjs';
import { currencies, dateValid, minor, toAmount } from '../core/domain.mjs';
import { localDate } from '../core/period.mjs';

export const LIMIT_EXAMPLES = [
  { name: 'ISA allowance example', amount: '20000.00', currency: 'GBP', yearStart: '04-06' },
  { name: 'Retirement allowance example', amount: '7500.00', currency: 'USD', yearStart: '01-01' },
];

export const validYearStart = value =>
  typeof value === 'string' && /^\d{2}-\d{2}$/.test(value) && dateValid(`2001-${value}`);

export function limitYear(yearStart = '01-01', now = localDate()) {
  if (!validYearStart(yearStart) || !dateValid(now)) throw Error('Choose a valid yearly start date (not 29 February).');
  const year = Number(now.slice(0, 4)) - (now.slice(5) < yearStart ? 1 : 0);
  const yearFrom = `${year}-${yearStart}`;
  const next = new Date(`${year + 1}-${yearStart}T12:00:00`);
  next.setDate(next.getDate() - 1);
  return { yearFrom, yearTo: localDate(next) };
}

/** Minor units as an amount in the currency's own decimals. */
export const limitAmount = (value, currency) => toAmount(value, currencies[currency]);

/** Used is the known subtotal; unknown movements or incomplete history make room and percent unknown. */
export function contributionLimit(
  limit,
  activities,
  { now = localDate(), rates = null, accountIds = [], incomplete = false } = {},
) {
  const { yearFrom, yearTo } = limitYear(limit.yearStart, now);
  const own = new Set(accountIds);
  const linked = new Set(limit.accountIds);
  let used = 0n;
  let unknown = 0;
  const contributions = [];
  for (const activity of activities) {
    const date = activity.date?.slice(0, 10);
    if (
      !linked.has(activity.accountId) ||
      !date ||
      date < yearFrom ||
      date > yearTo ||
      date > now ||
      activity.pending
    ) {
      continue;
    }
    if (
      activity.internal ||
      activity.linkedTo ||
      activity.refundOf ||
      activity.category === 'Internal transfer' ||
      own.has(activity.counterpartyAccountId)
    ) {
      continue;
    }
    const withdrawal = activity.kind === 'Withdrawal';
    if (withdrawal && !limit.withdrawalsRestore) continue;
    if (!withdrawal && activity.kind !== 'Deposit' && activity.kind !== 'Transfer') continue;
    let valued = null;
    try {
      if (typeof activity.amount !== 'string' || !Object.hasOwn(currencies, activity.currency)) {
        throw Error('Unknown value.');
      }
      const native = minor(activity.amount, currencies[activity.currency]);
      if (!withdrawal && native <= 0n) continue;
      const converted = convertMinor(activity.amount, activity.currency, limit.currency, rates);
      const value = withdrawal ? -(converted < 0n ? -converted : converted) : converted;
      used += value;
      valued = limitAmount(value, limit.currency);
    } catch {
      unknown++;
    }
    contributions.push({ ...activity, date, valued });
  }
  if (used < 0n) used = 0n;
  const target = minor(limit.amount, currencies[limit.currency]);
  return {
    used: limitAmount(used, limit.currency),
    remaining: unknown || incomplete ? null : limitAmount(target - used, limit.currency),
    percent: unknown || incomplete ? null : Number((used * 10000n) / target) / 100,
    yearFrom,
    yearTo,
    contributions,
    unknown,
  };
}
