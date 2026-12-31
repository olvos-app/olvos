// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Helpers for bank sources: account kinds, signed transactions and stable fallback IDs.
import { createHash } from 'node:crypto';

import { cleanPlace } from '../../../shared/cashflow/place.mjs';
import { dateValid } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { absAmount, toAmount } from '../sdk.mjs';

/** Account kind from a provider's account type words (credit card, loan → debt; investment → investments). */
export function kindOf(type) {
  const t = String(type || '').toLowerCase();
  if (/credit|card|loan|mortgage|overdraft|line.of.credit/.test(t)) return 'Debt';
  if (/invest|brokerage|pension|retire|super/.test(t)) return 'Investments';
  return 'Cash';
}

/**
 * Balance → the account's `amount`: a debt is a positive amount owed, and null (no balance given) is unknown. Cash below
 * zero holds nothing, with what is owed as its `overdraft`: Olvos keeps that as a debt beside the account. `owed` is the sign the provider documents for money owed on a debt: a balance of the other
 * sign is in credit, so nothing is owed. 'either' takes any figure as owed, for a provider that doesn't say.
 * @param {{ owed?: 'positive' | 'negative' | 'either' }} [options]
 */
export function balanceOf(kind, value, currency, name, warnings, { owed = 'either' } = {}) {
  if (value === null || value === undefined || value === '') return { amount: null };
  const signed = toAmount(String(value), currency);
  const negative = signed.startsWith('-');
  if (kind === 'Debt') {
    const credit = Number(signed) !== 0 && owed !== 'either' && negative !== (owed === 'negative');
    if (!credit) return { amount: absAmount(signed) };
    warnings.push(`${name} is ${absAmount(signed)} ${currency} in credit, so nothing is counted as owed.`);
    return { amount: toAmount('0', currency) };
  }
  return negative ? { amount: toAmount('0', currency), overdraft: absAmount(signed) } : { amount: signed };
}

/** The accounts whose balance was given; each other one is named and left out, so its saved value stays. */
export const withBalance = (accounts, warnings) =>
  accounts.filter(a => {
    if (a.amount === null) warnings.push(`${a.name}: the bank returned no balance, so it was left out.`);
    return a.amount !== null;
  });

/** A signed source transaction (money out negative): null for a zero row, undefined for one that can't be read. */
function transaction({ id, accountExternalId, date, amount, currency, description, category, counterparty, place }) {
  let value;
  try {
    value = toAmount(String(amount), currency);
  } catch {
    return undefined;
  }
  if (Number(value) === 0) return null;
  if (!dateValid(date)) return undefined;
  const text =
    String(description || counterparty || 'Transaction')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300) || 'Transaction';
  const externalId = String(
    id ||
      `content:${createHash('sha256')
        .update(JSON.stringify([accountExternalId, date, value, text]))
        .digest('hex')
        .slice(0, 40)}`,
  ).slice(0, 160);
  return {
    externalId,
    accountExternalId,
    date,
    amount: value,
    currency,
    description: text,
    ...(category ? { category: String(category).slice(0, 80) } : {}),
    ...(counterparty ? { counterparty: String(counterparty).slice(0, 120) } : {}),
    ...(place && cleanPlace(place) ? { place: cleanPlace(place) } : {}),
  };
}

/**
 * Collects a sync's transactions. Equal rows without an ID on one day are told apart by their place among them, and
 * rows that can't be read are counted and said.
 */
export function collectRows(provider, warnings) {
  const rows = [];
  const equal = new Map();
  let unreadable = 0;
  return {
    /** `accountCurrency`: a row in another currency isn't the account's own movement. */
    add(raw, accountCurrency = raw.currency) {
      const row = transaction(raw);
      if (row === undefined) unreadable++;
      if (!row || row.currency !== accountCurrency) return;
      if (!raw.id) {
        const n = (equal.get(row.externalId) ?? 0) + 1;
        equal.set(row.externalId, n);
        if (n > 1) row.externalId += `:${n}`;
      }
      rows.push(row);
    },
    done() {
      if (unreadable) warnings.push(`${provider}: ${unreadable} transactions could not be read and were left out.`);
      return rows;
    },
  };
}

export const isoDay = d => new Date(d).toISOString().slice(0, 10);
export const daysAgo = (ctx, n) => new Date(ctx.now().getTime() - n * DAY);

/** Readable category from codes like FOOD_AND_DRINK. */
export const label = code =>
  code
    ? String(code)
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/^\w/, c => c.toUpperCase())
    : undefined;

/**
 * The days left to read when a listing of `from` to `to` was cut short, given each page's booking dates in the order they
 * came. Banks list newest or oldest first; when the pages don't say which, every day is read again. A few days read
 * twice allow for rows slightly out of order.
 */
export function unreadDays(from, to, pages, overlapDays = 7) {
  const dated = pages.filter(dates => dates.length).map(dates => [...dates].sort());
  const first = dated[0];
  const last = dated.at(-1);
  const shift = (day, n) => isoDay(Date.parse(day) + n * DAY);
  if (first && last[0] < first[0] && last.at(-1) <= first.at(-1)) {
    const end = shift(last[0], overlapDays);
    return { from, to: end < to ? end : to };
  }
  if (first && last.at(-1) > first.at(-1) && last[0] >= first[0]) {
    const start = shift(last.at(-1), -overlapDays);
    return { from: start > from ? start : from, to };
  }
  return { from, to };
}

/** The days an earlier sync left unread for this account ({ from, to, and `pages` it may read when set }), or null. */
export const unreadOf = (ctx, externalId) => ctx.previous?.unread?.[externalId] ?? null;

/** Said when a provider's list goes on past the pages one sync reads, so older or newer rows may be missing. */
export const cutShort = name => `${name} has more transactions than one sync reads: some may be missing.`;

const MOST = 4; // times the usual pages
/** Pages one sync may read for these accounts: more than usual after a sync that was cut short. */
export const pagesFor = (ctx, ids, usual) => Math.max(usual, ...ids.map(id => unreadOf(ctx, id)?.pages ?? 0));
/** The day a listing starts from: where the last whole read was, or a cut-short one that is still to be finished. */
export const startDay = (ctx, ids, syncedAt, reach, overlapDays = 7) =>
  [
    isoDay(syncedAt ? daysAgo({ now: () => new Date(syncedAt) }, overlapDays) : daysAgo(ctx, reach)),
    ...ids.map(id => unreadOf(ctx, id)?.from).filter(Boolean),
  ].sort()[0];
/**
 * What a listing of `from` to today covered. One cut short is read again from the same day with more pages: these
 * providers don't say in which order they list.
 */
export function listed(ctx, { ids, from, pages, usual, more }) {
  if (!more && !ids.some(id => unreadOf(ctx, id))) return [];
  const to = isoDay(ctx.now());
  const next = more && pages < usual * MOST ? { unread: { from, to, pages: pages * 2 } } : {};
  const status = more ? 'partial' : 'complete';
  return ids.map(id => ({ accountExternalId: id, from, to, status, dateBasis: 'booking', pendingCount: 0, ...next }));
}

/** When this account's transactions were last read whole, or null: a new one, or one whose read failed, starts over. */
export const syncedAtOf = (ctx, externalId) =>
  (ctx.previous?.accounts ? ctx.previous.accounts[externalId] : ctx.previous?.syncedAt) ?? null;
