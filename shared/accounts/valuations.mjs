// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dated values for hand-valued assets: each holds until the next, and the earliest stands in before it.
import { dateValid } from '../core/domain.mjs';

const MAX = 1000;
const byDate = (a, b) => a.date.localeCompare(b.date);
const put = (list, entry) => [...list.filter(v => v.date !== entry.date), entry].sort(byDate);

/** The account's history including what it says today, which may have been edited directly since; an unknown
 * balance is no value. */
export const history = account =>
  account.balanceUnknown
    ? (account.valuations ?? [])
    : put(account.valuations ?? [], { date: account.asOf, amount: account.amount });

/** The value recorded for a date, or null. */
export const recordedOn = (account, date) => history(account).find(v => v.date === date)?.amount ?? null;

/** The account with a value recorded. The latest entry is what the account is worth now. */
export function withValuation(account, { date, amount }) {
  if (!dateValid(date)) throw Error('Choose a date.');
  const valuations = put(history(account), { date, amount });
  if (valuations.length > MAX) throw Error('That’s the most values one asset can keep.');
  const latest = valuations.at(-1);
  const { balanceUnknown: _known, ...rest } = account;
  return { ...rest, valuations, amount: latest.amount, asOf: latest.date };
}

/** The account without one recorded value; removing the latest makes the one before it current. */
export function withoutValuation(account, date) {
  const valuations = history(account).filter(v => v.date !== date);
  if (!valuations.length) throw Error('An asset needs at least one value.');
  const latest = valuations.at(-1);
  return { ...account, valuations, amount: latest.amount, asOf: latest.date };
}

/**
 * What an account was worth on a date, or null while its balance was unknown: from each day it became unknown
 * (`unknownFrom`) until a later known value, or always for one never known. Its known past still counts.
 */
export function knownValueOn(account, date, { estimate = true } = {}) {
  if (account.balanceUnknown && !account.valuations?.length) return null;
  const known = history(account).findLast(v => v.date <= date)?.date;
  // Before its first recorded value it is unknown, unless an estimate (its earliest value held back) is asked for.
  if (!known && !estimate) return null;
  const unknown = (account.unknownFrom ?? []).findLast(d => d <= date);
  if (unknown && (!known || unknown > known)) return null;
  // Unknown with no day recorded: from its `asOf` on.
  if (account.balanceUnknown && !account.unknownFrom?.length && date >= account.asOf) return null;
  return valueOn(account, date);
}

/** What a hand-valued account was worth on a date. */
export function valueOn(account, date) {
  if (!account.valuations?.length || date >= account.asOf) return account.amount;
  const list = history(account);
  return (list.findLast(v => v.date <= date) ?? list[0]).amount;
}
