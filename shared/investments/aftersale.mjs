// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// After a sale: the price's move from the day sold to 30, 90 and 365 days later and to now, on split- and
// dividend-adjusted closes. Facts about the price, never a verdict on the sale.
import { addDays, daysBetween } from '../core/period.mjs';

export const AFTER_DAYS = [30, 90, 365];
const MAX_ROWS = 60;
/** A close counts for a day if it is from that day or the few days before (weekends, holidays). */
const REACH = 6;
/** The first day whose close a sale needs. */
export const neededFrom = sale => addDays(sale.soldOn, -REACH);
const round = n => Math.round(n * 10) / 10;

/** The sales of one holding by its symbols (at most 20), a coin also by market (BTC-EUR); no symbols: every sale. */
export function salesOf(sales, symbols) {
  const asked = Array.isArray(symbols)
    ? symbols.filter(symbol => typeof symbol === 'string' && symbol).slice(0, 20)
    : [];
  if (!asked.length) return sales;
  return sales.filter(sale =>
    asked.some(symbol => sale.symbol === symbol || sale.symbol === `${symbol.toUpperCase()}-${sale.currency}`),
  );
}

/**
 * The sales followed: one per symbol, currency and day, before today, newest first up to the limit, with the count
 * `omitted`. History is fetched for these only, so the rest can't hold them up.
 */
export function followedSales(sales, today) {
  const yesterday = addDays(today, -1);
  const seen = new Set();
  const followed = [];
  let omitted = 0;
  for (const sale of [...sales].sort((a, b) => b.soldOn.localeCompare(a.soldOn))) {
    const key = `${sale.symbol}:${sale.currency}:${sale.soldOn}`;
    if (seen.has(key) || sale.soldOn > yesterday) continue;
    seen.add(key);
    if (followed.length === MAX_ROWS) omitted++;
    else followed.push(sale);
  }
  return { followed, omitted };
}

const value = row => {
  const n = Number(row?.adjClose ?? row?.close);
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** The last close on or before a day, within reach of it, as its row. */
const rowOn = (closes, day) =>
  closes.findLast(row => row.date <= day && row.date >= addDays(day, -REACH) && value(row));
const closeOn = (closes, day) => value(rowOn(closes, day));
/** Two closes far enough apart in time that their moves cover different stretches aren't compared. */
const SAME_STRETCH_DAYS = 3;
const daysApart = (a, b) => Math.abs(daysBetween(a, b));
/** The earliest day the followed sales need a close from: what a benchmark's history is asked from. */
export const benchmarkFrom = (sales, today) => followedSales(sales, today).followed.map(neededFrom).sort()[0] ?? null;

/**
 * `sales`: `{ name, symbol, logo, currency, soldOn }`, long unleveraged positions. `prices(sale, from, to)` gives
 * `{ status: 'ready' | 'waiting' | 'missing', rows }`. `benchmark`: `{ status, byCurrency }` (or `rows` already in the
 * sales' currency), converted day by day so both moves count the exchange rate alike; no rows leaves sales uncompared.
 */
export function afterSale({ sales, prices, today, benchmark = null }) {
  const yesterday = addDays(today, -1);
  const { followed, omitted } = followedSales(sales, today);
  const rows = [];
  const exact = [];
  const exactBench = [];
  const ready = benchmark?.status === 'ready';
  const benchIn = currency =>
    !ready ? null : benchmark.byCurrency ? (benchmark.byCurrency[currency] ?? null) : (benchmark.rows ?? null);
  for (const sale of followed) {
    const { status, rows: closes } = prices(sale, neededFrom(sale), yesterday);
    const on = day => closeOn(closes, day);
    const close = on(sale.soldOn);
    // A close not within half to double the sale's own price is some other thing with the same name: skipped.
    const sold = close && sale.soldFor && (close / sale.soldFor > 2 || close / sale.soldFor < 0.5) ? null : close;
    // Kept exact here; rounded only where a figure is shown, so a small rise still counts as higher.
    const move = price => (sold && price ? (price / sold - 1) * 100 : null);
    const shown = n => (n === null ? null : round(n));
    const after = Object.fromEntries(
      AFTER_DAYS.map(days => [
        days,
        addDays(sale.soldOn, days) <= yesterday ? move(on(addDays(sale.soldOn, days))) : null,
      ]),
    );
    exact.push(after);
    // Each stretch only where both closes are from (nearly) the same days.
    const bench = benchIn(sale.currency);
    const benchSoldRow = bench && sold ? rowOn(bench, sale.soldOn) : null;
    const soldRow = rowOn(closes, sale.soldOn);
    const benchSold =
      benchSoldRow && soldRow && daysApart(benchSoldRow.date, soldRow.date) <= SAME_STRETCH_DAYS
        ? value(benchSoldRow)
        : null;
    const benchAfter = Object.fromEntries(
      AFTER_DAYS.map(days => {
        const day = addDays(sale.soldOn, days);
        if (!benchSold || day > yesterday) return [days, null];
        const own = rowOn(closes, day);
        const theirs = rowOn(bench, day);
        const same = own && theirs && daysApart(own.date, theirs.date) <= SAME_STRETCH_DAYS;
        return [days, same ? (value(theirs) / benchSold - 1) * 100 : null];
      }),
    );
    exactBench.push(benchAfter);
    const last = closes.at(-1);
    rows.push({
      name: sale.name,
      symbol: sale.symbol,
      ...(sale.logo ? { logo: sale.logo } : {}),
      soldOn: sale.soldOn,
      // Awaited prices say nothing yet, whatever is saved so far; fetched ones without a close for the day are missing.
      status: status === 'waiting' ? 'waiting' : sold ? 'ready' : 'missing',
      after: Object.fromEntries(AFTER_DAYS.map(days => [days, shown(after[days])])),
      latest: sold && last && last.date > sale.soldOn ? { move: shown(move(value(last))), date: last.date } : null,
      ...(ready ? { benchmark: Object.fromEntries(AFTER_DAYS.map(days => [days, shown(benchAfter[days])])) } : {}),
    });
  }
  const summary = AFTER_DAYS.map(days => {
    const known = exact.map(after => after[days]).filter(n => n !== null);
    // Compared only where both the price's move and the benchmark's are known for that sale.
    const pairs = exact
      .map((after, i) => [after[days], exactBench[i][days]])
      .filter(([a, b]) => a !== null && b !== null);
    return {
      days,
      known: known.length,
      higher: known.filter(n => n > 0).length,
      average: known.length ? round(known.reduce((s, n) => s + n, 0) / known.length) : null,
      ...(ready ? { compared: pairs.length, ahead: pairs.filter(([a, b]) => a > b).length } : {}),
    };
  });
  return {
    rows,
    summary,
    waiting: rows.filter(row => row.status === 'waiting').length,
    omitted,
    // Whether a benchmark was asked for and how its prices stand: 'ready', 'loading', 'missing' or 'off'.
    ...(benchmark ? { benchmark: benchmark.status } : {}),
  };
}
