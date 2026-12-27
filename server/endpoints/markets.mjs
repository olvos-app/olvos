// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets: listings, quotes, charts, signals, news, exchange rates and the market-data providers.
import { localDate } from '../../shared/core/period.mjs';
import {
  CHART_DRAWINGS_KEY,
  cleanDrawings,
  drawingSymbol,
  mergedDrawings,
  withDrawings,
} from '../../shared/markets/chartdrawings.mjs';
import { listingSignals } from '../../shared/markets/signals.mjs';
import { fail } from '../lib/errors.mjs';
import { completedPoints, keptNews } from '../markets/markets.mjs';
import { followedListings, heldItems, resolveHeld } from '../operations/alerts.mjs';

/** @param {import('../services.mjs').Services} services */
export function marketsEndpoints({ analytics, fx, markets, news, providers, signalWatch, store, watchlist }) {
  return {
    get: {
      '/api/market-providers': () => providers.list(),
      '/api/markets/watchlist': () => watchlist.list(),
    },
    post: {
      // Settings → Market data: order, on/off and keys. Keys are write-only: the list says only whether one is saved.
      '/api/market-providers/configure': input => providers.configure(input),
      '/api/market-providers/key': input => providers.setKey(input),
      '/api/markets/search': input => markets.search(input),
      '/api/markets/chart': input => markets.chart(input),
      // Signals for one listing from five years of its daily closes (the same listing its chart shows). A listing
      // without daily prices has none: that is an answer, not an error.
      '/api/markets/signals': async input => {
        let chart;
        try {
          chart = await markets.chart({ ...input, range: 'daily5y' });
        } catch (error) {
          if (error.status === 404 || error.status === 409) {
            return { symbol: null, currency: null, asOf: null, days: 0, stale: true, signals: null };
          }
          throw error;
        }
        // From completed sessions only: a price in passing is not a close, and nothing is claimed from it.
        const result = listingSignals(completedPoints(chart), localDate());
        // Kept for alerts under the listing it is (a holding's bare symbol may have been found on another listing).
        signalWatch.remember(chart.symbol, result);
        return { symbol: chart.symbol, currency: chart.currency, ...result };
      },
      '/api/markets/facts': input => markets.facts(input),
      '/api/markets/spark': input => markets.spark(input),
      '/api/markets/held': input => markets.held(input),
      '/api/markets/calendar': input => markets.calendar(input),
      '/api/markets/details': async input => news.merge(await markets.details(input)),
      // Signals across what's held and watched, from what's kept; `read: true` first works out a few stale listings.
      '/api/markets/signals/followed': async input => {
        const today = localDate();
        if (input?.read === true) {
          const generation = store.generation();
          await resolveHeld(
            lookup => markets.held(lookup),
            heldItems(store, analytics, today),
            () => generation === store.generation(),
          );
          if (generation === store.generation()) {
            await signalWatch.refresh(
              followedListings(store, analytics, today),
              lookup => markets.chart(lookup),
              today,
              {
                budget: 8,
              },
            );
          }
        }
        return signalWatch.overview(followedListings(store, analytics, today), today);
      },
      // News across what's held and watched, from what's kept; `read: true` first reads a few stale listings.
      '/api/markets/news': async input => {
        const today = localDate();
        if (input?.read === true) {
          const generation = store.generation();
          await resolveHeld(
            lookup => markets.held(lookup),
            heldItems(store, analytics, today),
            () => generation === store.generation(),
          );
          if (generation === store.generation()) {
            await news.refresh(followedListings(store, analytics, today), lookup => markets.details(lookup), {
              budget: 6,
              patient: false,
              anyNews: true,
            });
          }
        }
        return news.feed(followedListings(store, analytics, today), symbol => keptNews(store, symbol));
      },
      // What this person drew on a listing's price chart.
      '/api/markets/drawings': input => {
        const symbol = drawingSymbol(input?.symbol);
        if (!symbol) throw fail('Name the listing.');
        const entry = store.cache.get(CHART_DRAWINGS_KEY)?.listings?.[symbol];
        return { drawings: entry?.drawings ?? [], at: entry?.at ?? null };
      },
      // Saved as drawn; none removes the listing.
      '/api/markets/drawings/save': input => {
        const symbol = drawingSymbol(input?.symbol);
        if (!symbol) throw fail('Name the listing.');
        const drawings = cleanDrawings(input?.drawings);
        if (!drawings) throw fail('These drawings can’t be kept.');
        const saved = store.cache.get(CHART_DRAWINGS_KEY);
        const entry = saved?.listings?.[symbol];
        // A save names the copy it started from: changed elsewhere since, its own additions and removals go onto
        // what is kept now, so another tab's drawing isn't lost. A save naming none replaces.
        const based = 'base' in (input ?? {});
        const from = Array.isArray(input?.from) ? input.from.filter(id => typeof id === 'string').slice(0, 200) : [];
        const elsewhere = based && (entry?.at ?? null) !== input.base;
        const kept = elsewhere ? mergedDrawings(entry?.drawings ?? [], from, drawings) : drawings;
        // Both copies together are more than a listing keeps: refused, nothing written, so no one's drawing is
        // dropped quietly; the page gets the kept copy to show and asks for one to be removed.
        if (elsewhere && !cleanDrawings(kept)) {
          throw Object.assign(
            new Error(
              'This listing’s drawings, with another tab’s, are more than it can keep. Remove one, then it saves.',
            ),
            { status: 409, data: { reason: 'full', drawings: entry?.drawings ?? [], at: entry?.at ?? null } },
          );
        }
        // Each save's mark is later than the last, so two in one millisecond still differ.
        const last = entry?.at ? Date.parse(entry.at) : 0;
        const at = new Date(Math.max(Date.now(), last + 1)).toISOString();
        store.cache.put(CHART_DRAWINGS_KEY, withDrawings(saved, symbol, kept, at));
        return { drawings: kept, at: kept.length ? at : null };
      },
      '/api/markets/watchlist': input =>
        input?.remove !== undefined ? watchlist.remove(input.remove) : watchlist.add(input?.add ?? input),
      '/api/fx/quote': input => fx.toEUR(input.currency),
      // One currency in another over the last months, for the converter's chart.
      '/api/fx/series': async input => {
        const months = [3, 12, 60].includes(input.months) ? input.months : 12;
        const since = new Date();
        since.setUTCMonth(since.getUTCMonth() - months);
        const points = await fx.series(
          String(input.from ?? ''),
          String(input.to ?? ''),
          since.toISOString().slice(0, 10),
        );
        return { points: points ?? [] };
      },
    },
  };
}
