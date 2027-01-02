// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Latest prices for holdings without a broker-supplied value, cached. Providers get ticker symbols only, never
// amounts; OLVOS_PRICES=off or Settings turns it off.
import { MINOR_QUOTES } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { DAY, localDate } from '../../shared/core/period.mjs';
import { createAllowance } from '../lib/allowance.mjs';
import { getJSON } from '../lib/http.mjs';
import { isObject, kept } from '../lib/kept.mjs';
import { BROWSER_UA } from '../operations/useragent.mjs';
import { normalTicker } from './logos.mjs';
import { ADAPTERS } from './quoteproviders.mjs';

const ENDPOINT = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const FRESH_MS = 12 * 3_600_000; // prices move daily; twice a day is plenty for a net-worth tracker
const MISSING_MS = 7 * DAY; // unknown symbols are retried weekly
/** Prices from providers with a key that one household member may cause to be asked for in a day. */
const KEYED_A_DAY = 100;
const MAX_ASKED = 100; // symbols looked up in one batch; the rest keep their last price until the next
// Where else a symbol may trade, by the currency it is held in (bare symbols are US listings).
const SUFFIXES = {
  USD: ['', '.L'],
  EUR: ['.DE', '.AS', '.PA', '.MI', '.MC', '.BR'],
  GBP: ['.L'],
  CHF: ['.SW'],
  CAD: ['.TO'],
  AUD: ['.AX'],
  SEK: ['.ST'],
  DKK: ['.CO'],
  NOK: ['.OL'],
  JPY: ['.T'],
  HKD: ['.HK'],
};

/** A quote response → { symbol, price, currency, date } or null. Strict: anything odd is no price. */
export function normalizeQuote(body, now = new Date()) {
  const meta = body?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.symbol !== 'string' || typeof meta.currency !== 'string') return null;
  let price = meta.regularMarketPrice;
  let currency = meta.currency;
  if (MINOR_QUOTES[currency]) [currency, price] = [MINOR_QUOTES[currency][0], price / MINOR_QUOTES[currency][1]];
  const time = Number(meta.regularMarketTime) * 1000;
  if (
    !Object.hasOwn(currencies, currency) ||
    typeof price !== 'number' ||
    !Number.isFinite(price) ||
    price <= 0 ||
    price > 1e9
  ) {
    return null;
  }
  // A quote from the future, or older than a month (delisted), is not a current price.
  if (!Number.isFinite(time) || time > now.getTime() + DAY || time < now.getTime() - 31 * DAY) {
    return null;
  }
  return {
    symbol: meta.symbol,
    price: String(Number(price.toPrecision(10))),
    currency,
    date: new Date(time).toISOString().slice(0, 10),
  };
}

/** Candidate listings for a symbol held in a currency, most likely first. */
export function listings(symbol, currency) {
  // A broker's own marks are not part of the listing: its session (".RTH", ".US") goes, its market codes (".NV",
  // ".ZU") become the exchange's.
  const s = normalTicker(symbol);
  if (!/^[A-Z0-9][A-Z0-9.\-=^]{0,19}$/.test(s)) return [];
  if (s.includes('.')) return [s]; // already names its exchange
  // A session mark says it is the US listing itself: no other market's is tried in its place.
  if (/\.(RTH|US|24-7)$/i.test(String(symbol ?? '').trim())) return [s];
  // A coin against the currency asked for (BTC-EUR) is one market of its own, on no exchange's list.
  if (currency && s.endsWith(`-${currency}`) && /^[A-Z0-9]{2,10}-[A-Z]{3}$/.test(s)) return [s];
  return (SUFFIXES[currency] ?? ['']).map(suffix => s + suffix);
}

const SETTINGS = kept('settings', 'settings', isObject);
/** A setting that is on unless turned off; off too while the settings can't be read, as nobody knows then. */
export const switchedOn = (store, name) =>
  !store.cache.unreadable?.(SETTINGS) && store.cache.get(SETTINGS)?.[name] !== false;

/** Prices are on unless the server forbids them (OLVOS_PRICES=off) or the user turned them off in Settings. */
export const pricesAllowed = (config, store) => config.prices !== false && switchedOn(store, 'prices');

/** Prices from the Settings → Market data providers in order; one that fails is skipped for the rest of the batch. */
export function createPrices(
  store,
  { fetchImpl = fetch, now = () => new Date(), enabled = () => true, providers = null } = {},
) {
  async function fetchQuote(listing) {
    try {
      const body = await getJSON(fetchImpl, `${ENDPOINT}${encodeURIComponent(listing)}?range=1d&interval=1d`, {
        headers: { 'User-Agent': BROWSER_UA },
        limit: 200_000,
      });
      return normalizeQuote(body, now()) ?? 'missing';
    } catch (error) {
      if (error.status === 404) return 'missing';
      // Asked without a key, so a refusal is only ever this service being unavailable.
      throw error.status ? Error('unavailable') : error;
    }
  }

  /** Yahoo: the listings a symbol may trade under, in the holding's currency. */
  async function fromYahoo(symbol, currency) {
    for (const listing of listings(symbol, currency)) {
      const found = await fetchQuote(listing);
      // Only a listing in the holding's own currency is the same thing at the same price.
      if (found !== 'missing' && found.currency === currency) return found;
    }
    return 'missing';
  }

  const keyed = createAllowance(KEYED_A_DAY, () => localDate(now()));
  const chain = () => providers?.active() ?? [{ id: 'yahoo' }];

  /** The latest price of `symbol` in `currency`, or null when unknown (off, not found, or offline). */
  async function quote(symbol, currency, batch = {}) {
    if (!enabled()) return null;
    // Bump the version to ask cached misses again after a change to how symbols are normalised.
    const key = `price:v2:${String(symbol).toUpperCase()}:${currency}`;
    const cached = store.cache.get(key);
    const age = cached ? now().getTime() - Date.parse(cached.fetchedAt) : Infinity;
    if (cached && age < (cached.missing ? MISSING_MS : FRESH_MS)) return cached.missing ? null : cached;
    if (batch.left !== undefined && --batch.left < 0) return cached && !cached.missing ? cached : null;
    batch.down ??= new Set();
    batch.status ??= new Map();
    let failed = false;
    for (const provider of chain()) {
      if (batch.down.has(provider.id)) {
        failed = true;
        continue;
      }
      const ask =
        provider.id === 'yahoo' ? ({ symbol, currency }) => fromYahoo(symbol, currency) : ADAPTERS[provider.id];
      if (!ask) continue;
      if (provider.apiKey && !keyed.take()) {
        failed = true;
        continue;
      }
      try {
        const generation = store.generation();
        const found = await ask({ symbol, currency, apiKey: provider.apiKey, fetchImpl });
        if (generation !== store.generation()) return null; // restored or erased meanwhile: don't bring this back
        batch.status.set(provider.id, { ok: true });
        // A price older than a month (delisted, or a provider's stale answer) is not a current price.
        const recent = found !== 'missing' && Date.parse(found.date) >= now().getTime() - 31 * DAY;
        if (recent && found.currency === currency) {
          const value = {
            symbol: String(symbol).toUpperCase(),
            ...found,
            provider: provider.id,
            fetchedAt: now().toISOString(),
          };
          store.cache.put(key, value);
          return value;
        }
      } catch (error) {
        // Offline, rate-limited or refused: keep any older price, don't remember "missing", ask the next provider.
        failed = true;
        batch.down.add(provider.id);
        batch.status.set(provider.id, { ok: false, error: error?.message || 'Unavailable.' });
      }
    }
    if (failed) return cached && !cached.missing ? cached : null;
    store.cache.put(key, { missing: true, fetchedAt: now().toISOString() });
    return null;
  }

  /** Prices for many holdings: { SYMBOL: quote }, symbols without a price left out. */
  async function quotes(symbols, currency) {
    const result = {};
    const batch = { left: MAX_ASKED };
    for (const symbol of new Set(symbols)) {
      const q = await quote(symbol, currency, batch);
      if (q) result[symbol] = q;
    }
    // One status line per provider per batch, for Settings → Market data.
    for (const [id, { ok, error }] of batch.status ?? []) providers?.record(id, ok, error);
    return result;
  }
  return { quote, quotes, enabled };
}
