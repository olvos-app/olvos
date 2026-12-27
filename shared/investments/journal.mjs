// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A trade journal: how closed positions turned out, from what the sources report. Facts, never a verdict.
import { daysBetween } from '../core/period.mjs';

/** How long a position was held, in three plain spans. */
const SPANS = [
  { span: 'short', below: 31 },
  { span: 'medium', below: 366 },
  { span: 'long', below: Infinity },
];
const dayOf = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null);

/**
 * Closed trades grouped by `keysOf(row)` (several for tags), largest total first; rows in no group gather under a
 * `null` key, listed last.
 */
function grouped(closed, isKnown, keysOf) {
  const groups = new Map();
  for (const row of closed) {
    const keys = keysOf(row);
    for (const key of keys.length ? keys : [null]) {
      const entry = groups.get(key) ?? { key, count: 0, known: 0, wins: 0, total: 0 };
      entry.count += 1;
      if (isKnown(row)) {
        entry.known += 1;
        entry.total += row.result;
        if (row.result > 0) entry.wins += 1;
      }
      groups.set(key, entry);
    }
  }
  return [...groups.values()].sort(
    (a, b) =>
      (a.key === null) - (b.key === null) ||
      Math.abs(b.total) - Math.abs(a.total) ||
      String(a.key).localeCompare(String(b.key)),
  );
}

/**
 * `rows`: closed trades in the reporting currency at the share owned, `{ name, closedAt, openedAt?, result, tags?,
 * assetClass?, account?, accountId? }`; `result` is null without a reported result or a rate.
 */
export function tradeJournal(rows) {
  const closed = rows.filter(row => dayOf(row.closedAt));
  const known = closed.filter(row => typeof row.result === 'number' && Number.isFinite(row.result));
  const wins = known.filter(row => row.result > 0);
  const losses = known.filter(row => row.result < 0);
  const sum = list => list.reduce((s, row) => s + row.result, 0);
  const daysHeld = row => {
    const days = dayOf(row.openedAt) ? daysBetween(dayOf(row.openedAt), dayOf(row.closedAt)) : null;
    return days !== null && days >= 0 ? days : null;
  };
  const held = closed.map(daysHeld).filter(days => days !== null);
  const withResult = new Set(known);
  const isKnown = row => withResult.has(row);
  const accountNames = new Map(
    closed.filter(row => row.accountId != null).map(row => [row.accountId, row.account ?? row.accountId]),
  );
  const named = keyOf =>
    grouped(closed, isKnown, row => (keyOf(row) ? [keyOf(row)] : [])).map(({ key, ...rest }) => ({
      name: key,
      ...rest,
    }));
  const spans = grouped(closed, isKnown, row => {
    const days = daysHeld(row);
    return days === null ? [] : [SPANS.find(s => days < s.below).span];
  });
  const pick = (list, better) => (list.length ? list.reduce((a, b) => (better(b.result, a.result) ? b : a)) : null);
  const one = row => (row ? { name: row.name, result: row.result, closedAt: dayOf(row.closedAt) } : null);
  // "Core" and "core" are one tag, shown as first written.
  const tagKey = tag => tag.toLocaleLowerCase();
  const spelled = new Map();
  for (const row of closed) {
    for (const tag of row.tags ?? []) if (!spelled.has(tagKey(tag))) spelled.set(tagKey(tag), tag);
  }
  const months = new Map();
  for (const row of closed) {
    const month = dayOf(row.closedAt).slice(0, 7);
    const entry = months.get(month) ?? { month, count: 0, wins: 0, total: 0 };
    entry.count += 1;
    if (isKnown(row)) {
      entry.total += row.result;
      if (row.result > 0) entry.wins += 1;
    }
    months.set(month, entry);
  }
  return {
    count: closed.length,
    known: known.length,
    wins: wins.length,
    losses: losses.length,
    // Of the trades with a result: a trade that broke even is neither a win nor a loss, but it was a trade.
    winRate: known.length ? wins.length / known.length : null,
    total: sum(known),
    averageWin: wins.length ? sum(wins) / wins.length : null,
    averageLoss: losses.length ? sum(losses) / losses.length : null,
    averageDays: held.length ? held.reduce((s, d) => s + d, 0) / held.length : null,
    // Need both wins and losses; without either they are unknown, not zero or endless.
    profitFactor: wins.length && losses.length ? sum(wins) / -sum(losses) : null,
    winToLoss: wins.length && losses.length ? sum(wins) / wins.length / (-sum(losses) / losses.length) : null,
    best: one(pick(wins, (a, b) => a > b)),
    worst: one(pick(losses, (a, b) => a < b)),
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    // Trades without an opening date are left out of the holding spans.
    classes: named(row => row.assetClass),
    // Two accounts may share a name: they are told apart by `accountId` and each keeps its own line.
    accounts: grouped(closed, isKnown, row =>
      (row.accountId ?? row.account) ? [row.accountId ?? row.account] : [],
    ).map(({ key, ...rest }) => ({ id: key, name: key === null ? null : (accountNames.get(key) ?? key), ...rest })),
    spans: SPANS.flatMap(({ span }) => spans.filter(g => g.key === span)).map(({ key, ...rest }) => ({
      span: key,
      ...rest,
    })),
    // By the person's tags, once any closed trade has one; a trade with two tags counts under both.
    tags: closed.some(row => row.tags?.length)
      ? grouped(closed, isKnown, row => [...new Set((row.tags ?? []).map(tagKey))]).map(({ key, ...rest }) => ({
          tag: key === null ? null : spelled.get(key),
          ...rest,
        }))
      : [],
  };
}
