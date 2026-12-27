// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Each listing's last worked-out signals, kept for alerts, which are raised from kept data and never ask anyone.
// Filled from listing pages and a background run while the signals alert is on. Public market information.
import { DAY } from '../../shared/core/period.mjs';
import { listingSignals } from '../../shared/markets/signals.mjs';
import { dueSymbols, markAsked } from '../lib/due.mjs';
import { completedPoints } from '../markets/markets.mjs';

// Bump the version to work every summary out again after a change to what is kept.
export const SIGNALS_KEY = 'listing-signals-v3';
/** Points in the small line kept for each listing: enough to show a year's shape. */
const LINE_POINTS = 40;
const FRESH = 12 * 3_600_000;
const BUDGET = 20;

/**
 * The part of a listing's signals that is kept: what an alert can be raised from (`trend`, `fall`), and what the view
 * across listings shows (`long`, `short`, `below`, `reading`, `month`, `range`, `line`).
 */
const summary = result => {
  const { trend200, trend50, drawdown, pace } = result.signals ?? {};
  // The year's closes at even steps ending on the last one: the shape, not every day.
  const closes = result.chart?.close ?? [];
  const step = Math.max(1, Math.ceil(closes.length / LINE_POINTS));
  const line = closes.filter((_, i) => (closes.length - 1 - i) % step === 0);
  const side = trend =>
    trend?.available
      ? { side: trend.side, since: trend.since, settled: trend.settled, distance: trend.distance }
      : null;
  return {
    asOf: result.asOf,
    trend: trend200?.available
      ? { side: trend200.side, since: trend200.since, settled: trend200.settled, record: trend200.record }
      : null,
    // Only a fall at its deepest so far: a rebound across a threshold and back is the same fall, not a new one.
    fall:
      drawdown?.available && drawdown.depth && drawdown.deepest && drawdown.reached
        ? { depth: drawdown.depth, reached: drawdown.reached, record: drawdown.record }
        : null,
    long: side(trend200),
    short: side(trend50),
    below: drawdown?.available ? drawdown.below : null,
    // What the indicators add up to, the last month's move, where the last close sits in the year's range, and the line.
    reading: result.reading?.available
      ? {
          label: result.reading.label,
          score: result.reading.score,
          buy: result.reading.buy,
          sell: result.reading.sell,
          neutral: result.reading.neutral,
        }
      : null,
    month: pace?.available ? pace.move : null,
    range: drawdown?.available && drawdown.range ? drawdown.range : null,
    line: line.length >= 2 ? line : null,
  };
};

export function createSignalWatch(store, { now = () => new Date(), enabled = () => true } = {}) {
  function remember(symbol, result) {
    const all = { ...(store.cache.get(SIGNALS_KEY) ?? {}) };
    all[symbol] = result?.signals ? { ...summary(result), at: now().toISOString() } : { at: now().toISOString() };
    store.cache.put(SIGNALS_KEY, all);
  }
  return {
    remember,
    /** The kept summaries, for alerts: [{ symbol, asOf, trend, fall }]. */
    kept() {
      return Object.entries(store.cache.get(SIGNALS_KEY) ?? {}).flatMap(([symbol, entry]) =>
        entry?.asOf ? [{ symbol, asOf: entry.asOf, trend: entry.trend ?? null, fall: entry.fall ?? null }] : [],
      );
    },
    /**
     * The kept signals of some listings as one view, recent changes first; closes over a week old are `stale`, and
     * `unread` lists listings with nothing kept. Asks nobody.
     */
    overview(listings, today) {
      const all = store.cache.get(SIGNALS_KEY) ?? {};
      const within = (date, days) =>
        typeof date === 'string' && date <= today && Date.parse(today) - Date.parse(date) <= days * DAY;
      const rows = [];
      let unread = 0;
      for (const listing of listings) {
        const entry = all[listing.symbol];
        if (!entry?.at) unread++;
        if (!entry?.asOf || (!entry.long && !entry.short && entry.below == null && !entry.reading)) continue;
        // Closes older than a week are shown with their date and as old: nothing in them is this week's.
        const stale = !within(entry.asOf, 7);
        const changed = stale
          ? []
          : [
              entry.long?.settled && within(entry.long.since, 7) ? 'long' : null,
              entry.short?.settled && within(entry.short.since, 7) ? 'short' : null,
              entry.fall && within(entry.fall.reached, 7) ? 'fall' : null,
            ].filter(Boolean);
        rows.push({
          symbol: listing.symbol,
          name: listing.name,
          asOf: entry.asOf,
          stale,
          long: entry.long ?? null,
          short: entry.short ?? null,
          below: entry.below ?? null,
          depth: entry.fall?.depth ?? null,
          reading: entry.reading ?? null,
          month: entry.month ?? null,
          range: entry.range ?? null,
          line: entry.line ?? null,
          changed,
        });
      }
      rows.sort((a, b) => Number(b.changed.length > 0) - Number(a.changed.length > 0) || a.name.localeCompare(b.name));
      return { rows, followed: listings.length, unread };
    },
    /** Work out some listings' signals in the background; `chart` gives a listing's five years of daily closes. */
    async refresh(listings, chart, today, { budget = BUDGET } = {}) {
      if (!enabled()) return { read: 0 };
      const kept = store.cache.get(SIGNALS_KEY) ?? {};
      const due = dueSymbols(listings, kept, { now: now(), fresh: FRESH, budget });
      let count = 0;
      // A workspace erased or restored meanwhile ends the run: its listings are no longer this workspace's to ask about.
      const generation = store.generation();
      for (const symbol of due) {
        if (generation !== store.generation()) break;
        let result = null;
        let failed = false;
        try {
          const found = await chart({ symbol, range: 'daily5y' });
          // Only the listing asked for: a chart found under another symbol is that listing's, not this one's.
          // Completed sessions only: an alert says what a close did, never a price in passing.
          if (found.symbol === symbol) result = listingSignals(completedPoints(found, now()), today);
        } catch {
          // No daily prices for it (a bond, a private fund), or none to be had now: what was last read stays, dated,
          // and it isn't asked again until it is due.
          failed = true;
        }
        if (generation !== store.generation()) break;
        if (failed) markAsked(store, SIGNALS_KEY, symbol, now());
        else remember(symbol, result);
        count++;
      }
      return { read: count };
    },
  };
}
