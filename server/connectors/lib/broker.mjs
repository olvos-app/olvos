// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Helpers for brokerage sources: positions in Olvos's shape and one value point per sync.
import { currencies } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { ConnectorError, toAmount } from '../sdk.mjs';
import { plainNumber } from './numbers.mjs';

const num = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** A provider's figure as a number; NaN when it gave none, which Number() would read as 0. */
export const figure = v => (v === null || v === undefined || v === '' ? NaN : Number(v));

/**
 * What a position cost and gained, from its cost and its worth now (both without sign). A long one without a cost
 * stands at its worth, marked `investedIsValue`, with its gain unknown.
 */
export function costAndGain({ cost, worth, short = false }) {
  if (Number.isFinite(cost)) return { invested: cost, pnl: short ? cost - worth : worth - cost };
  return !short && Number.isFinite(worth)
    ? { invested: worth, pnl: null, investedIsValue: true }
    : { invested: null, pnl: null };
}

/** Says which holdings have no value because `provider` didn't tell their currency (see `position`). */
export function withoutCurrency(provider, positions) {
  const names = positions.filter(p => p.currency === null).map(p => p.symbol ?? p.name);
  if (!names.length) return [];
  const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
  return [
    `${provider} did not say which currency ${names.slice(0, 5).join(', ')}${more} trade in, so their value is unknown. Sync again in a minute.`,
  ];
}

/**
 * An Olvos position. `invested` and `pnl` are in `currency` (the instrument's, or the account's); each is null when
 * unknown, and both are when the currency is.
 */
export function position({
  id,
  symbol,
  name,
  quantity,
  invested,
  pnl,
  currency,
  openedAt,
  assetClass = null,
  short = false,
  investedIsValue = false,
}) {
  const code = currency === 'GBX' ? 'GBP' : currency; // London prices are quoted in pence
  const scale = currency === 'GBX' ? 0.01 : 1;
  const money = value => (code && Number.isFinite(value) ? toAmount((value * scale).toFixed(4), code) : null);
  return {
    externalId: String(id ?? symbol),
    instrumentId: id != null ? String(id) : null,
    name: String(name || symbol).slice(0, 200),
    symbol: symbol ? String(symbol).slice(0, 40) : null,
    copyId: null,
    copyName: null,
    openedAt,
    direction: short ? 'Short' : 'Long',
    quantity: plainNumber(Math.abs(num(quantity))),
    invested: money(Math.abs(figure(invested))),
    ...(investedIsValue && code ? { investedIsValue: true } : {}),
    pnl: money(figure(pnl)),
    fees: null,
    leverage: 1,
    openPrice: null,
    currency: code || null,
    assetClass,
  };
}

/**
 * An account's value as saved: null, with a warning, when the broker gave none, so nothing unknown is saved as 0.00; one
 * below zero (borrowed money) is saved as nothing, and said.
 */
export function accountValue(value, currency, name, warnings) {
  const amount = value === null || value === undefined || value === '' ? NaN : Number(value);
  if (!Number.isFinite(amount)) {
    warnings.push(`${name}: the broker returned no account value, so it was left out.`);
    return null;
  }
  if (amount < 0) warnings.push(`${name} is worth less than nothing (borrowed money). Olvos counts it as 0.`);
  return toAmount(Math.max(0, amount).toFixed(currencies[currency] ?? 2), currency);
}

/** Today's account value as a history point (sources without their own value history). */
export const valuePoint = (ctx, currency, total, cash = null) => ({
  date: ctx.now().toISOString().slice(0, 10),
  accounts: [
    {
      currency,
      total: toAmount(num(total).toFixed(4), currency),
      cash: cash == null ? null : toAmount(num(cash).toFixed(4), currency),
      invested: null,
      pnl: null,
    },
  ],
});

export const details = (
  ctx,
  {
    positions = [],
    trades = [],
    balances = [],
    activities = [],
    warnings = [],
    activityFrom = null,
    activityTo = undefined,
    coverage: extra = {},
  },
) => {
  const today = ctx.now().toISOString().slice(0, 10);
  // Complete through today, unless this read stopped short: then only as far as the last whole one reached.
  const through = activityTo === undefined ? today : activityTo;
  const from = balances[0]?.date || today;
  return {
    version: 1,
    fetchedAt: ctx.now().toISOString(),
    positions,
    copies: [],
    trades,
    balances,
    activities,
    coverage: {
      from,
      to: today,
      ...(activityFrom && through ? { activityFrom, activityTo: through } : {}),
      closedTradesComplete: false,
      lifetimeComplete: false,
      ...extra,
    },
    warnings,
  };
};

/**
 * Ids of the saved entries a read can stop at: those from before `to`, the last day an earlier read vouches for. Newer
 * ones may come from a read that stopped short, with days still unread below them.
 */
export const readBefore = (previous, to = previous?.coverage?.activityTo) =>
  new Set((previous?.activities ?? []).filter(a => !to || String(a.date).slice(0, 10) < to).map(a => a.externalId));

/**
 * Reads a newest-first history within a page budget: from the top down to a saved row, then on from `resume`. Returns
 * the rows, `next` (null at the end) and any `error`. A gap above the saved rows moves the cursor up to it.
 * @param {{ page: (cursor: any) => Promise<{ rows: any[], next: any }>, isSaved: (row: any) => boolean, resume?: any,
 *   complete: boolean, budget: { left: number } }} options `budget` can be shared by several histories.
 */
export async function readInParts({ page, isSaved, resume = null, complete, budget }) {
  const items = [];
  let error = null;
  const walk = async (start, untilSaved) => {
    let cursor = start;
    do {
      if (budget.left <= 0) return { met: false, next: cursor };
      budget.left--;
      let read;
      try {
        read = await page(cursor);
      } catch (cause) {
        error = cause;
        return { met: false, next: cursor };
      }
      items.push(...read.rows);
      if (untilSaved && read.rows.some(isSaved)) return { met: true, next: null };
      cursor = read.next ?? null;
    } while (cursor !== null);
    return { met: false, next: null };
  };
  const first = await walk(undefined, complete || resume !== null);
  // Not even the first page was read: nothing is known that wasn't before.
  if (first.next === undefined) return { items, next: resume ?? (complete ? null : undefined), error, unread: true };
  if (first.met && resume !== null) return { items, next: (await walk(resume, false)).next, error };
  return { items, next: first.next, error };
}

const isoDay = time => new Date(time).toISOString().slice(0, 10);

/**
 * Reads a ledger asked for in windows of time: the new days first, then older ones from where the last sync stopped,
 * `count` windows a sync and no further back than `reach` (milliseconds). `read(start, end)` keeps the rows itself, and
 * returns the time it read back to when that is later than `start`: the next window goes on from there.
 * @param {{ previous: any, now: number, size: number, count: number, reach: number,
 *   read: (start: number, end: number) => Promise<number | void> }} options
 */
export async function readWindows({ previous, now, size, count, reach, read }) {
  const saved = previous?.coverage ?? {};
  // An earlier read counts only for the days it vouches for; one that never finished starts over.
  const readTo = saved.activityTo ? Date.parse(saved.activityTo) : null;
  const wasWhole = Boolean(readTo && saved.historyComplete);
  const resume = readTo && !saved.historyComplete && saved.ledgerOldest ? saved.ledgerOldest : null;
  const since = resume || wasWhole ? readTo - DAY : null;
  let earliest = resume;
  let used = 0;
  let reachedLimit = false;
  let gap = false;
  let error = null;
  // Back from `end` to `stop`; the time it got to.
  const walk = async (from, stop, older) => {
    let end = from;
    while (used < count && (stop === null || end > stop)) {
      const start = end - size;
      if (now - start > reach) {
        reachedLimit = true;
        break;
      }
      end = (await read(start, end)) ?? start;
      used++;
      if (older) earliest = end;
    }
    return end;
  };
  try {
    const end = await walk(now, since, since === null);
    // New entries that don't reach back to the last read leave days between: those are read next, as older ones are.
    gap = !reachedLimit && readTo !== null && end > readTo;
    if (gap) earliest = end;
    else if (resume && !reachedLimit) await walk(resume, null, true);
  } catch (cause) {
    if (!(cause instanceof ConnectorError)) throw cause;
    error = cause;
  }
  const historyComplete = reachedLimit || (!gap && wasWhole);
  return {
    error,
    historyComplete,
    activityFrom:
      [earliest === null ? null : isoDay(earliest), gap ? null : saved.activityFrom].filter(Boolean).sort()[0] ?? null,
    activityTo: error ? (saved.activityTo ?? null) : undefined,
    coverage: { historyComplete, ...(earliest !== null && !reachedLimit ? { ledgerOldest: earliest } : {}) },
  };
}
