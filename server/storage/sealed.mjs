// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Keys kept sealed inside saved values (an AI provider's, a market data provider's, a price link's headers): what each
// is sealed for, and where they are, so a backup that carries keys can take them to another server.

/** What a key is sealed for: one sealed for something else can't be opened in its place. */
export const sealedFor = {
  assistant: provider => `assistant-provider:${provider}`,
  market: provider => `market-provider:${provider}`,
  priceFeed: (symbol, currency) => `price-feed:${currency}:${symbol}`,
};

const entries = value => (value && typeof value === 'object' ? Object.entries(value) : []);
/** By the saved value's own name: the object each sealed key is in, its field, and what it is sealed for. */
const PLACES = {
  'assistant-v1': value => entries(value.providers).map(([id, saved]) => [saved, 'sealedKey', sealedFor.assistant(id)]),
  'market-providers-v1': value => entries(value.keys).map(([id]) => [value.keys, id, sealedFor.market(id)]),
  'manual-price-feeds-v1': value =>
    (Array.isArray(value.feeds) ? value.feeds : []).map(feed => [
      feed,
      'sealedHeaders',
      sealedFor.priceFeed(feed?.symbol, feed?.currency),
    ]),
};
const placesIn = ({ id, value }) =>
  (PLACES[id]?.(value ?? {}) ?? []).filter(([holder, field]) => typeof holder?.[field] === 'string');

/** The keys in these saved values, opened. One sealed on another server can't be, and is left out. */
export function openSealed(cache, open) {
  return cache.flatMap(kept =>
    placesIn(kept).flatMap(([holder, field, purpose]) => {
      try {
        return [{ id: kept.id, purpose, value: open(holder[field], purpose) }];
      } catch {
        return [];
      }
    }),
  );
}

/** A saved value with the keys that came with it sealed for this server. Without them it stays as it was. */
export function resealed(kept, secrets, seal) {
  const copy = structuredClone(kept.value);
  for (const [holder, field, purpose] of placesIn({ id: kept.id, value: copy })) {
    const secret = secrets.find(s => s.id === kept.id && s.purpose === purpose);
    if (secret) holder[field] = seal(secret.value, purpose);
  }
  return copy;
}
