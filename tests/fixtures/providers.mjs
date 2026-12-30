// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic provider response, not an account export.
import { marketFactsFixture } from './marketfacts.mjs';
export function etoroFixture(overrides = {}) {
  return {
    cid: 123456,
    timestamp: '2026-10-28T12:00:00Z',
    accountCurrency: 'USD',
    accountTotals: { accountAvailableCash: 120.15, accountTotalValue: 1540.35 },
    instrumentAggregates: [{ instrumentId: 101, netUnits: 2.5, liquidationValueAccountCurrency: 1000.1 }],
    mirrors: [
      {
        mirrorId: 27,
        mirrorAvailableCash: 20.1,
        mirrorTotals: { mirrorLiquidationValue: 420.1 },
        instrumentAggregates: [{ instrumentId: 202, netUnits: 3, liquidationValueAccountCurrency: 400 }],
      },
    ],
    ...overrides,
  };
}
export const emptyWorkspace = () => ({ version: 1, demo: false, accounts: [], transactions: [] });
export function pnlFixture() {
  const position = (id, instrumentId, extra = {}) => ({
    positionID: id,
    instrumentID: instrumentId,
    openDateTime: '2026-01-01T12:00:00Z',
    isBuy: true,
    units: 2,
    amount: 100,
    leverage: 1,
    openRate: 50,
    totalFees: 1,
    unrealizedPnL: { pnL: 20 },
    ...extra,
  });
  return {
    clientPortfolio: {
      positions: [position(1, 101)],
      mirrors: [
        {
          mirrorID: 27,
          parentUsername: 'Sample investor',
          startedCopyDate: '2025-12-01T12:00:00Z',
          availableAmount: 20,
          depositSummary: 300,
          withdrawalSummary: 10,
          closedPositionsNetProfit: 5,
          positions: [position(2, 202, { mirrorID: 27 })],
        },
      ],
      unrealizedPnL: 40,
      credit: 120,
    },
  };
}
export function tradeFixture() {
  return [
    {
      positionId: 300,
      instrumentId: 101,
      openTimestamp: '2026-01-01T12:00:00Z',
      closeTimestamp: '2026-06-01T12:00:00Z',
      isBuy: true,
      units: 2,
      investment: 100,
      netProfit: 25,
      fees: 1,
      leverage: 1,
      openRate: 50,
      closeRate: 62.5,
    },
  ];
}
export function ratesFixture() {
  return ['USD', 'GBP', 'CHF', 'JPY'].map((quote, i) => ({
    base: 'EUR',
    quote,
    date: new Date().toISOString().slice(0, 10),
    rate: [1.2, 0.8, 0.9, 160][i],
  }));
}
/** Synthetic asset search and charts in the public price service's shape; made-up names and prices. */
function marketFixture(path) {
  if (path.pathname.includes('/quoteSummary/')) {
    return new Response(JSON.stringify(marketFactsFixture(decodeURIComponent(path.pathname.split('/').pop()))));
  }
  if (path.pathname.endsWith('/spark')) {
    // Today's line for any symbol asked: made-up prices, a little up or down by the symbol's length. The example
    // listings are quoted in euros, as their charts are, at prices of their own, so a page shows which answer it drew.
    // The example coin trades around the clock: its line ends before the suite's noon, so its live prices are newer.
    const opens = symbol => Date.UTC(2026, 9, 20, symbol === 'EXCN-EUR' ? 8 : 13, 30) / 1000;
    const result = (path.searchParams.get('symbols') ?? '')
      .split(',')
      .filter(Boolean)
      .map(symbol => {
        const start = opens(symbol);
        const timestamp = Array.from({ length: 8 }, (_, i) => start + i * 900);
        const up = symbol.length % 2 === 0;
        const close = timestamp.map((_, i) => 100 + (up ? i : -i));
        return {
          symbol,
          response: [
            {
              meta: {
                symbol,
                currency: /^(EXON\.[A-Z]+|SMPL|EXCN-EUR)$/.test(symbol) ? 'EUR' : 'USD',
                regularMarketPrice: close.at(-1),
                chartPreviousClose: 100,
                regularMarketTime: timestamp.at(-1),
                gmtoffset: 0,
                // The day's session, open until 20:00 UTC on the suite's date.
                currentTradingPeriod: { regular: { start, end: Date.UTC(2026, 9, 20, 20) / 1000 } },
              },
              timestamp,
              indicators: { quote: [{ close }] },
            },
          ],
        };
      });
    return new Response(JSON.stringify({ spark: { result } }));
  }
  // Reported financials, related listings and headlines for the sample share only; made-up figures and titles.
  if (path.pathname.includes('/fundamentals-timeseries/')) {
    if (!path.pathname.endsWith('/SMPL')) return new Response(JSON.stringify({ timeseries: { result: [] } }));
    const series = (type, values) => ({
      meta: { type: [type] },
      [type]: values.map((value, i) => ({
        asOfDate: `${2023 + i}-12-31`,
        currencyCode: 'USD',
        reportedValue: { raw: value },
      })),
    });
    return new Response(
      JSON.stringify({
        timeseries: {
          result: [
            series('annualTotalRevenue', [800e6, 900e6, 1000e6]),
            series('annualNetIncome', [-50e6, 90e6, 120e6]),
            series('annualFreeCashFlow', [40e6, 100e6, 150e6]),
          ],
        },
      }),
    );
  }
  if (path.pathname.includes('/recommendationsbysymbol/')) {
    const symbol = decodeURIComponent(path.pathname.split('/').pop());
    return new Response(
      JSON.stringify({
        finance: {
          result: [
            { symbol, recommendedSymbols: symbol === 'SMPL' ? [{ symbol: 'EXON.DE' }, { symbol: 'SMPL' }] : [] },
          ],
        },
      }),
    );
  }
  if (path.pathname.endsWith('/search') && path.searchParams.get('quotesCount') === '0') {
    const news =
      path.searchParams.get('q') === 'SMPL'
        ? [
            {
              title: 'Sample Shares opens a new example plant',
              publisher: 'Example Wire',
              link: 'https://example.com/news/plant',
              providerPublishTime: 1792490000,
              relatedTickers: ['SMPL'],
            },
            {
              title: 'Unrelated example story',
              publisher: 'Example Wire',
              link: 'https://example.com/news/other',
              providerPublishTime: 1792480000,
              relatedTickers: ['OTHER'],
            },
            {
              title: 'Not a safe link',
              publisher: 'Example Wire',
              link: 'http://example.com/news/plain',
              providerPublishTime: 1792470000,
            },
          ]
        : [];
    return new Response(JSON.stringify({ quotes: [], news }));
  }
  if (path.pathname.endsWith('/search')) {
    const q = (path.searchParams.get('q') ?? '').toLowerCase();
    const quotes = [
      { symbol: 'EXON.DE', longname: 'Example Overnight Rate ETF', quoteType: 'ETF', exchDisp: 'XETRA' },
      { symbol: 'EXON.MI', longname: 'Example Overnight Rate ETF', quoteType: 'ETF', exchDisp: 'Milan' },
      { symbol: 'SMPL', longname: 'Sample Shares Inc.', quoteType: 'EQUITY', exchDisp: 'NASDAQ' },
    ].filter(item => item.symbol.toLowerCase().includes(q) || item.longname.toLowerCase().includes(q));
    return new Response(JSON.stringify({ quotes }));
  }
  const symbol = decodeURIComponent(path.pathname.split('/').pop());
  // Only the example assets have prices, so other tests' holdings keep their values. Gold, which no test holds, has a
  // longer history for moving averages and comparisons.
  if (!/^(EXON\.[A-Z]+|SMPL|EXCN-EUR|GC=F|EXLN\.L)$/.test(symbol)) return new Response('{}', { status: 404 });
  const coin = symbol === 'EXCN-EUR';
  // A London listing quoted in pence, as London quotes are: 1,234p is £12.34.
  const pence = symbol === 'EXLN.L';
  const days = symbol === 'GC=F' ? 260 : 30;
  const start = Date.UTC(2026, 8, 20) / 1000;
  const timestamp = Array.from({ length: days }, (_, i) => start + i * 86400);
  const close = timestamp.map((_, i) => (pence ? 1205 + i : 100 + i));
  return new Response(
    JSON.stringify({
      chart: {
        result: [
          {
            meta: {
              symbol,
              currency: pence ? 'GBp' : 'EUR',
              longName: coin ? 'Example Coin EUR' : pence ? 'Example London Pence ETF' : 'Example Overnight Rate ETF',
              fullExchangeName: coin ? 'CCC' : pence ? 'LSE' : 'XETRA',
              instrumentType: coin ? 'CRYPTOCURRENCY' : 'ETF',
              regularMarketPrice: pence ? 1234 : 130,
              chartPreviousClose: pence ? 1230 : 99,
              fiftyTwoWeekHigh: pence ? 1300 : 140,
              fiftyTwoWeekLow: pence ? 1100 : 90,
              regularMarketTime: Date.UTC(2026, 9, 20) / 1000,
              gmtoffset: 0,
              dataGranularity: path.searchParams.get('interval'),
            },
            timestamp,
            indicators: {
              quote: [{ close, open: close.map(v => v - 1), high: close.map(v => v + 2), low: close.map(v => v - 2) }],
            },
            ...(coin
              ? {}
              : {
                  events: {
                    dividends: {
                      [timestamp[5]]: { amount: 0.4, date: timestamp[5] },
                      [timestamp[20]]: { amount: 0.45, date: timestamp[20] },
                    },
                  },
                }),
          },
        ],
      },
    }),
  );
}

export async function syntheticFetch(url) {
  const path = new URL(url);
  if (path.hostname.endsWith('.finance.yahoo.com')) return marketFixture(path);
  if (path.hostname === 'api.frankfurter.dev') return new Response(JSON.stringify(ratesFixture()));
  // US Treasury curve and security terms (made-up yields; one fixed-rate note).
  if (path.hostname === 'home.treasury.gov') {
    return new Response(
      'Date,"1 Mo","3 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","10 Yr","30 Yr"\n10/19/2026,4.0,4.1,4.2,4.3,4.4,4.5,4.6,4.8,5.1\n',
    );
  }
  if (path.hostname === 'www.treasurydirect.gov') {
    return new Response(
      JSON.stringify(
        path.searchParams.get('cusip') === '91282CJL6'
          ? [
              {
                securityType: 'Note',
                type: 'Note',
                interestRate: '4.875',
                maturityDate: '2028-11-30T00:00:00',
                issueDate: '2025-11-30T00:00:00',
                frequencyOfInterestPayments: 'Semi-Annual',
              },
            ]
          : [],
      ),
    );
  }
  if (path.pathname.endsWith('/real/pnl')) return new Response(JSON.stringify(pnlFixture()));
  if (path.pathname.endsWith('/trade/history')) return new Response(JSON.stringify(tradeFixture()));
  if (path.pathname.endsWith('/balances/history')) {
    return new Response(
      JSON.stringify({
        snapshots: [
          {
            date: '2026-06-01',
            accountSnapshots: [
              { accountType: 'Trading', currency: 'USD', total: 1200, cash: 100, investedAmount: 1000, pnl: 100 },
            ],
          },
          {
            date: '2026-10-01',
            accountSnapshots: [
              { accountType: 'Trading', currency: 'USD', total: 1500, cash: 100, investedAmount: 1200, pnl: 200 },
            ],
          },
        ],
      }),
    );
  }
  if (path.pathname.endsWith('/market-data/instruments')) {
    return new Response(
      JSON.stringify({
        instrumentDisplayDatas: [
          { instrumentID: 101, instrumentDisplayName: 'Example Index Fund', symbolFull: 'EXMPL' },
          { instrumentID: 202, instrumentDisplayName: 'Sample Shares', symbolFull: 'SMPL' },
        ],
      }),
    );
  }
  const fixture = etoroFixture({ timestamp: new Date().toISOString() });
  delete fixture.mirrors[0].instrumentAggregates;
  return new Response(JSON.stringify(fixture));
}

export async function syntheticPriceFeedText(url) {
  // A fund page in the Financial Times template's shape (synthetic figures).
  if (url === 'https://markets.ft.com/data/funds/tearsheet/summary?s=GB00TEMPLATE1:GBP') {
    return '<div class="mod-tearsheet-overview__quote"><ul><li><span class="mod-ui-data-list__value">1,234.50</span></li></ul></div>';
  }
  if (url !== 'https://fund.example.com/nav.json') throw Error('No synthetic price link matches.');
  return JSON.stringify({ data: { nav: [{ value: '250.50' }], date: new Date().toISOString().slice(0, 10) } });
}

/** A stand-in for the exchange's live ticker feed: once subscribed, the example coin ticks up every 200 ms. */
export class SyntheticTickerFeed {
  constructor() {
    this.price = 150;
    setTimeout(() => this.onopen?.(), 10);
  }
  send(text) {
    const { type, product_ids: ids } = JSON.parse(text);
    if (type !== 'subscribe') return;
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      for (const id of ids) {
        this.onmessage?.({
          data: JSON.stringify(
            id === 'EXCN-EUR'
              ? {
                  type: 'ticker',
                  product_id: id,
                  price: String((this.price += 0.25)),
                  open_24h: '140',
                  time: new Date().toISOString(),
                }
              : { type: 'error', message: 'Failed to subscribe', reason: `${id} is not a valid product` },
          ),
        });
      }
    }, 200);
  }
  close() {
    clearInterval(this.timer);
    this.onclose?.();
  }
}
