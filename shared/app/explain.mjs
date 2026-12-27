// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a headline figure is made of: the accounts in it, at whose share and in which currency, how each value is known
// (from a source or typed by hand, and when), and what is left out and why. Built from the same rules as the figure,
// so its parts add up to it; nothing here is an estimate of accuracy, only named limits.
import { countedTransactions, counts } from '../accounts/accountstatus.mjs';
import { metrics, owned } from '../core/domain.mjs';
import { daysBetween, localDate } from '../core/period.mjs';

/** Days after which a value is old: a source that hasn't synced, a value typed by hand that hasn't been updated. */
export const OLD_AFTER = { source: 7, hand: 92 };

/**
 * How an account's value is known: from a connected source or a statement, or typed by hand. Holdings added by hand
 * live in a source of their own, but nothing outside reports them.
 */
export const basisOf = account => (account.source && account.source.providerId !== 'manual' ? 'source' : 'hand');
/**
 * How soon its value is old: anything the app refreshes itself, holdings added by hand included (their prices are
 * fetched again every few hours), is old after a week without a refresh; a value only a person updates, after months.
 */
const ageRule = account => (account.source ? OLD_AFTER.source : OLD_AFTER.hand);
/**
 * The weakest price a rebuilt value rests on, with its date: typed, then quoted, then the buy itself. Null when it
 * rests on no price.
 * @param {{ source?: { costSince?: string, typedAt?: string, quotedAt?: string, pricedAt?: string } }} account
 * @returns {{ evidence: 'cost' | 'typed' | 'quoted' | null, date: string | null }}
 */
export function evidenceOf(account) {
  const source = account.source ?? {};
  if (source.typedAt) return { evidence: 'typed', date: source.typedAt };
  if (source.quotedAt) return { evidence: 'quoted', date: source.quotedAt };
  if (source.pricedAt) return { evidence: 'quoted', date: source.pricedAt.slice(0, 10) };
  if (source.costSince) return { evidence: 'cost', date: source.costSince };
  return { evidence: null, date: null };
}

/**
 * Net worth's parts: each counted account's value at your share in the reporting currency (debts negative), and the
 * accounts left out with why. `convert(amount, currency)` gives the reporting value or null without a rate, as the
 * total's does.
 * @param {any[]} accounts
 * @param {(amount: string, currency: string) => number | null} convert
 * @param {{ currency: string, today?: string }} options
 */
export function netWorthParts(accounts, convert, { currency, today = localDate() }) {
  const parts = [];
  const left = [];
  for (const account of accounts) {
    const named = { id: account.id, name: account.name, kind: account.kind };
    if (!counts(account, today)) {
      left.push({ ...named, reason: account.status === 'archived' ? 'archived' : 'hidden' });
      continue;
    }
    if (account.balanceUnknown) {
      left.push({ ...named, reason: 'unknown' });
      continue;
    }
    const value = convert(owned(account), account.currency);
    if (value === null) {
      left.push({ ...named, reason: 'noRate', currency: account.currency });
      continue;
    }
    const basis = basisOf(account);
    const { evidence, date } = evidenceOf(account);
    const asOf = date ?? (account.asOf || null);
    const older = (day, days) => !!day && daysBetween(day.slice(0, 10), today) > days;
    const source = account.source ?? {};
    // A connected account is as fresh as its last read, even when the bank dates an unmoved balance months back.
    const read = source.syncedAt ?? account.asOf;
    // Each kind against its own rule; the first that is old is said.
    const stale = older(source.typedAt, OLD_AFTER.hand)
      ? { kind: 'typed', date: source.typedAt.slice(0, 10) }
      : older(source.quotedAt, OLD_AFTER.source)
        ? { kind: 'quoted', date: source.quotedAt.slice(0, 10) }
        : !source.quotedAt && !source.typedAt && older(source.pricedAt, OLD_AFTER.source)
          ? { kind: 'quoted', date: source.pricedAt.slice(0, 10) }
          : older(read, ageRule(account))
            ? { kind: 'refresh', date: read.slice(0, 10) }
            : null;
    parts.push({
      ...named,
      value: account.kind === 'Debt' ? -value : value,
      currency: account.currency,
      converted: account.currency !== currency,
      share: account.share ?? 100,
      basis,
      evidence,
      asOf,
      // Old when it stopped being refreshed, or when a price under it is. A buy price is never old.
      old: stale !== null,
      // What is old, with its own date: the summary above names the weakest price, which needn't be the old one.
      stale,
      atCost: Boolean(account.source?.atCost),
    });
  }
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return { total, parts, left };
}

/**
 * Money in, out and kept for a period by account, at your share and each day’s rate, with what stays out and why.
 * @param {{ accounts: any[], transactions: any[] }} w the accounts and the period's rows
 * @param {{ start: string, end: string }} period
 * @param {object} options as for `metrics`, with `currency`
 * @param {Record<string, { first: string }>} [spans] each account's first saved row: one starting after the period
 *   began covers only part of it
 */
export function flowParts(w, period, options, spans = {}) {
  const byAccount = new Map();
  for (const t of w.transactions) {
    if (!byAccount.has(t.accountId)) byAccount.set(t.accountId, []);
    byAccount.get(t.accountId).push(t);
  }
  // A refund counts at the share of the purchase it pays back, which may sit on another account's rows.
  const rows = new Map(w.transactions.map(t => [t.id, t]));
  const asked = { ...options, leaveOut: true, purchaseOf: id => rows.get(id) ?? options.purchaseOf?.(id) ?? null };
  const parts = [];
  let transfers = 0;
  let pending = 0;
  for (const account of w.accounts) {
    const own = byAccount.get(account.id);
    if (!own?.length) continue;
    // Counted as the page counts: rows of accounts that count on their day, pending ones of money in or out only.
    const inPeriod = countedTransactions(
      own.filter(t => t.date >= period.start && (!period.end || t.date <= period.end)),
      w.accounts,
    );
    transfers += inPeriod.filter(t => !t.pending && t.kind === 'Transfer' && !t.refundOf).length;
    pending += inPeriod.filter(t => t.pending && (t.kind === 'Income' || t.kind === 'Expense' || t.refundOf)).length;
    const figures = metrics({ accounts: w.accounts, transactions: own }, period, asked);
    const counted = figures.transactions.filter(
      t => t.refundOf || t.kind === 'Income' || t.kind === 'Expense' || t.kind === 'Contribution',
    ).length;
    // A payment without a rate is left out of the figures and named, whichever figure it would have been in.
    const unconverted = figures.unconverted + figures.unconvertedContributions;
    if (!counted && !unconverted) continue;
    parts.push({
      id: account.id,
      name: account.name,
      currency: account.currency,
      converted: account.currency !== options.currency,
      share: account.share ?? 100,
      income: figures.income,
      spending: figures.spending,
      kept: figures.saved,
      rows: counted,
      unconverted,
      // With no start (all time) the period begins before any row.
      from: period.start && spans[account.id]?.first > period.start ? spans[account.id].first : null,
    });
  }
  return { parts, left: { transfers, pending } };
}

/**
 * Each account's usual month for the flow figures: its average over `months` (the whole months the page's "against
 * usual" averages), with a month it had nothing in counting as nothing. `partsOf(month)` gives flowParts for one month.
 * The averages add up to the page's usual, since each month's parts add up to that month's total.
 */
export function usualParts(months, partsOf) {
  const sums = new Map();
  for (const month of months) {
    for (const part of partsOf(month).parts) {
      const sum = sums.get(part.id) ?? { id: part.id, name: part.name, income: 0, spending: 0, kept: 0 };
      sum.income += part.income;
      sum.spending += part.spending;
      sum.kept += part.kept;
      sums.set(part.id, sum);
    }
  }
  const n = months.length || 1;
  return [...sums.values()].map(s => ({ ...s, income: s.income / n, spending: s.spending / n, kept: s.kept / n }));
}
