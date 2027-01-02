// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Public HTTPS price links, with pinned DNS, bounded reads and durable per-holding status.
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { Worker } from 'node:worker_threads';

import { parse as parseHTML } from 'node-html-parser';

import { currencies, dateValid, parseCSV } from '../../shared/core/domain.mjs';
import { DAY, utcDay } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';
import { publicAddress } from '../lib/netguard.mjs';
import { UA } from '../operations/useragent.mjs';
import { sealedFor } from '../storage/sealed.mjs';

export const PRICE_FEEDS_KEY = kept('manual-price-feeds-v1', 'priceLinks', holds('feeds'));
const MAX_BODY = 512 * 1024;
const TIMEOUT = 10_000;

function feedUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw fail('Enter a public HTTPS link.');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw fail('Enter a public HTTPS link.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    (!host.includes('.') && !isIP(host)) ||
    (isIP(host) && !publicAddress(host))
  ) {
    throw fail('Use a public HTTPS link without sign-in details, a fragment or a custom port.');
  }
  return url;
}

// A dotted path with array indexes; a negative index counts from the end (rows[-1] is the last row), as in
// Vanguard-style price lists where the newest entry comes last.
function pathParts(path) {
  if (
    typeof path !== 'string' ||
    path.length > 200 ||
    !/^[A-Za-z_$][\w$-]*(?:(?:\.[A-Za-z_$][\w$-]*)|(?:\[-?\d{1,6}\]))*$/.test(path)
  ) {
    throw fail('Use a simple path such as data.nav[0].value or data.nav[-1].value.');
  }
  const parts = [...path.matchAll(/\[(-?\d+)\]|[^.[\]]+/g)].map(m => (m[1] !== undefined ? Number(m[1]) : m[0]));
  if (parts.some(part => ['__proto__', 'prototype', 'constructor'].includes(String(part)))) {
    throw fail('That path is not allowed.');
  }
  return parts;
}

export function extractPath(body, path) {
  return pathParts(path).reduce((value, key) => {
    if (typeof key === 'number') {
      if (!Array.isArray(value)) {
        return value !== null && typeof value === 'object' && Object.hasOwn(value, String(key))
          ? value[key]
          : undefined;
      }
      const index = key < 0 ? value.length + key : key;
      return index >= 0 && index < value.length ? value[index] : undefined;
    }
    return value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined;
  }, body);
}

function decimal(value) {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d{1,15}(?:\.\d{1,12})?$/.test(text)) throw fail('The price and multiplier must be positive decimal numbers.');
  const [whole, fraction = ''] = text.split('.');
  return { units: BigInt(whole + fraction), scale: fraction.length };
}

export function multiplyPrice(value, multiplier = '1') {
  const price = decimal(value);
  const factor = decimal(multiplier);
  const units = price.units * factor.units;
  const scale = price.scale + factor.scale;
  if (units <= 0n || units > 1_000_000_000_000n * 10n ** BigInt(scale)) {
    throw fail('The link did not return a valid positive price.');
  }
  const digits = units.toString().padStart(scale + 1, '0');
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/\.?0+$/, '') : digits;
}

/**
 * A number as a web page shows it: "1.234,56 €", "$1,234.56", "123.4". With both separators the last is the decimal
 * one; commas alone in groups of three are thousands.
 */
export function pageNumber(text) {
  const raw = String(text ?? '').replace(/[\s\u00a0\u202f']/g, '');
  const match = raw.match(/\d[\d.,]*/);
  if (!match) throw fail('The page did not show a number there.');
  let n = match[0].replace(/[.,]$/, '');
  const comma = n.lastIndexOf(','),
    dot = n.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) n = comma > dot ? n.replace(/\./g, '').replace(',', '.') : n.replace(/,/g, '');
  else if (comma >= 0) n = /^\d{1,3}(,\d{3})+$/.test(n) ? n.replace(/,/g, '') : n.replace(',', '.');
  else if ((n.match(/\./g) ?? []).length > 1) n = n.replace(/\./g, '');
  if (!/^\d{1,15}(\.\d{1,12})?$/.test(n)) throw fail('The page did not show a number there.');
  return n;
}

const HEADER_NAME = /^[A-Za-z][A-Za-z0-9-]{0,39}$/;
const RESERVED = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie', 'te', 'upgrade']);
/** Extra request headers, e.g. an API key: at most five, names checked, values kept short and on one line. */
export function validateHeaders(headers) {
  if (headers === undefined) return [];
  if (!Array.isArray(headers) || headers.length > 5) throw fail('Use at most five headers.');
  const seen = new Set();
  return headers.map(h => {
    const name = typeof h?.name === 'string' ? h.name.trim() : '';
    const value = typeof h?.value === 'string' ? h.value.trim() : '';
    if (!HEADER_NAME.test(name) || RESERVED.has(name.toLowerCase()) || seen.has(name.toLowerCase())) {
      throw fail('Header names are letters, digits and dashes, once each, and not Host, Cookie or similar.');
    }
    if (!value || value.length > 500 || /[\r\n\0]/.test(value)) {
      throw fail('Header values are one line of up to 500 characters.');
    }
    seen.add(name.toLowerCase());
    return { name, value };
  });
}

const SELECTOR = /^[^<>{};\0\r\n]{1,200}$/;
export function validateFeed(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Enter the price link details.');
  const keys = [
    'url',
    'format',
    'pricePath',
    'datePath',
    'priceColumn',
    'dateColumn',
    'selector',
    'dateSelector',
    'currency',
    'multiplier',
    'headers',
    'headerNames',
  ];
  if (Object.keys(input).some(key => !keys.includes(key))) throw fail('Unknown price link field.');
  const url = feedUrl(input.url).href;
  if (!['json', 'csv', 'html'].includes(input.format) || !Object.hasOwn(currencies, input.currency)) {
    throw fail('Choose JSON, CSV or a web page, and a currency.');
  }
  for (const key of ['pricePath', 'datePath', 'priceColumn', 'dateColumn', 'selector', 'dateSelector']) {
    if (input[key] !== undefined && typeof input[key] !== 'string') throw fail('Paths and column names must be text.');
  }
  if (input.multiplier !== undefined && !['number', 'string'].includes(typeof input.multiplier)) {
    throw fail('The multiplier must be a positive decimal number.');
  }
  const multiplier = String(input.multiplier ?? '1');
  multiplyPrice('1', multiplier);
  const result = { url, format: input.format, currency: input.currency, multiplier };
  const headers = validateHeaders(input.headers);
  if (headers.length) result.headers = headers;
  if (input.headerNames !== undefined) {
    if (
      !Array.isArray(input.headerNames) ||
      input.headerNames.length > 5 ||
      input.headerNames.some(n => typeof n !== 'string' || !HEADER_NAME.test(n))
    ) {
      throw fail('Invalid saved header names.');
    }
    if (input.headerNames.length) result.headerNames = [...input.headerNames];
  }
  if (input.format === 'html') {
    if (input.pricePath || input.datePath || input.priceColumn || input.dateColumn) {
      throw fail('Use selectors for a web page.');
    }
    for (const key of ['selector', 'dateSelector']) {
      if (input[key] === undefined || input[key] === '') continue;
      if (typeof input[key] !== 'string' || !SELECTOR.test(input[key].trim())) {
        throw fail('Enter a CSS selector such as #price or .quote .value.');
      }
      try {
        parseHTML('<p></p>').querySelector(input[key].trim());
      } catch {
        throw fail('That CSS selector is not valid.');
      }
      result[key] = input[key].trim();
    }
    if (!result.selector) throw fail('Enter the CSS selector of the price on the page.');
    return result;
  }
  if (input.format === 'json') {
    if (input.priceColumn || input.dateColumn) throw fail('Use paths for JSON, not columns.');
    pathParts(input.pricePath);
    result.pricePath = input.pricePath;
    if (input.datePath) {
      pathParts(input.datePath);
      result.datePath = input.datePath;
    }
  } else {
    if (input.pricePath || input.datePath) throw fail('Use columns for CSV, not paths.');
    for (const key of ['priceColumn', 'dateColumn']) {
      if (
        typeof input[key] !== 'string' ||
        !input[key].trim() ||
        input[key].length > 100 ||
        /[\r\n\0]/.test(input[key])
      ) {
        throw fail('Enter the exact price and date column names.');
      }
      result[key] = input[key];
    }
  }
  return result;
}

export function validateFeedStore(value) {
  if (!value || !Array.isArray(value.feeds) || value.feeds.length > 200) throw fail('Invalid saved price links.');
  const identities = new Set();
  for (const entry of value.feeds) {
    if (
      !entry ||
      !/^[A-Z0-9^][A-Z0-9.\-=^]{0,23}$/.test(entry.symbol) ||
      typeof entry.name !== 'string' ||
      entry.name.length > 120
    ) {
      throw fail('Invalid saved price link holding.');
    }
    const feed = validateFeed(entry.feed);
    if (feed.headers) throw fail('Saved price links keep header values sealed.');
    if (
      entry.sealedHeaders !== undefined &&
      (typeof entry.sealedHeaders !== 'string' || entry.sealedHeaders.length > 8000)
    ) {
      throw fail('Invalid saved price link headers.');
    }
    const key = `${entry.currency}:${entry.symbol}`;
    if (feed.currency !== entry.currency || identities.has(key)) {
      throw fail('Invalid saved price link currency or duplicate.');
    }
    identities.add(key);
    for (const field of ['checkedAt', 'lastSuccess']) {
      if (
        entry[field] !== undefined &&
        (typeof entry[field] !== 'string' || !Number.isFinite(Date.parse(entry[field])))
      ) {
        throw fail('Invalid saved price link check date.');
      }
    }
    if (entry.error != null && (typeof entry.error !== 'string' || entry.error.length > 240)) {
      throw fail('Invalid saved price link error.');
    }
    if (entry.lastPrice) {
      const point = entry.lastPrice;
      if (
        typeof point.price !== 'string' ||
        !/^\d{1,13}(?:\.\d{1,24})?$/.test(point.price) ||
        !(Number(point.price) > 0) ||
        Number(point.price) > 1e12 ||
        !dateValid(point.date) ||
        point.currency !== entry.currency
      ) {
        throw fail('Invalid saved price link price.');
      }
    }
  }
  return value;
}

/** The text a web page shows at a link's selectors; null where nothing matches. */
export function selected(text, feed) {
  const page = parseHTML(text);
  return {
    price: page.querySelector(feed.selector)?.text ?? null,
    date: feed.dateSelector ? (page.querySelector(feed.dateSelector)?.text.trim() ?? null) : null,
  };
}

/**
 * The same, read in a worker of its own with a memory cap and a time limit: a page or selector made to take too much of
 * either stops there, never in the server that answers requests.
 */
export function readPage(text, feed, { timeout = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pagereader-worker.mjs', import.meta.url), {
      workerData: { text, feed: { selector: feed.selector, dateSelector: feed.dateSelector } },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
    });
    const end = (settle, value) => {
      clearTimeout(timer);
      void worker.terminate();
      settle(value);
    };
    const unread = () => end(reject, fail('The link did not return a readable web page.'));
    const timer = setTimeout(() => end(reject, fail('That web page takes too long to read.')), timeout);
    worker.once('message', message => (message?.found ? end(resolve, message.found) : unread()));
    worker.once('error', unread);
  });
}

/** `page`: what `readPage` found, for a web page read beforehand. */
export function parseFeed(text, definition, today, page = null) {
  const feed = validateFeed(definition);
  const point = (price, date) => {
    if (typeof date !== 'string' || !dateValid(date) || date > today) {
      throw fail('The link must return a date up to today (YYYY-MM-DD).');
    }
    return { price: multiplyPrice(price, feed.multiplier), date, currency: feed.currency };
  };
  try {
    if (feed.format === 'html') {
      const found = page ?? selected(text, feed);
      if (found.price === null) throw fail('Nothing on the page matches that selector.');
      const shown = found.date;
      if (feed.dateSelector && !dateValid(shown ?? '')) throw fail('The date on the page must read YYYY-MM-DD.');
      return point(pageNumber(found.price), shown || today);
    }
    if (feed.format === 'json') {
      const body = JSON.parse(text);
      return point(extractPath(body, feed.pricePath), feed.datePath ? extractPath(body, feed.datePath) : today);
    }
    const [header, ...rows] = parseCSV(text);
    if (!header || new Set(header).size !== header.length) throw fail('CSV column names must be unique.');
    const priceIndex = header.indexOf(feed.priceColumn),
      dateIndex = header.indexOf(feed.dateColumn);
    if (priceIndex < 0 || dateIndex < 0 || !rows.length) throw fail('The CSV is missing a column or price row.');
    return rows
      .map(row => {
        if (row.length !== header.length) throw fail('The CSV has an incomplete row.');
        return point(row[priceIndex], row[dateIndex]);
      })
      .sort((left, right) => right.date.localeCompare(left.date))[0];
  } catch (error) {
    if (error.status === 400) throw error;
    throw fail(
      feed.format === 'html'
        ? 'The link did not return a readable web page.'
        : 'The link did not return valid JSON or CSV.',
    );
  }
}

export async function fetchFeedText(
  value,
  { resolve = lookup, requestImpl = request, maxBytes = MAX_BODY, timeoutMs = TIMEOUT, headers = [] } = {},
) {
  const url = feedUrl(value);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let abort;
  try {
    return await Promise.race([
      new Promise((_, reject) => {
        abort = () => reject(fail('The price link timed out.'));
        controller.signal.addEventListener('abort', abort, { once: true });
      }),
      (async () => {
        const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolve(host, { all: true });
        if (!addresses.length || addresses.some(item => !publicAddress(item.address))) {
          throw fail('The price link must resolve only to public addresses.');
        }
        controller.signal.throwIfAborted();
        const pinned = addresses[0];
        return new Promise((done, reject) => {
          const req = requestImpl(
            url,
            {
              method: 'GET',
              agent: false,
              signal: controller.signal,
              headers: {
                Accept: 'application/json, text/csv, text/html;q=0.9',
                'User-Agent': UA,
                ...Object.fromEntries(validateHeaders(headers).map(h => [h.name, h.value])),
              },
              lookup: (_hostname, options, callback) =>
                options.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family),
            },
            response => {
              if (response.statusCode !== 200) {
                response.destroy();
                reject(fail('The price link must return HTTP 200 directly (redirects are not followed).'));
                return;
              }
              const chunks = [];
              let bytes = 0;
              response.on('error', () => reject(fail('The price link could not be read.')));
              response.on('data', chunk => {
                bytes += chunk.length;
                if (bytes > maxBytes) {
                  reject(fail('The price link response is too large (maximum 512 KB).'));
                  response.destroy();
                  req.destroy();
                } else {
                  chunks.push(chunk);
                }
              });
              response.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
            },
          );
          req.on('error', () => reject(fail('The price link could not be reached.')));
          req.end();
        });
      })(),
    ]);
  } catch (error) {
    if (error.status === 400) throw error;
    throw fail('The price link could not be reached.');
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', abort);
  }
}

export function createPriceFeeds(
  store,
  { enabled = () => false, now = () => new Date(), readText = fetchFeedText, applyPrice, held } = {},
) {
  const running = new Set();
  const all = () => store.cache.get(PRICE_FEEDS_KEY)?.feeds ?? [];
  // Header values (API keys) are sealed and never leave the server: the list names them only.
  const list = () => all().map(({ sealedHeaders: _sealed, ...entry }) => entry);
  const purpose = sealedFor.priceFeed;
  const openHeaders = entry => {
    if (!entry?.sealedHeaders) return [];
    try {
      return store.auth.open(entry.sealedHeaders, purpose(entry.symbol, entry.currency));
    } catch {
      return null; // sealed on another server: the headers must be entered again
    }
  };
  /** Headers for a definition: typed now, or the saved ones of the link with the same address and header names. */
  const headersFor = (feed, entry = null) => {
    if (feed.headers?.length) return feed.headers;
    if (!feed.headerNames?.length) return [];
    const saved =
      entry ??
      all().find(
        item =>
          item.feed.url === feed.url && JSON.stringify(item.feed.headerNames) === JSON.stringify(feed.headerNames),
      );
    const headers = openHeaders(saved);
    if (!headers?.length) throw fail('Enter the header values again: they could not be read on this server.');
    return headers;
  };
  const write = feeds => store.cache.put(PRICE_FEEDS_KEY, { feeds });
  const identity = input => {
    const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
    if (!/^[A-Z0-9^][A-Z0-9.\-=^]{0,23}$/.test(symbol) || !Object.hasOwn(currencies, input.currency)) {
      throw fail('Choose a holding and currency.');
    }
    return { symbol, currency: input.currency };
  };
  const requireEnabled = () => {
    if (!enabled()) throw fail('Prices are turned off in Settings or by the host.');
  };
  async function test(input, entry = null) {
    requireEnabled();
    const feed = validateFeed(input);
    const generation = store.generation();
    const text = await readText(feed.url, { headers: headersFor(feed, entry) });
    requireEnabled();
    if (generation !== store.generation()) throw fail('The workspace changed. Try again.');
    return parseFeed(text, feed, utcDay(now()), feed.format === 'html' ? await readPage(text, feed) : null);
  }
  async function check(input, force = true) {
    requireEnabled();
    const { symbol, currency } = identity(input);
    const entry = all().find(item => item.symbol === symbol && item.currency === currency);
    if (!entry || !held(symbol, currency)) throw fail('Add a price link to a holding first.');
    const key = `${currency}:${symbol}`;
    if (running.has(key) || (!force && now().getTime() - Date.parse(entry.checkedAt || 0) < DAY)) {
      return { skipped: true };
    }
    running.add(key);
    const checkedAt = now().toISOString();
    const generation = store.generation();
    const current = () =>
      generation === store.generation() &&
      all().some(
        item =>
          item.symbol === symbol &&
          item.currency === currency &&
          item.checkedAt === checkedAt &&
          JSON.stringify(item.feed) === JSON.stringify(entry.feed),
      );
    const update = patch =>
      write(all().map(item => (item.symbol === symbol && item.currency === currency ? { ...item, ...patch } : item)));
    update({ checkedAt });
    try {
      const result = await test(entry.feed, entry);
      if (!current() || !held(symbol, currency)) return { skipped: true };
      await applyPrice({ symbol, name: entry.name, ...result });
      if (current()) update({ lastSuccess: now().toISOString(), lastPrice: result, error: null });
      return result;
    } catch (error) {
      if (current()) update({ error: error.status === 400 ? error.message : 'The price link could not be read.' });
      return { error: error.status === 400 ? error.message : 'The price link could not be read.' };
    } finally {
      running.delete(key);
    }
  }
  return {
    list,
    test,
    check,
    save(input) {
      const { symbol, currency } = identity(input);
      if (!held(symbol, currency)) throw fail('Add the holding first, then its price link.');
      const remaining = all().filter(item => item.symbol !== symbol || item.currency !== currency);
      if (input.feed === null) {
        write(remaining);
        return { removed: true };
      }
      const { headers, ...feed } = validateFeed(input.feed);
      if (feed.currency !== currency) throw fail('The price link currency must match the holding.');
      if (remaining.length >= 200) throw fail('At most 200 price links can be saved.');
      const previous = all().find(item => item.symbol === symbol && item.currency === currency);
      let sealedHeaders = null;
      if (headers?.length) {
        sealedHeaders = store.auth.seal(headers, purpose(symbol, currency));
        feed.headerNames = headers.map(h => h.name);
      } else if (feed.headerNames?.length) {
        // Sealed values go only where they were given for: the same address, under the same names.
        if (
          previous?.feed.url !== feed.url ||
          JSON.stringify(previous?.feed.headerNames) !== JSON.stringify(feed.headerNames) ||
          !openHeaders(previous)?.length
        ) {
          throw fail('Enter the header values again.');
        }
        sealedHeaders = previous.sealedHeaders;
      }
      write([
        ...remaining,
        {
          ...(JSON.stringify(previous?.feed) === JSON.stringify(feed) ? previous : {}),
          symbol,
          currency,
          name: String(input.name ?? '').slice(0, 120),
          feed,
          ...(sealedHeaders ? { sealedHeaders } : {}),
        },
      ]);
      return { saved: true };
    },
    async sync() {
      if (!enabled()) return { skipped: true };
      for (const entry of list()) {
        if (!enabled()) break;
        if (held(entry.symbol, entry.currency)) await check(entry, false);
      }
      return { skipped: false };
    },
  };
}
