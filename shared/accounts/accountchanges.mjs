// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An edit against what its page read: the server merges it into the account as it is now, or refuses it, and a page
// refused puts what was typed beside what changed meanwhile.

/** What a source writes on every sync: an account's own sync never stands in the way of an edit to the rest of it. */
const FROM_SOURCE = new Set([
  'amount',
  'asOf',
  'currency',
  'fx',
  'fxDate',
  'fxProvider',
  'institution',
  'kind',
  'logo',
  'source',
  'type',
]);

/** Fields that only make sense together: typing in one keeps the others as they were typed. */
const TOGETHER = [
  ['amount', 'asOf'],
  ['currency', 'fx', 'fxDate', 'fxProvider'],
  ['lockedUntil', 'availableOn'],
  ['status', 'archivedOn'],
  ['share', 'owners'],
];

/** Are two plain values the same? The order of fields doesn't matter, and an absent one is an undefined one. */
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => same(a[key], b[key]));
}

const fields = (...accounts) => [...new Set(accounts.flatMap(account => Object.keys(account)))];
const withField = (account, key, value) => {
  if (value === undefined) delete account[key];
  else account[key] = value;
};

/** Has the account changed since the page read it (`was`), other than by its own source syncing? */
export function changedSince(was, current) {
  const synced = Boolean(was.source && current.source);
  return fields(was, current).some(key => !(synced && FROM_SOURCE.has(key)) && !same(was[key], current[key]));
}

/** The account with an edit (`was` to `now`) made to it as it is now; null when someone else changed it meanwhile. */
export function merged(was, now, current) {
  if (changedSince(was, current)) return null;
  const result = { ...current };
  for (const key of fields(was, now)) {
    if (same(now[key], was[key])) continue;
    // A value the source wrote meanwhile can't also be typed over.
    if (!same(current[key], was[key])) return null;
    withField(result, key, now[key]);
  }
  return result;
}

/** The refused edit made again on the account as it is now: what was typed stays, everything else is as it is now. */
export function redone(was, now, current) {
  const typed = new Set(fields(was, now).filter(key => !same(was[key], now[key])));
  for (const group of TOGETHER) if (group.some(key => typed.has(key))) group.forEach(key => typed.add(key));
  const result = { ...current };
  for (const key of typed) withField(result, key, now[key]);
  return result;
}
