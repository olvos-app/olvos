// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which listings a background run asks about: those not read lately, longest unread first, a few each run.

/**
 * Up to `budget` symbols of `listings` whose entry in `kept` (each with `at`, when it was read) is older than `fresh`
 * milliseconds, or missing.
 */
export const dueSymbols = (listings, kept, { now, fresh, budget }) =>
  [...new Set(listings.map(listing => listing.symbol))]
    .filter(symbol => !kept[symbol]?.at || now.getTime() - Date.parse(kept[symbol].at) >= fresh)
    .sort((a, b) => (kept[a]?.at ?? '').localeCompare(kept[b]?.at ?? ''))
    .slice(0, budget);

/** Marks a listing as asked just now, so it waits its turn again; what was last read of it stays, under its own date. */
export function markAsked(store, key, symbol, now) {
  const all = store.cache.get(key) ?? {};
  store.cache.put(key, { ...all, [symbol]: { ...all[symbol], at: now.toISOString() } });
}
