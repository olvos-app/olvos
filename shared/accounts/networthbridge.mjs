// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why net worth changed between two days: each part's change and the causes the app knows, in exact minor units.
// What no cause explains is "unexplained", and only when every account's value and movements are known for the span.
import { addDays } from '../core/period.mjs';

/** The parts net worth is told in, in the order they are shown. */
export const BRIDGE_PARTS = /** @type {const} */ (['cash', 'investments', 'other', 'debts']);

/**
 * The part an account's kind belongs to.
 * @returns {(typeof BRIDGE_PARTS)[number]}
 */
export function bridgePart(kind) {
  if (kind === 'Cash') return 'cash';
  if (kind === 'Investments' || kind === 'Crypto') return 'investments';
  return kind === 'Debt' ? 'debts' : 'other';
}

/** The part an account’s change is explained in: an overdraft moves with the payments of the account it is on. */
export const changePart = account => (account.overdraftOf ? 'cash' : bridgePart(account.kind));

/**
 * Which way a transfer moved money for the account it is on: +1 in, -1 out, null when nothing says. A row turned into
 * a transfer keeps the direction it had; a source's signed original says it too; money moved to investments leaves,
 * and on a card or loan a transfer is a repayment. Amounts are always positive, so nothing else is guessed.
 */
export function transferSign(t, account) {
  if (t.originalKind === 'Income') return 1;
  if (t.originalKind === 'Expense') return -1;
  if (typeof t.sourceEvidence?.amount === 'string') return t.sourceEvidence.amount.trim().startsWith('-') ? -1 : 1;
  if (t.kind === 'Contribution') return -1;
  return account.kind === 'Debt' ? 1 : null;
}

/** Minor units of a figure in the reporting currency, rounded once; the badge and the bridge both use it. */
export const toMinorUnits = (value, places) => BigInt(Math.round(value * 10 ** places));

/** The change between two charted totals as the bridge counts it: each total rounded to minor units, then subtracted. */
export const endpointChange = (first, last, places) =>
  Number(toMinorUnits(last, places) - toMinorUnits(first, places)) / 10 ** places;

/**
 * Each cash or debt account’s booked movements as causes, in minor units. A transfer without a direction is counted in
 * `undirected`.
 * @param {{ id: string, accountId: string, kind: string, amount: string, refundOf?: string, linkedTo?: string }[]} rows
 * @param {{ id: string, kind: string }[]} accounts
 * @param {(t: object, account: object) => bigint | null} toMinor
 */
export function movementCauses(rows, accounts, toMinor) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const byRow = new Map(rows.map(t => [t.id, t]));
  /** @type {Record<string, { causes: Record<string, bigint>, unconverted: number, undirected: number }>} */
  const result = {};
  for (const t of rows) {
    const account = byId.get(t.accountId);
    const part = account && bridgePart(account.kind);
    if (part !== 'cash' && part !== 'debts') continue;
    const entry = (result[account.id] ??= {
      causes: part === 'cash' ? { moneyIn: 0n, moneyOut: 0n, moved: 0n } : { paidDown: 0n, added: 0n },
      unconverted: 0,
      undirected: 0,
    });
    const value = toMinor(t, account);
    if (value === null) {
      entry.unconverted += 1;
      continue;
    }
    const transfer = t.kind === 'Transfer' || t.kind === 'Contribution';
    let sign = transfer ? transferSign(t, account) : null;
    if (transfer && sign === null) {
      // The other side of a confirmed pair, when it says which way it went, says this side's too.
      const other = t.linkedTo ? byRow.get(t.linkedTo) : null;
      const otherAccount = other && byId.get(other.accountId);
      const theirs = otherAccount ? transferSign(other, otherAccount) : null;
      sign = theirs === null ? null : -theirs;
    }
    if (transfer && sign === null) {
      entry.undirected += 1;
      continue;
    }
    if (part === 'cash') {
      if (sign !== null) entry.causes.moved += BigInt(sign) * value;
      else if (t.kind === 'Income' && !t.refundOf) entry.causes.moneyIn += value;
      else entry.causes.moneyOut += t.kind === 'Income' ? value : -value;
    } else {
      // A debt is negative in net worth: money onto it pays it down, a purchase or a charge adds to it.
      const into = sign !== null ? sign > 0 : t.kind === 'Income';
      if (into) entry.causes.paidDown += value;
      else entry.causes.added -= value;
    }
  }
  return result;
}

/** @param {bigint[]} values @returns {bigint} */
const sum = values => values.reduce((total, v) => total + v, 0n);
const moves = causes => Object.values(causes ?? {}).some(v => v !== 0n);

/**
 * The bridge from one day’s net worth to another’s, by cause. Anything incomplete is a gap (a part and the day it is
 * known from), and with a gap there is no unexplained figure.
 * @param {{
 *   start: string, end: string,
 *   accounts: { id: string, part: string, start: bigint, end: bigint, history: 'series' | 'valued' | 'held', from: string }[],
 *   movements?: Record<string, { causes: Record<string, bigint>, complete?: boolean, from?: string | null, unconverted?: number, undirected?: number }>,
 * }} input
 */
export function netWorthBridge({ start, end, accounts, movements = {} }) {
  /** @type {{ part: string, from: string | null, reason?: 'direction' }[]} */
  const gaps = [];
  const gap = (part, from, reason = undefined) =>
    gaps.push({ part, from: from ?? null, ...(reason ? { reason } : {}) });
  // Synced investments: their change and the money put in, split into money added and the market when all is known.
  const market = { change: 0n, added: 0n, count: 0, known: true };
  /** @type {Record<string, Record<string, bigint>>} */
  const causes = Object.fromEntries(BRIDGE_PARTS.map(part => [part, {}]));
  const add = (part, key, value) => {
    if (value !== 0n) causes[part][key] = (causes[part][key] ?? 0n) + value;
  };
  for (const account of accounts) {
    const moved = movements[account.id];
    const change = account.end - account.start;
    // The chart starts a recorded value's step the day before it, so a first value the next day still covers it.
    const knownFrom = account.history === 'valued' ? addDays(account.from, -1) : account.from;
    if (account.history === 'held' && moves(moved?.causes)) gap(account.part, null);
    else if (!knownFrom || knownFrom > start) gap(account.part, account.from);
    if (moved && moved.complete === false) gap(account.part, moved.from);
    if (moved?.unconverted) gap(account.part, null);
    if (moved?.undirected) gap(account.part, null, 'direction');
    if (account.part === 'cash') {
      for (const [key, value] of Object.entries(moved?.causes ?? {})) add('cash', key, value);
    } else if (account.part === 'debts') {
      // Movements say how a debt changed; without any, its recorded values do.
      if (moves(moved?.causes)) for (const [key, value] of Object.entries(moved.causes)) add('debts', key, value);
      else add('debts', change > 0n ? 'paidDown' : 'added', change);
    } else if (account.part === 'investments' && account.history === 'series') {
      market.count += 1;
      market.change += change;
      const added = moved?.causes?.contributions;
      if (added === undefined || moved.complete === false) market.known = false;
      else market.added += added;
    } else if (account.history === 'valued') {
      add(account.part, 'valuations', change);
    }
  }
  if (market.count && !market.known) {
    // Without every deposit the split would be made up; a gap from the coverage says so (or one is added here).
    if (!gaps.some(g => g.part === 'investments')) gap('investments', null);
  } else if (market.count) {
    add('investments', 'contributions', market.added);
    add('investments', 'market', market.change - market.added);
  }
  const parts = BRIDGE_PARTS.map(key => {
    const own = accounts.filter(a => a.part === key);
    const first = sum(own.map(a => a.start));
    const last = sum(own.map(a => a.end));
    return { key, start: first, end: last, change: last - first, count: own.length };
  });
  const startTotal = sum(parts.map(p => p.start));
  const endTotal = sum(parts.map(p => p.end));
  const change = endTotal - startTotal;
  const explained = sum(BRIDGE_PARTS.flatMap(part => Object.values(causes[part])));
  return {
    start,
    end,
    startTotal,
    endTotal,
    change,
    parts: parts
      .filter(p => p.count && (p.start !== 0n || p.end !== 0n || moves(causes[p.key])))
      .map(({ key, start: from, end: to, change: moved }) => ({
        key,
        start: from,
        end: to,
        change: moved,
        // Causes that cancel out (two sides of a transfer) are left out.
        causes: Object.entries(causes[key])
          .filter(([, value]) => value !== 0n)
          .map(([cause, value]) => ({ key: cause, value })),
      })),
    unexplained: gaps.length ? null : change - explained,
    gaps: mergeGaps(gaps),
  };
}

/**
 * One history gap per part, from the latest day any of its accounts is known from (or unknown if any is), then one
 * per part with transfers of no direction.
 */
function mergeGaps(gaps) {
  const byPart = new Map();
  for (const { part, from } of gaps.filter(g => !g.reason)) {
    const seen = byPart.get(part);
    if (seen === undefined) byPart.set(part, from);
    else if (seen !== null) byPart.set(part, from === null ? null : [seen, from].sort().at(-1));
  }
  const undirected = new Set(gaps.filter(g => g.reason === 'direction').map(g => g.part));
  return BRIDGE_PARTS.flatMap(part => [
    ...(byPart.has(part) ? [{ part, from: byPart.get(part) }] : []),
    ...(undirected.has(part) ? [{ part, from: null, reason: 'direction' }] : []),
  ]);
}
