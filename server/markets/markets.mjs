// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Asset lookup by name, symbol or ISIN, with prices from Yahoo Finance's public endpoints (sent names and symbols only,
// never amounts). Found assets go in a local catalogue (public data: kept out of backups). Off with prices.
import { ISIN, listingKey } from '../../shared/core/identifiers.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { EXCHANGE_SUFFIX } from '../lib/exchanges.mjs';
import { readText } from '../lib/http.mjs';
import { BROWSER_UA } from '../operations/useragent.mjs';
import { normalTicker } from './logos.mjs';
import { createMarketFacts, FACT_MODULES } from './marketfacts.mjs';
import {
  clean,
  covered,
  INTRADAY,
  LINES,
  normalizeChart,
  normalizeFinancials,
  normalizeNews,
  normalizeSearch,
  normalizeSimilar,
  normalizeSpark,
  parseUsList,
  parseXetraList,
  RANGE_SLACK,
  SPARK_BATCH,
  SYMBOL,
} from './marketformats.mjs';
import { listings } from './prices.mjs';
import { treasuryCusip } from './treasuries.mjs';

const SEARCH = 'https://query2.finance.yahoo.com/v1/finance/search';
const CHART = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const HEADERS = { Accept: 'application/json', 'User-Agent': BROWSER_UA };
const SEARCH_FRESH = 7 * DAY; // what a name finds rarely changes
const CHART_FRESH = 3_600_000; // prices: an hour is fresh enough for a lookup
const MAX_BODY = 4_000_000;
const MAX_RESULTS = 12;
const SPARK = 'https://query1.finance.yahoo.com/v7/finance/spark';
const SPARK_FRESH = 5 * 60_000; // today's move: a few minutes old is fine for an overview
const SPARK_MAX = 40; // symbols per call to this server
const LISTING_FRESH = 7 * DAY; // which listing a held symbol is priced on
const LISTING_MISS = DAY; // a symbol with no listing found is tried again the next day
const CALENDAR_MAX = 30; // listings per calendar
const CALENDAR_PARALLEL = 3; // facts asked at once
const FINANCIALS = 'https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/';
const SIMILAR = 'https://query2.finance.yahoo.com/v6/finance/recommendationsbysymbol/';
const DETAILS_FRESH = { financials: DAY, news: 30 * 60_000, similar: 7 * DAY };
/** Chart ranges: how far back, and the bar size that keeps each one to a few hundred points. */
export const RANGES = {
  '1d': ['1d', '5m'],
  '5d': ['5d', '30m'],
  '1m': ['1mo', '1d'],
  '6m': ['6mo', '1d'],
  ytd: ['ytd', '1d'],
  '1y': ['1y', '1d'],
  '5y': ['5y', '1wk'],
  max: ['max', '1mo'],
  // Five years of daily closes, for signals (not a range the chart offers).
  daily5y: ['5y', '1d'],
};
const INTRADAY_FRESH = 5 * 60_000;
/** Other listings to try for a bare symbol: the exchange's own first, then the currency's usual markets. */
export function alternatives(symbol, exchange, currency) {
  const mic = String(exchange ?? '')
    .trim()
    .toUpperCase();
  const out = [];
  if (EXCHANGE_SUFFIX[mic]) out.push(symbol + EXCHANGE_SUFFIX[mic]);
  for (const listing of listings(symbol, String(currency ?? '').toUpperCase())) {
    if (listing !== symbol && !out.includes(listing)) out.push(listing);
  }
  return out;
}
const NAME_FRESH = 30 * DAY; // a fund's name rarely changes

/** The full name found for an ISIN, or null. */
export const isinName = (store, isin) => (isin ? (store.cache.get(`isin-name:v1:${isin}`)?.name ?? null) : null);
/** Free lists of everything an exchange trades, downloaded by each server for its own catalogue. */
export const LISTS = {
  nasdaq: 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt',
  other: 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt',
  xetraPage: 'https://www.cashmarket.deutsche-boerse.com/cash-en/trading/Tradable-Instruments-Xetra/Downloads',
};
const LIST_FRESH = 7 * DAY;
const MAX_LIST = 20_000_000;
/** A held position's exchange, currency and the key its found listing is kept under (`symbol` null for a miss). */
export function heldListing(item) {
  const symbol = String(item?.symbol ?? '')
    .trim()
    .toUpperCase();
  const exchange = clean(item?.exchange).toUpperCase().slice(0, 12);
  const currency = /^[A-Z]{3}$/i.test(item?.currency ?? '') ? item.currency.toUpperCase() : '';
  // What decides the match is in its key, so one person's holding never settles which listing another's is.
  const name = clean(item?.name).slice(0, 120);
  const named = name.toUpperCase() === symbol ? '' : name.toUpperCase();
  const kind = item?.crypto === true ? 'crypto' : '';
  // Bump the version to find every listing again after a change to how listings are matched.
  return { exchange, currency, key: `market-listing:v3:${symbol}:${exchange}:${currency}:${kind}:${named}` };
}

// Words that say what kind of thing a listing is, not which one: two names sharing only these are not the same.
const GENERIC_WORDS = new Set(
  'etf etc etn ucits inc corp corporation plc ltd limited the of and fund funds class acc accumulation accumulating dist distributing usd eur gbp gbx chf jpy shares share trust company co holdings holding group index ord adr gdr common stock sa ag nv se spa as asa ab oyj'.split(
    ' ',
  ),
);
const nameWords = name =>
  new Set(
    String(name ?? '')
      .toLowerCase()
      // Accents aside (brokers often write NESTLE for Nestlé), and an apostrophe joins its word (L'OREAL).
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/['’]/g, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length > 1 && !GENERIC_WORDS.has(word)),
  );
/**
 * Whether a listing's name can be the holding's: they share a word that names it (a brand, an index, a ticker), so
 * a UCITS fund is never priced from another fund that happens to use the same ticker elsewhere.
 */
export function sameListing(holdingName, listingName) {
  const ours = nameWords(holdingName);
  const theirs = nameWords(listingName);
  // A name of only generic words says nothing either way.
  if (!ours.size || !theirs.size) return true;
  return [...ours].some(word => theirs.has(word));
}

/**
 * A daily chart's points without a session still under way (its last bar is then a price in passing, not a close).
 * Without a session end from the service, a last bar from the day of the reading is left out.
 */
export function completedPoints(chart, now = new Date()) {
  const points = chart?.points ?? [];
  const last = points.at(-1);
  if (!last) return points;
  const read = Date.parse(chart.fetchedAt ?? '') || now.getTime();
  if (!chart.session) return last.date >= new Date(read).toISOString().slice(0, 10) ? points.slice(0, -1) : points;
  if (last.date < chart.session.day) return points;
  return last.date === chart.session.day && read >= Date.parse(chart.session.ends) ? points : points.slice(0, -1);
}

/** The headlines kept for a listing when its details were last asked for (markets.details), or null if never. */
export const keptNews = (store, symbol) => {
  const kept = store.cache.get(`market-details:v1:news:${String(symbol).toUpperCase()}`);
  return kept ? (kept.data ?? []) : null;
};

export function createMarkets(store, { fetchImpl = fetch, now = () => new Date(), enabled = () => true } = {}) {
  let session = null;
  let authenticating = null;
  const read = (response, limit = MAX_BODY) => readText(response, limit, 'Price response too large.');
  async function authenticate() {
    if (session && now().getTime() - session.at < 3600000) return session;
    if (authenticating) return authenticating;
    authenticating = (async () => {
      if (!enabled()) throw Error('Prices are off.');
      const cookieResponse = await fetchImpl('https://fc.yahoo.com', {
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: HEADERS,
      });
      const cookie = cookieResponse.headers
        .getSetCookie()
        .map(value => value.split(';')[0])
        .join('; ');
      await cookieResponse.body?.cancel();
      if (!cookie || cookie.length > 8192 || !enabled()) throw Error('Price session unavailable.');
      const response = await fetchImpl('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        // The crumb is plain text: asked for as JSON, the service refuses it (406).
        headers: { ...HEADERS, Accept: 'text/plain', Cookie: cookie },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw Error('Price session unavailable.');
      }
      const crumb = (await read(response, 1024)).trim();
      if (!crumb || /[\s<>]/.test(crumb)) throw Error('Price session unavailable.');
      session = { cookie, crumb, at: now().getTime() };
      return session;
    })();
    try {
      return await authenticating;
    } finally {
      authenticating = null;
    }
  }
  async function summary(symbol) {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${FACT_MODULES.join(',')}`;
    const send = async credentials => {
      if (!enabled()) throw Error('Prices are off.');
      return fetchImpl(credentials ? `${url}&crumb=${encodeURIComponent(credentials.crumb)}` : url, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: credentials ? { ...HEADERS, Cookie: credentials.cookie } : HEADERS,
      });
    };
    let response = await send(session && now().getTime() - session.at < 3600000 ? session : null);
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      session = null;
      response = await send(await authenticate());
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw Error('Market facts unavailable.');
    }
    return JSON.parse(await read(response));
  }
  const facts = createMarketFacts(store, { request: summary, enabled, now });
  async function get(url) {
    const r = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: HEADERS,
    });
    if (r.status === 404) return null;
    if (!r.ok) throw fail('The price service isn’t answering. Try again later.', 502);
    const text = await readText(r, MAX_BODY, 'The price service sent too much.').catch(error => {
      throw fail(error.message, 502);
    });
    return JSON.parse(text);
  }

  /** Assets matching the text: the local catalogue at once, and the price service when it hasn't been asked lately. */
  async function search({ q }) {
    const text = clean(q).slice(0, 60);
    if (text.length < 1) return { results: [], online: enabled() };
    const local = () => store.catalogue.find(text, MAX_RESULTS);
    if (!enabled()) return { results: local(), online: false };
    const key = `market-search:v1:${text.toLowerCase()}`;
    const asked = store.cache.get(key);
    if (!asked || now().getTime() - Date.parse(asked.at) > SEARCH_FRESH) {
      const generation = store.generation();
      let found;
      try {
        found = normalizeSearch(
          await get(`${SEARCH}?q=${encodeURIComponent(text)}&quotesCount=${MAX_RESULTS}&newsCount=0&listsCount=0`),
        );
      } catch {
        return { results: local(), online: false }; // offline: what's known locally still answers
      }
      if (generation !== store.generation()) return { results: [], online: true };
      if (found) {
        store.catalogue.put(found, now().getTime());
        store.cache.put(key, { at: now().toISOString(), symbols: found.map(a => a.symbol) });
        // The service's own order first (it ranks by relevance), then anything else known locally.
        const ranked = found.map(a => store.catalogue.get(a.symbol) ?? a);
        const rest = local().filter(a => !ranked.some(r => r.symbol === a.symbol));
        return { results: [...ranked, ...rest].slice(0, MAX_RESULTS), online: true };
      }
    }
    const remembered = (asked?.symbols ?? []).map(s => store.catalogue.get(s)).filter(Boolean);
    const rest = local().filter(a => !remembered.some(r => r.symbol === a.symbol));
    return { results: [...remembered, ...rest].slice(0, MAX_RESULTS), online: true };
  }

  /**
   * One asset's price and closes over a range, cached for an hour. A bare symbol without prices is tried on the
   * listings its exchange and currency imply; `retry` asks again about a saved miss.
   */
  async function chart({ symbol, range = '1y', exchange, currency, name, retry = false }) {
    // Asked with a broker's own session mark ("RL.RTH"): the listing itself is what has prices.
    const s = normalTicker(symbol);
    if (!SYMBOL.test(s)) throw fail('Choose an asset.');
    if (!Object.hasOwn(RANGES, range)) throw fail('Choose a range.');
    // A US Treasury has no chart on the quote service, and its CUSIP isn't sent there.
    if (treasuryCusip(s)) throw fail('No market data for this asset.', 404);
    // With the holding's name, a listing named for another fund with the same ticker is passed over.
    const wanted = clean(name).slice(0, 120);
    const fits = found => !wanted || wanted.toUpperCase() === s || !found.name || sameListing(wanted, found.name);
    try {
      const found = await chartFor(s, range, retry === true);
      if (s.includes('.') || fits(found)) return found;
    } catch (error) {
      if (error.status !== 404 || s.includes('.')) throw error;
    }
    for (const candidate of alternatives(s, exchange, currency)) {
      try {
        const found = await chartFor(candidate, range, retry === true);
        if (fits(found)) return found;
      } catch (inner) {
        if (inner.status !== 404) throw inner;
      }
    }
    throw fail('No prices for this asset.', 404);
  }

  // A saved chart that doesn't state where its change starts, or its price's day, says so; neither is worked out
  // afterwards. A time from before 1970's first second (a missing one read as zero) is no time.
  const stated = chart => ({
    ...chart,
    baseline: chart.baseline ?? null,
    interval: chart.interval ?? null,
    at: chart.at && Date.parse(chart.at) > 0 ? chart.at : null,
    date: chart.date ?? null,
  });
  async function chartFor(s, range, retry) {
    const key = `market-chart:v3:${s}:${range}`;
    const cached = store.cache.get(key);
    // One saved before the server stated where the change starts, or the price's day, is read again when it can be,
    // and kept if it can't.
    const unstated =
      cached && !cached.missing && (cached.chart.baseline === undefined || cached.chart.date === undefined);
    const fresh =
      cached &&
      !unstated &&
      !(cached.missing && retry) &&
      now().getTime() - Date.parse(cached.fetchedAt) < (INTRADAY.has(range) ? INTRADAY_FRESH : CHART_FRESH);
    const known = store.catalogue.get(s);
    if (fresh || !enabled()) {
      if (cached && !cached.missing) {
        return { ...stated(cached.chart), fetchedAt: cached.fetchedAt, stale: !fresh, known };
      }
      if (!enabled()) throw fail('Prices are turned off in Settings.', 409);
      throw fail('No prices for this asset.', 404);
    }
    const [period, interval] = RANGES[range];
    let body;
    const generation = store.generation();
    try {
      body = await get(`${CHART}${encodeURIComponent(s)}?range=${period}&interval=${interval}&events=div`);
    } catch (error) {
      if (cached && !cached.missing) {
        return { ...stated(cached.chart), fetchedAt: cached.fetchedAt, stale: true, known };
      }
      throw error;
    }
    if (generation !== store.generation()) throw fail('Try again.', 409);
    const result = body && normalizeChart(body, range);
    // An answer that covers less of the range than the bars saved (a price, or only its latest days) leaves them, and
    // brings only its price.
    const today = now().toISOString().slice(0, 10);
    const kept = cached && !cached.missing && cached.chart.points?.length >= 2 ? cached.chart : null;
    const thinner =
      !(result?.points.length >= 2) ||
      covered(range, result.points, today) + RANGE_SLACK < covered(range, kept?.points ?? [], today);
    if (kept && thinner) {
      // Its price joins them only when it is for the same listing in the same currency, with a time no older than
      // theirs; another, or one without a time, leaves them whole.
      const same =
        result &&
        result.symbol === kept.symbol &&
        result.currency === kept.currency &&
        result.at &&
        (!kept.at || Date.parse(result.at) >= Date.parse(kept.at));
      const quote = same ? { price: result.price, at: result.at, date: result.date } : {};
      return { ...stated(kept), ...quote, fetchedAt: cached.fetchedAt, stale: true, known };
    }
    if (!result) {
      if (unstated) return { ...stated(cached.chart), fetchedAt: cached.fetchedAt, stale: true, known };
      store.cache.put(key, { missing: true, fetchedAt: now().toISOString() });
      throw fail('No prices for this asset.', 404);
    }
    const fetchedAt = now().toISOString();
    store.cache.put(key, { chart: result, fetchedAt });
    // The chart names the asset too: keep the catalogue entry complete with its currency.
    store.catalogue.put(
      [
        {
          symbol: result.symbol,
          name: known?.name ?? result.name ?? result.symbol,
          kind: known?.kind ?? result.kind ?? 'Stock',
          exchange: known?.exchange ?? result.exchange,
          currency: result.currency,
        },
      ],
      now().getTime(),
    );
    return { ...result, fetchedAt, stale: false, known: store.catalogue.get(result.symbol) };
  }

  async function text(url) {
    const r = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(60000),
      headers: { 'User-Agent': HEADERS['User-Agent'] },
    });
    if (!r.ok) throw Error(`List unavailable (${r.status})`);
    return readText(r, MAX_LIST, 'List too large');
  }

  /** Fill the catalogue from the free exchange lists, weekly; each list stands alone. Nothing personal is sent. */
  async function preload({ force = false } = {}) {
    if (!enabled()) return { skipped: 'off' };
    const last = store.cache.get('market-lists:v1');
    if (!force && last && now().getTime() - Date.parse(last.at) < LIST_FRESH) return { skipped: 'fresh', ...last };
    const generation = store.generation();
    const counts = {};
    const failed = [];
    const jobs = {
      nasdaq: async () => parseUsList(await text(LISTS.nasdaq), 'NASDAQ'),
      other: async () => parseUsList(await text(LISTS.other)),
      xetra: async () => {
        // The file's address changes now and then; the downloads page always links the current one.
        const page = await text(LISTS.xetraPage);
        const href = [...page.matchAll(/href="([^"]{1,2000})"/gi)]
          .map(match => match[1])
          .find(link => /t7-xetr-allTradableInstruments\.csv$/i.test(link));
        if (!href) throw Error('Xetra list link not found');
        const file = new URL(href, LISTS.xetraPage);
        if (file.protocol !== 'https:' || !file.hostname.endsWith('.deutsche-boerse.com')) {
          throw Error('Xetra list link not found');
        }
        return parseXetraList(await text(file.href));
      },
    };
    for (const [name, job] of Object.entries(jobs)) {
      try {
        const assets = await job();
        if (generation !== store.generation()) return { skipped: 'changed' };
        store.catalogue.seed(assets, now().getTime());
        counts[name] = assets.length;
      } catch {
        failed.push(name);
      }
    }
    const result = { at: now().toISOString(), counts, failed };
    // Only a run that got something counts as done; otherwise the next start tries again.
    if (Object.keys(counts).length) store.cache.put('market-lists:v1', result);
    return result;
  }

  /**
   * Full names for held ISINs from the price service's search (only the ISIN is sent), for brokers' terse names.
   * Each ISIN is asked once a month at most; one failure ends the run.
   */
  async function nameIsins(isins, { limit = 60, pause = 300 } = {}) {
    if (!enabled()) return { named: 0, skipped: 'off' };
    const due = [...new Set(isins)]
      .filter(isin => ISIN.test(isin))
      .filter(isin => {
        const saved = store.cache.get(`isin-name:v1:${isin}`);
        return !saved || now().getTime() - Date.parse(saved.at) > NAME_FRESH;
      })
      .slice(0, limit);
    let named = 0;
    for (const isin of due) {
      let body;
      try {
        body = await get(`${SEARCH}?q=${encodeURIComponent(isin)}&quotesCount=5&newsCount=0&listsCount=0`);
      } catch {
        break; // offline or rate-limited: try again on the next run
      }
      const quote = (body?.quotes ?? []).find(q => typeof q?.longname === 'string' && q.longname.trim());
      const name = quote ? clean(quote.longname).slice(0, 120) : null;
      store.cache.put(`isin-name:v1:${isin}`, { name, at: now().toISOString() });
      if (name) named++;
      if (pause) await new Promise(done => setTimeout(done, pause));
    }
    return { named, asked: due.length };
  }

  /** Today's price and move for several listings, kept a few minutes; on failure what was kept is marked stale. */
  async function spark({ symbols } = {}) {
    const wanted = [
      ...new Set(
        (Array.isArray(symbols) ? symbols : []).map(s =>
          String(s ?? '')
            .trim()
            .toUpperCase(),
        ),
      ),
    ]
      .filter(s => SYMBOL.test(s) && !treasuryCusip(s))
      .slice(0, SPARK_MAX);
    const quotes = {};
    const due = [];
    for (const s of wanted) {
      // v2: kept quotes measure the day's move only from a reported close; earlier ones may not.
      const cached = store.cache.get(`market-spark:v2:${s}`);
      const fresh = cached && now().getTime() - Date.parse(cached.fetchedAt) < SPARK_FRESH;
      quotes[s] = cached?.quote ? { ...cached.quote, fetchedAt: cached.fetchedAt, stale: !fresh } : null;
      if (!fresh) due.push(s);
    }
    if (!enabled()) return { quotes, online: false };
    let online = true;
    const generation = store.generation();
    for (let i = 0; i < due.length; i += SPARK_BATCH) {
      const batch = due.slice(i, i + SPARK_BATCH);
      let found;
      try {
        const body = await get(`${SPARK}?symbols=${batch.map(encodeURIComponent).join(',')}&range=1d&interval=15m`);
        found = body ? normalizeSpark(body) : {};
      } catch {
        online = false;
        break; // offline or refused: what was kept still answers
      }
      if (generation !== store.generation()) return { quotes: {}, online };
      const fetchedAt = now().toISOString();
      for (const s of batch) {
        const quote = found?.[s];
        if (!quote) continue;
        store.cache.put(`market-spark:v2:${s}`, { quote, fetchedAt });
        quotes[s] = { ...quote, fetchedAt, stale: false };
      }
    }
    return { quotes, online };
  }

  /**
   * Today's move for held listings. A broker's bare symbol is matched once to a listing by exchange and currency (its
   * own currency first, so a euro buy isn't priced in dollars), kept a week (a miss a day).
   */
  async function held({ items } = {}) {
    const seen = new Set();
    const wanted = [];
    for (const item of Array.isArray(items) ? items : []) {
      const symbol = String(item?.symbol ?? '')
        .trim()
        .toUpperCase();
      // A fund known only by its ISIN has no listing on the service: it's priced by hand or by its source.
      if (!SYMBOL.test(symbol) || treasuryCusip(symbol) || ISIN.test(symbol)) continue;
      const { exchange, currency, key } = heldListing({ ...item, symbol });
      const id = listingKey({ symbol, exchange: item?.exchange, currency: item?.currency });
      if (seen.has(id)) continue;
      seen.add(id);
      const name = clean(item?.name).slice(0, 120);
      // A name that is only the ticker says nothing about which listing it is.
      wanted.push({
        id,
        symbol,
        exchange,
        currency,
        crypto: item?.crypto === true,
        key,
        name: name.toUpperCase() === symbol ? '' : name,
      });
      if (wanted.length === SPARK_MAX) break;
    }
    const resolved = {};
    const due = [];
    for (const item of wanted) {
      const cached = store.cache.get(item.key);
      const age = cached ? now().getTime() - Date.parse(cached.fetchedAt) : Infinity;
      if (cached && age < (cached.symbol ? LISTING_FRESH : LISTING_MISS)) resolved[item.id] = cached.symbol;
      else due.push(item);
    }
    let online = enabled();
    if (due.length && online) {
      const candidatesOf = ({ symbol, exchange, currency, crypto }) =>
        [
          ...new Set([
            ...(crypto && !symbol.includes('-') ? [`${symbol}-${currency || 'USD'}`, `${symbol}-USD`] : []),
            symbol,
            ...(symbol.includes('.') || symbol.includes('-') ? [] : alternatives(symbol, exchange, currency)),
          ]),
        ]
          .filter(c => SYMBOL.test(c))
          .slice(0, 4);
      // Asked in groups that fit one call; each holding takes the first listing in its own currency, else the first,
      // among those whose name can be the holding's. None fitting leaves it without a listing rather than another's.
      let group = [];
      const settle = async () => {
        const result = await spark({ symbols: group.flatMap(candidatesOf) });
        if (!result.online) online = false;
        for (const item of group) {
          const found = candidatesOf(item).filter(
            // A coin's listings are its own symbol with a currency, never another fund's, and named differently.
            c =>
              result.quotes[c] &&
              (item.crypto || !item.name || !result.quotes[c].name || sameListing(item.name, result.quotes[c].name)),
          );
          const pick =
            found.find(c => !item.currency || result.quotes[c].currency.toUpperCase() === item.currency) ??
            found[0] ??
            null;
          if (pick || result.online) store.cache.put(item.key, { symbol: pick, fetchedAt: now().toISOString() });
          resolved[item.id] = pick;
        }
        group = [];
      };
      for (const item of due) {
        if (group.flatMap(candidatesOf).length + candidatesOf(item).length > SPARK_MAX) await settle();
        group.push(item);
      }
      if (group.length) await settle();
    }
    const listings = [...new Set(Object.values(resolved).filter(Boolean))];
    const result = listings.length ? await spark({ symbols: listings }) : { quotes: {}, online };
    // By symbol for whoever holds a ticker once (the first asked about stands); `byListing` tells a ticker held on two
    // exchanges, or in two currencies, apart. `listings`: the listing found for each symbol, null when none fits.
    const quotes = {};
    const byListing = {};
    const found = {};
    for (const { id, symbol } of wanted) {
      byListing[id] = resolved[id] ? (result.quotes[resolved[id]] ?? null) : null;
      if (Object.hasOwn(quotes, symbol)) continue;
      quotes[symbol] = byListing[id];
      if (Object.hasOwn(resolved, id)) found[symbol] = resolved[id];
    }
    return { quotes, byListing, online: online && result.online, listings: found };
  }

  /**
   * Upcoming results, ex-dividend and payment days for several listings, from their public facts (kept a day). A
   * listing whose facts can't be had is left out.
   */
  async function calendar({ symbols } = {}) {
    const wanted = [
      ...new Set(
        (Array.isArray(symbols) ? symbols : []).map(s =>
          String(s ?? '')
            .trim()
            .toUpperCase(),
        ),
      ),
    ]
      .filter(s => SYMBOL.test(s) && !treasuryCusip(s))
      .slice(0, CALENDAR_MAX);
    const events = [];
    let online = enabled();
    for (let i = 0; i < wanted.length; i += CALENDAR_PARALLEL) {
      await Promise.all(
        wanted.slice(i, i + CALENDAR_PARALLEL).map(async listing => {
          let found;
          try {
            found = await facts({ symbol: listing });
          } catch {
            online = false;
            return;
          }
          if (found?.online === false) online = false;
          const e = found?.data?.events;
          if (!e) return;
          if (e.earningsFrom) events.push({ listing, kind: 'results', date: e.earningsFrom, to: e.earningsTo ?? null });
          if (e.exDividendDate) events.push({ listing, kind: 'exDividend', date: e.exDividendDate, to: null });
          if (e.dividendDate) events.push({ listing, kind: 'dividend', date: e.dividendDate, to: null });
        }),
      );
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || a.listing.localeCompare(b.listing));
    return { events, online };
  }

  /**
   * More about one listing, each part kept on its own (financials a day, news half an hour, similar a week). Only the
   * symbol is sent; with prices off, only what's kept is shown.
   */
  async function details({ symbol } = {}) {
    const s = String(symbol ?? '')
      .trim()
      .toUpperCase();
    if (!SYMBOL.test(s) || treasuryCusip(s)) throw fail('Choose an asset.');
    const until = Math.floor(now().getTime() / 1000);
    const types = ['annual', 'quarterly']
      .flatMap(period => Object.values(LINES).map(line => `${period}${line}`))
      .join(',');
    const parts = {
      financials: [
        `${FINANCIALS}${encodeURIComponent(s)}?type=${types}&period1=${until - 6 * 366 * 86400}&period2=${until}`,
        body => normalizeFinancials(body),
      ],
      news: [
        `${SEARCH}?q=${encodeURIComponent(s)}&quotesCount=0&newsCount=12&listsCount=0`,
        body => normalizeNews(body, s),
      ],
      similar: [`${SIMILAR}${encodeURIComponent(s)}`, body => normalizeSimilar(body, s)],
    };
    const out = { symbol: s, online: enabled() };
    const generation = store.generation();
    await Promise.all(
      Object.entries(parts).map(async ([part, [url, normalize]]) => {
        const key = `market-details:v1:${part}:${s}`;
        const cached = store.cache.get(key);
        const fresh = cached && now().getTime() - Date.parse(cached.fetchedAt) < DETAILS_FRESH[part];
        out[part] = cached?.data ?? null;
        if (fresh || !enabled()) return;
        try {
          const body = await get(url);
          const data = body ? normalize(body) : null;
          if (generation !== store.generation()) return;
          store.cache.put(key, { data, fetchedAt: now().toISOString() });
          out[part] = data;
        } catch {
          out.online = false; // offline or refused: what was kept still answers
        }
      }),
    );
    return out;
  }

  return { search, chart, facts, spark, held, calendar, details, preload, nameIsins, enabled };
}
