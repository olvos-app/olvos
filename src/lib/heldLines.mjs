// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Each held listing with today's quote, for Markets: the move, and in money only when the quote is surely its own.
import { listingKey } from '../../shared/core/identifiers.mjs';

// Today's value from a quote more than this many times off the saved value is taken for another listing or unit.
const MISMATCH = 3;

/** Whether a value worked out from a quote is so far from the saved one that the quote is likely another listing. */
export function farOff(now, saved) {
  return now > saved * MISMATCH || now < saved / MISMATCH;
}

/**
 * One line per holding, with today’s value and move when the quote is `usable`: fresh, for this listing and in its
 * currency. A value far from the saved one is a `mismatch` and isn’t used.
 * @template {{ symbol: string | null, quantity?: string | null, value?: number | null, exchange?: string | null, listings?: { exchange?: string | null, currency: string | null }[] }} H
 * @param {H[]} held
 * @template {{ price: number, previous: number | null, currency: string, stale?: boolean }} Q
 * @param {Record<string, Q | null | undefined>} quotes
 * @param {(currency: string) => number | null} perUnit
 * @param {Record<string, Q | null>} [byListing] the same quotes by `listingKey`, for a ticker held on two exchanges
 */
export function heldLines(held, quotes, perUnit, byListing = {}) {
  /** @type {Map<string, number>} */
  const times = new Map();
  const keysOf = h => {
    const listing = h.listings?.[0];
    const exchange = listing?.exchange ?? h.exchange;
    return [String(h.symbol).toUpperCase(), listingKey({ symbol: h.symbol, exchange, currency: listing?.currency })];
  };
  for (const key of held.flatMap(keysOf)) times.set(key, (times.get(key) ?? 0) + 1);
  return held.map(holding => {
    const [ticker, listing] = keysOf(holding);
    const own = Object.hasOwn(byListing, listing);
    const found = own ? byListing[listing] : quotes[ticker];
    const quote = found?.previous ? found : null;
    const percent = quote ? ((quote.price - quote.previous) / quote.previous) * 100 : null;
    const listed = holding.listings?.[0]?.currency ?? null;
    // The quote is for this very listing, held once, in the listing's own currency.
    const sameListing = Boolean(
      quote &&
      times.get(own ? listing : ticker) === 1 &&
      (!listed || listed.toUpperCase() === quote.currency.toUpperCase()),
    );
    const usable = Boolean(quote && !quote.stale && sameListing);
    const quantity = Number(holding.quantity ?? NaN);
    const rate = usable && quote && Number.isFinite(quantity) ? perUnit(quote.currency) : null;
    const now = rate === null || !quote ? null : quantity * quote.price * rate;
    const saved = typeof holding.value === 'number' && holding.value > 0 ? holding.value : null;
    const mismatch = now !== null && saved !== null && farOff(now, saved);
    return {
      holding,
      quote,
      percent,
      usable: usable && !mismatch,
      mismatch,
      /** Whether the quote is this listing's at all: false for another listing's, or one too far from the saved value. */
      ownQuote: sameListing && !mismatch,
      cash: mismatch || rate === null || !quote ? null : quantity * (quote.price - quote.previous) * rate,
      now: mismatch ? null : now,
    };
  });
}

/**
 * One unit of a currency in the reporting one, read from a million so rounding to cents doesn't lose a small unit (a
 * yen or a won); null without a rate, never a guess.
 * @param {(amount: string, currency: string) => number | null} value
 * @param {string} code
 */
export function unitIn(value, code) {
  const million = value('1000000', code);
  return million === null || million === undefined ? null : million / 1_000_000;
}
