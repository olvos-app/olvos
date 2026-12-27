// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Ready-made price links for common public sources. A template only fills in the form: the link is tested before it
// is saved, and the person checks that the site's terms allow it.
import type { PriceFeed } from './api';

/** Each template's name, code label and hint are in the pricefeed catalogue under `templates.<id>`. */
export type FeedTemplate = {
  id: 'coingecko' | 'euronext' | 'ft-etf' | 'ft-fund' | 'twelvedata';
  /** The code to start from, from the holding. */
  start: (holding: { symbol: string; currency: string }) => string;
  build: (code: string, currency: string) => Omit<PriceFeed, 'currency'>;
  /** A header the person must fill in, e.g. an API key. */
  header?: { name: string; prefix?: string };
};

const FT_PRICE = '.mod-tearsheet-overview__quote .mod-ui-data-list__value';

export const FEED_TEMPLATES: FeedTemplate[] = [
  {
    id: 'coingecko',
    start: h => h.symbol.toLowerCase(),
    build: (code, currency) => ({
      url: `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(code)}&vs_currencies=${currency.toLowerCase()}`,
      format: 'json',
      pricePath: `${code}.${currency.toLowerCase()}`,
      multiplier: '1',
    }),
  },
  {
    id: 'euronext',
    start: h => h.symbol,
    build: code => ({
      url: `https://live.euronext.com/en/ajax/getDetailedQuote/${encodeURIComponent(code)}`,
      format: 'html',
      selector: '#header-instrument-price',
      multiplier: '1',
    }),
  },
  {
    id: 'ft-etf',
    start: h => h.symbol.split('.')[0],
    build: code => ({
      url: `https://markets.ft.com/data/etfs/tearsheet/summary?s=${encodeURIComponent(code)}:LSE:GBX`,
      format: 'html',
      selector: FT_PRICE,
      multiplier: '0.01',
    }),
  },
  {
    id: 'ft-fund',
    start: h => h.symbol,
    build: (code, currency) => ({
      url: `https://markets.ft.com/data/funds/tearsheet/summary?s=${encodeURIComponent(code)}:${currency}`,
      format: 'html',
      selector: FT_PRICE,
      multiplier: '1',
    }),
  },
  {
    id: 'twelvedata',
    start: h => h.symbol,
    build: code => {
      const [symbol, mic] = code.split(':');
      return {
        url: `https://api.twelvedata.com/price?symbol=${encodeURIComponent(symbol)}${mic ? `&mic_code=${encodeURIComponent(mic)}` : ''}`,
        format: 'json',
        pricePath: 'price',
        multiplier: '1',
      };
    },
    header: { name: 'Authorization', prefix: 'apikey ' },
  },
];
