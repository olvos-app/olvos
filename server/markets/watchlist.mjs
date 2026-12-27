// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Watchlist: listings to keep an eye on, saved with the workspace. Names and symbols only, never amounts; the
// prices are read on the Markets page like any other lookup, so nothing here contacts a price service.
import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';
import { shortText } from '../lib/validate.mjs';
export const WATCHLIST_KEY = kept('watchlist-v1', 'watchlist', validateWatchlist);
const LIMIT = 50;
const SYMBOL = /^[A-Z0-9.\-^=:]{1,32}$/;
const object = value => value && typeof value === 'object' && !Array.isArray(value);

export function validateWatchlist(value) {
  if (!object(value) || !Array.isArray(value.items) || value.items.length > LIMIT) throw fail('Invalid watchlist.');
  const seen = new Set();
  for (const item of value.items) {
    if (
      !object(item) ||
      Object.keys(item).some(key => !['symbol', 'name', 'kind', 'exchange', 'currency', 'addedOn'].includes(key)) ||
      !SYMBOL.test(item.symbol) ||
      seen.has(item.symbol) ||
      !shortText(item.name, 200) ||
      (item.kind != null && !shortText(item.kind, 40)) ||
      (item.exchange != null && !shortText(item.exchange, 60)) ||
      (item.currency != null && !shortText(item.currency, 8)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.addedOn)
    ) {
      throw fail('Invalid watchlist.');
    }
    seen.add(item.symbol);
  }
  return value;
}

export function createWatchlist(store, { today = () => localDate() } = {}) {
  const current = () => store.cache.get(WATCHLIST_KEY) ?? { items: [] };
  return {
    list: current,
    add(input) {
      if (!object(input) || typeof input.symbol !== 'string') throw fail('Choose a listing to watch.');
      const symbol = input.symbol.toUpperCase();
      if (!SYMBOL.test(symbol)) throw fail('Choose a listing to watch.');
      const { items } = current();
      if (items.some(item => item.symbol === symbol)) return { items };
      if (items.length >= LIMIT) throw fail(`The watchlist holds up to ${LIMIT} listings. Remove one first.`);
      const item = validateWatchlist({
        items: [
          {
            symbol,
            name: typeof input.name === 'string' ? input.name.slice(0, 200) : symbol,
            kind: typeof input.kind === 'string' ? input.kind.slice(0, 40) : null,
            exchange: typeof input.exchange === 'string' ? input.exchange.slice(0, 60) : null,
            currency: typeof input.currency === 'string' ? input.currency.slice(0, 8) : null,
            addedOn: today(),
          },
        ],
      }).items[0];
      const next = { items: [item, ...items] };
      store.cache.put(WATCHLIST_KEY, next);
      return next;
    },
    remove(symbol) {
      if (typeof symbol !== 'string') throw fail('Choose a listing to remove.');
      const next = { items: current().items.filter(item => item.symbol !== symbol.toUpperCase()) };
      store.cache.put(WATCHLIST_KEY, next);
      return next;
    },
  };
}
