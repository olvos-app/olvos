// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An overdrawn account holds nothing, and what it owes stands beside it as a debt that belongs to it (`overdraftOf`).

/**
 * Accounts with each overdraft matching the account it is on: owned, hidden and closed as that account is, so no total
 * counts one without the other.
 */
export function overdraftsFollow(accounts) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  return accounts.map(line => {
    const account = line?.overdraftOf && byId.get(line.overdraftOf);
    if (!account) return line;
    const { share: _share, owners: _owners, status: _status, archivedOn: _archivedOn, ...rest } = line;
    const { share, owners, status, archivedOn } = account;
    return {
      ...rest,
      ...(share === undefined ? {} : { share }),
      ...(owners === undefined ? {} : { owners }),
      ...(status === undefined ? {} : { status }),
      ...(archivedOn === undefined ? {} : { archivedOn }),
    };
  });
}

/**
 * Accounts as cash moves through them: an overdrawn one starts below zero, and the debt beside it is that same money,
 * so it is left out. Only for looking ahead: a saved amount is never negative.
 */
export function netOfOverdrafts(accounts) {
  const cash = new Set(accounts.filter(a => a.kind === 'Cash').map(a => a.id));
  const owed = new Map(
    accounts.filter(a => cash.has(a.overdraftOf) && Number(a.amount) > 0).map(a => [a.overdraftOf, a.amount]),
  );
  return accounts
    .filter(a => !cash.has(a.overdraftOf))
    .map(a => (owed.has(a.id) && Number(a.amount) === 0 ? { ...a, amount: `-${owed.get(a.id)}` } : a));
}

/** An overdraft paid back: kept for its history and for the next time, but nothing to list. */
export const repaid = account => account.type === 'overdraft' && Number(account.amount) === 0;

const SUFFIX = ':overdraft';
/** What an account's overdraft is called in its source's own identifiers, within their 160 characters. */
export const overdraftId = externalId => `${externalId.slice(0, 160 - SUFFIX.length)}${SUFFIX}`;
export const isOverdraftId = externalId => externalId.endsWith(SUFFIX);
