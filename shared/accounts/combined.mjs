// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Adds sources up in the reporting currency at your share; an unconvertible figure is unknown, never zero.
import { owned } from '../core/domain.mjs';

/** Rows sorted by a text or number field, as a new array; unknown values go last either way. */
export function sortedBy(rows, key, dir) {
  const direction = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [a[key], b[key]];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * direction;
  });
}

/** Portfolios (direct, each copied investor, cash) across sources. */
export function portfoliosAcross(accounts, insightsFor, convert) {
  const rows = [];
  for (const account of accounts) {
    const insights = insightsFor(account);
    if (!insights?.portfolios.length) {
      const value = convert(owned(account), account.currency);
      rows.push({
        key: account.id,
        name: account.name,
        source: account,
        copied: false,
        value,
        invested: value,
        pnl: null,
        positions: 0,
      });
      continue;
    }
    for (const p of insights.portfolios) {
      // A portfolio whose worth isn't known, or has no rate, keeps its row with an unknown value; what the account
      // holds beyond the known rows is the server's "Not valued" row, so the rows still add up to the account.
      const value = p.value === null ? null : convert(owned(account, p.value), insights.currency);
      rows.push({
        key: `${account.id}:${p.name}`,
        name: p.name,
        rest: p.rest ?? null,
        source: account,
        copied: p.copied,
        avatar: p.avatar ?? null,
        value,
        invested: convert(owned(account, p.invested), insights.currency),
        pnl: p.pnl === null ? null : convert(owned(account, p.pnl), insights.currency),
        positions: p.positions,
      });
    }
  }
  return rows.sort((a, b) => Number(a.value === null) - Number(b.value === null) || b.value - a.value);
}

/**
 * The rows a total of `portfoliosAcross` is missing: no known value, and no "Not valued" row of the same account that
 * holds what they are worth.
 */
export function missingFromTotal(rows) {
  const held = new Set(rows.filter(r => r.rest === 'not-valued' && r.value !== null).map(r => r.source.id));
  return rows.filter(r => r.value === null && !held.has(r.source.id));
}

/** Realized gains by portfolio. `unknown` counts closed trades whose gain isn't known; they are not in `pnl`. */
export function realizedAcross(accounts, insightsFor, convert) {
  const rows = new Map();
  for (const account of accounts) {
    const insights = insightsFor(account);
    for (const r of insights?.realizedByPortfolio || []) {
      const row = rows.get(r.name) || { name: r.name, pnl: 0, trades: 0, wins: 0, unknown: 0 };
      rows.set(r.name, row);
      const pnl = convert(owned(account, r.pnl), insights.currency);
      if (pnl === null) {
        row.unknown += r.trades + (r.unknown ?? 0);
        continue;
      }
      row.pnl += pnl;
      row.trades += r.trades;
      row.wins += r.wins;
      row.unknown += r.unknown ?? 0;
    }
  }
  return [...rows.values()]
    .map(r => ({
      name: r.name,
      pnl: r.trades ? r.pnl : null, // only unknown gains: not a gain of zero
      trades: r.trades,
      unknown: r.unknown,
      winRate: r.trades ? r.wins / r.trades : 0,
    }))
    .sort((a, b) => (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity));
}

const MONEY = [
  'start',
  'end',
  'change',
  'netDeposits',
  'deposits',
  'withdrawals',
  'realized',
  'income',
  'fees',
  'taxes',
  'adjustments',
  'unrealized',
  'unsplit',
];

/** One source's explained change at the share owned. */
export function scaleChange(account, change) {
  const scaled = { ...change };
  for (const field of MONEY) if (change[field] != null) scaled[field] = owned(account, change[field]);
  for (const field of ['netDepositsIn', 'incomeIn', 'realizedIn']) {
    const part = change[field];
    // At the share owned, in the reporting currency's own decimals.
    if (!part) continue;
    const share = amount => (amount == null ? amount : owned({ ...account, currency: part.currency }, amount));
    scaled[field] = {
      ...part,
      amount: share(part.amount),
      ...(part.sinceStart === undefined ? {} : { sinceStart: share(part.sinceStart) }),
    };
  }
  return scaled;
}

/** Sources' changes added up. A part that any source can't supply is unknown for the total. */
export function combineChanges(changes, convert) {
  if (!changes.length) return null;
  const sum = pick => {
    let total = 0;
    for (const c of changes) {
      const raw = pick(c);
      if (raw === null || raw === undefined) return null;
      const value = convert(raw, c.currency);
      if (value === null) return null;
      total += value;
    }
    return total;
  };
  // Each source by itself: its own reported part, unknown included, or its native total converted once when it has none.
  const reportedSum = (field, native, of = part => part.amount) => {
    let total = 0;
    for (const c of changes) {
      const part = c[field];
      const raw = part ? of(part) : native(c);
      const value = raw === null || raw === undefined ? null : convert(raw, part ? part.currency : c.currency);
      if (value === null) return null;
      total += value;
    }
    return total;
  };
  const start = sum(c => c.start);
  const end = sum(c => c.end);
  const fees = sum(c => c.fees);
  const taxes = sum(c => c.taxes);
  return {
    start,
    end,
    change: start !== null && end !== null ? end - start : null,
    netDeposits: sum(c => c.netDeposits),
    // Realised results and income as each close and payment adds up in the reporting currency, when the server gave it:
    // the same cents as the closed list, the journal and the dividends card. Otherwise each total converted once.
    realized: reportedSum('realizedIn', c => c.realized),
    income: reportedSum('incomeIn', c => c.income),
    // The same counted from the start value's own day, which can be before the period: with these the parts add up.
    parts: {
      realized: reportedSum(
        'realizedIn',
        c => c.realized,
        part => (part.sinceStart === undefined ? part.amount : part.sinceStart),
      ),
      income: reportedSum(
        'incomeIn',
        c => c.income,
        part => (part.sinceStart === undefined ? part.amount : part.sinceStart),
      ),
    },
    costs: fees === null || taxes === null ? null : fees + taxes,
    adjustments: sum(c => c.adjustments),
    unrealized: sum(c => c.unrealized),
    // One source's unsplit remainder leaves the total's unsplit too, so the parts still add up to the change.
    unsplit: changes.some(c => c.unsplit != null) ? sum(c => c.unrealized ?? c.unsplit) : null,
    startDate:
      changes
        .map(c => c.startDate)
        .filter(Boolean)
        .sort()[0] ?? null,
    cashMovementsComplete: changes.every(c => c.cashMovementsComplete),
    unconverted: changes.reduce((n, c) => n + (c.unconverted ?? 0), 0),
    realizedUnknown: changes.reduce((n, c) => n + (c.realizedUnknown ?? 0), 0),
    // Money or holdings moved by an amount that isn't known, in any source.
    unknownFlows: changes.reduce((n, c) => n + (c.unknownFlows ?? 0), 0),
    // The day movements are known up to, when that is all that is missing in every source that lacks some.
    coverageTo: changes.some(c => !c.cashMovementsComplete && !c.knownUpTo)
      ? null
      : (changes
          .map(c => (c.cashMovementsComplete ? null : c.knownUpTo))
          .filter(Boolean)
          .sort()[0] ?? null),
    sources: changes.length,
  };
}

/**
 * What a combined change earned: everything that wasn't money added (gains and losses, dividends and interest, less
 * fees). Null unless every deposit and withdrawal is known and converted, because a missing or unconverted one lands
 * in the remainder and would be counted as earned.
 */
export function earnedOf(change) {
  if (!change || change.change == null || change.netDeposits == null) return null;
  if (!change.cashMovementsComplete || change.unknownFlows > 0) return null;
  return change.change - change.netDeposits;
}

/**
 * What these accounts gained or lost over a period, money added left out, to set beside figures counted from the
 * period's first day. Known only when every account's change is known and starts before that day; else null, since
 * dropping an unknown account would pass a part off as the whole.
 * @param {any[]} accounts
 * @param {(account: any) => any} changeOf
 * @param {(amount: any, currency: string) => number | null} convert
 * @param {string | null | undefined} from
 */
export function earnedFromStart(accounts, changeOf, convert, from) {
  if (!from || !accounts.length) return null;
  const changes = [];
  for (const account of accounts) {
    const change = changeOf(account);
    if (!change || change.startDate == null || !(change.startDate < from)) return null;
    changes.push(scaleChange(account, change));
  }
  return earnedOf(combineChanges(changes, convert));
}
