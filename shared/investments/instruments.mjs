// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Security identity and listing identity differ: ticker text alone is not globally unique.
import { isIsin } from '../core/identifiers.mjs';
import { assetClassOf, knownAssetClass } from './assets.mjs';
const clean = value =>
  String(value || '')
    .trim()
    .toUpperCase();
const EXCHANGES = { NASDAQ: 'XNAS', NYSE: 'XNYS', LSE: 'XLON', LSEETF: 'XLON', IBIS: 'XETR', IBIS2: 'XETR' };
const SHARES = ['Stock', 'ETF', 'Fund'];
/** Whether a saved record is of a leveraged position, which only follows what its symbol names. */
const follows = record => [record.sourceAssetClass, record.assetClass].some(w => knownAssetClass(w, record) === 'CFD');
/**
 * What a symbol names, for its picture: a coin or a listed security. Null when the records of the holding don’t say or
 * disagree.
 */
export function logoIdentity(symbol, records, accountKind) {
  if (!symbol) return null;
  const direct = records.filter(record => !follows(record));
  const naming = direct.length ? direct : records;
  const kinds = new Set(
    naming
      .flatMap(record => [record.sourceAssetClass, record.assetClass].map(word => knownAssetClass(word, record)))
      .filter(kind => kind && kind !== 'CFD'),
  );
  if (!kinds.size && accountKind === 'Crypto') kinds.add('Crypto');
  // A coin is kept as its market when added by hand (BTC-EUR); its picture goes by its own letters.
  if (kinds.size && [...kinds].every(kind => kind === 'Crypto')) return { symbol: symbol.split('-')[0], crypto: true };
  if (![...kinds].every(kind => SHARES.includes(kind))) return null;
  const isins = new Set(naming.map(record => clean(record.isin)).filter(isIsin));
  const exchanges = new Set(
    naming.map(record => EXCHANGES[clean(record.exchange)] || clean(record.exchange)).filter(Boolean),
  );
  if (!kinds.size && !isins.size) return null;
  // Two securities, or two listings with no ISIN to tie them together. One ISIN on several exchanges is one security.
  if (isins.size > 1 || (!isins.size && exchanges.size > 1)) return null;
  const [isin] = isins;
  const [exchange] = exchanges.size === 1 ? exchanges : [];
  return { symbol, crypto: false, ...(isin ? { isin } : {}), ...(exchange ? { exchange } : {}) };
}
/** One account's position, for facts that must apply there alone. */
export const positionKey = (position, scope) =>
  JSON.stringify([
    'position',
    scope,
    position.instrumentId || clean(position.symbol) || position.externalId || position.name,
  ]);

/**
 * The holding an address names: by its key, else the one holding whose source gives that key (its facts were corrected),
 * else, with `shown` (the scopes of the holding last shown there), the one that holds those positions now.
 * Null when none or more than one could be meant.
 * @template {{ key: string, metadataKeys?: string[], scopes?: { key: string }[] }} H
 * @param {H[]} holdings
 * @param {string} key
 * @param {string[] | null} [shown]
 * @returns {H | null}
 */
export function holdingAt(holdings, key, shown = null) {
  const exact = holdings.find(h => h.key === key);
  if (exact) return exact;
  const one = found => (found.length === 1 ? found[0] : null);
  if (shown?.length) return one(holdings.filter(h => h.scopes?.some(scope => shown.includes(scope.key))));
  return one(holdings.filter(h => h.metadataKeys?.includes(key)));
}

/** Holding keys replaced between two maps of position to key, as [from, to]: only when every position went along. */
export function movedKeys(before, after) {
  const still = new Set(after.values());
  const to = new Map();
  for (const [position, key] of before) {
    if (still.has(key) || !after.has(position)) continue;
    to.set(key, (to.get(key) ?? new Set()).add(after.get(position)));
  }
  return [...to].filter(([, keys]) => keys.size === 1).map(([from, keys]) => [from, [...keys][0]]);
}

/** Entries kept by holding key, moved along `moves`. One already kept under the new key stays, and so does the old. */
export function rekeyed(entries, moves) {
  const next = { ...entries };
  for (const [from, to] of moves) {
    if (!Object.hasOwn(next, from) || Object.hasOwn(next, to)) continue;
    next[to] = next[from];
    delete next[from];
  }
  return next;
}

export function instrumentIdentity(position, scope = 'unknown') {
  const type = assetClassOf(position.assetClass, position);
  const symbol = clean(position.symbol);
  const exchange = EXCHANGES[clean(position.exchange)] || clean(position.exchange);
  const quote = clean(position.quoteCurrency);
  const isin = clean(position.isin);
  const listing = exchange && symbol && quote ? ['listing', type, exchange, symbol, quote] : null;
  // CFDs and derivatives must not inherit the identity of their underlying security.
  const derivative =
    ['CFD', 'Option', 'Future'].includes(type) ||
    ['CFD', 'Option', 'Future'].includes(position.sourceAssetClass) ||
    Number(position.leverage) > 1;
  const key =
    !derivative && isIsin(isin)
      ? ['isin', type, isin]
      : (!derivative && listing) || [
          'source',
          scope,
          type,
          exchange,
          position.instrumentId || position.externalId || `${symbol}:${position.name}`,
        ];
  return {
    key: JSON.stringify(key),
    listingKey: JSON.stringify(listing || ['unresolved', scope, exchange, symbol, quote]),
    confidence: key[0] === 'source' ? 'source' : key[0],
    symbol,
    exchange: exchange || null,
    quoteCurrency: quote || null,
  };
}
