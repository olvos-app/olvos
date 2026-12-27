// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Latest-price adapters for keyed providers: { price, currency, date }, 'missing', or a throw when unreachable or
// refused. Strict: anything odd is no price.
import { currencies } from '../../shared/core/domain.mjs';
import { getJSON } from '../lib/http.mjs';

const MAX_BODY = 200_000;

/** The provider's answer, or `{ missing: true }` for a symbol it doesn't know (404). */
async function ask(fetchImpl, url, headers) {
  try {
    return await getJSON(fetchImpl, url, { headers, limit: MAX_BODY });
  } catch (error) {
    if (error.status === 404) return { missing: true };
    throw error;
  }
}

const day = seconds => new Date(seconds * 1000).toISOString().slice(0, 10);
const price = (value, currency, date) => {
  const n = Number(value);
  if (
    !Number.isFinite(n) ||
    n <= 0 ||
    n > 1e9 ||
    !Object.hasOwn(currencies, currency) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')
  ) {
    return 'missing';
  }
  return { price: String(Number(n.toPrecision(10))), currency, date };
};
// A bare symbol is a US listing unless it says otherwise.
const bare = symbol => String(symbol).toUpperCase().split('.')[0];

/** Market identifiers to try for a holding's currency, most likely first (Twelve Data takes MIC codes). */
export const MICS = {
  USD: [null],
  EUR: ['XETR', 'XAMS', 'XPAR', 'XMIL', 'XMAD', 'XBRU'],
  GBP: ['XLON'],
  CHF: ['XSWX'],
  CAD: ['XTSE'],
  AUD: ['XASX'],
  SEK: ['XSTO'],
  DKK: ['XCSE'],
  NOK: ['XOSL'],
  JPY: ['XTKS'],
  HKD: ['XHKG'],
};
// Alpha Vantage's own suffixes for the markets its free tier covers.
export const AV_SUFFIX = { USD: '', GBP: '.LON', EUR: '.DEX', CAD: '.TRT' };

// Precious metals by their ISO 4217 codes (or plain names), priced per troy ounce.
export const METAL_NAMES = { XAU: 'gold', XAG: 'silver', XPT: 'platinum', XPD: 'palladium' };
const metalOf = symbol => {
  const s = String(symbol).toUpperCase();
  return METAL_NAMES[s] ?? Object.values(METAL_NAMES).find(name => name.toUpperCase() === s) ?? null;
};

export const ADAPTERS = {
  async twelvedata({ symbol, currency, apiKey, fetchImpl }) {
    for (const mic of MICS[currency] ?? []) {
      const query = new URLSearchParams({ symbol: bare(symbol), ...(mic ? { mic_code: mic } : {}) });
      const body = await ask(fetchImpl, `https://api.twelvedata.com/quote?${query}`, {
        Authorization: `apikey ${apiKey}`,
      });
      if (body.status === 'error') {
        if (body.code === 401 || body.code === 403) throw Error('The key was refused.');
        if (body.code === 429) throw Error('Rate limit reached.');
        continue; // 400/404: not listed there
      }
      if (body.missing) continue;
      // Pence and other minor units are quoted in their own codes; only a listing in the holding's currency counts.
      const found = price(body.close, body.currency, String(body.datetime ?? '').slice(0, 10));
      if (found !== 'missing' && found.currency === currency) return found;
    }
    return 'missing';
  },

  async alphavantage({ symbol, currency, apiKey, fetchImpl }) {
    const suffix = AV_SUFFIX[currency];
    // London is quoted in pence or in pounds, and the answer doesn't say which: no price rather than one 100 times off.
    if (suffix === undefined || currency === 'GBP') return 'missing';
    const query = new URLSearchParams({
      function: 'TIME_SERIES_DAILY',
      symbol: bare(symbol) + suffix,
      outputsize: 'compact',
      apikey: apiKey,
    });
    const body = await ask(fetchImpl, `https://www.alphavantage.co/query?${query}`);
    if (body.Note || body.Information) throw Error('Rate limit reached.');
    if (body['Error Message'] || body.missing) return 'missing';
    const series = body['Time Series (Daily)'];
    if (!series || typeof series !== 'object') return 'missing';
    const latest = Object.keys(series).sort().at(-1);
    return price(series[latest]?.['4. close'], currency, latest);
  },

  async finnhub({ symbol, currency, apiKey, fetchImpl }) {
    if (currency !== 'USD' || String(symbol).includes('.')) return 'missing';
    const body = await ask(fetchImpl, `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(bare(symbol))}`, {
      'X-Finnhub-Token': apiKey,
    });
    if (body.missing || !body.c || !body.t) return 'missing'; // unknown symbols come back as zeros
    return price(body.c, 'USD', day(body.t));
  },

  async marketdata({ symbol, currency, apiKey, fetchImpl }) {
    if (currency !== 'USD' || String(symbol).includes('.')) return 'missing';
    const body = await ask(
      fetchImpl,
      `https://api.marketdata.app/v1/stocks/prices/${encodeURIComponent(bare(symbol))}/`,
      {
        Authorization: `Bearer ${apiKey}`,
      },
    );
    if (body.missing || body.s !== 'ok' || !Array.isArray(body.mid) || !Array.isArray(body.updated)) return 'missing';
    return price(body.mid[0], 'USD', day(body.updated[0]));
  },

  // Metals.dev takes the key in the query (its only option); spot prices per troy ounce in the holding's currency.
  async metalsdev({ symbol, currency, apiKey, fetchImpl }) {
    const metal = metalOf(symbol);
    if (!metal) return 'missing';
    const query = new URLSearchParams({ api_key: apiKey, currency, unit: 'toz' });
    const body = await ask(fetchImpl, `https://api.metals.dev/v1/latest?${query}`);
    if (body.missing) return 'missing';
    if (body.status !== 'success') {
      if (body.error_code === 1203) throw Error('Rate limit reached.');
      if (body.error_code === 1101 || body.error_code === 1102) throw Error('The key was refused.');
      return 'missing';
    }
    if (body.currency !== currency) return 'missing';
    const stamp = String(body.timestamps?.metal ?? body.timestamp ?? '').slice(0, 10);
    return price(body.metals?.[metal], currency, stamp);
  },
};
