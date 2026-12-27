// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which accounts count: a hidden one never (it still syncs and is backed up), an archived one only before its
// archive date, so past charts keep it.
import { localDate } from '../core/period.mjs';

export const ACCOUNT_STATUSES = ['hidden', 'archived'];

/** Whether an account counts on a date (YYYY-MM-DD, today by default). */
export function counts(account, date = localDate()) {
  if (account.status === 'hidden') return false;
  if (account.status === 'archived') return date < account.archivedOn;
  return true;
}

/**
 * Whether an account's money is locked on a date (YYYY-MM-DD, today by default): until its year begins, compared by
 * year only, or until its exact day when one is known.
 */
export function locked(account, date = localDate()) {
  if (typeof account.availableOn === 'string') return account.availableOn > date;
  return Number.isInteger(account.lockedUntil) && account.lockedUntil > Number(date.slice(0, 4));
}

/**
 * When locked non-debt accounts come free, soonest first: { account, year, date }. `date` is null when only the year
 * is known: a year is never turned into a day.
 */
export function comingFree(accounts, date = localDate()) {
  return accounts
    .filter(account => account.kind !== 'Debt' && counts(account, date) && locked(account, date))
    .map(account => ({ account, year: account.lockedUntil, date: account.availableOn ?? null }))
    .sort(
      (a, b) =>
        (a.date ?? `${a.year}-12-31`).localeCompare(b.date ?? `${b.year}-12-31`) ||
        a.account.name.localeCompare(b.account.name),
    );
}

/** The accounts that count on a date. */
export const countedOn = (accounts, date = localDate()) => accounts.filter(account => counts(account, date));

/** Transactions whose account counts on the transaction's own day; one whose account is gone is kept. */
export function countedTransactions(transactions, accounts) {
  const byId = new Map(accounts.map(account => [account.id, account]));
  return transactions.filter(t => {
    const account = byId.get(t.accountId);
    return !account || counts(account, t.date);
  });
}
