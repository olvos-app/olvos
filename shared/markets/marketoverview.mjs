// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets overview listings by group (own names, as futures' carry the contract month). `points` shows a number
// rather than money; `percent` marks a yield.

/** @typedef {{ id: string, symbol: string, points?: boolean, decimals?: number, percent?: boolean }} OverviewItem */

/** @type {{ id: string, items: OverviewItem[] }[]} */
export const MARKET_GROUPS = [
  {
    id: 'indices',
    items: [
      { id: 'sp500', symbol: '^GSPC', points: true },
      { id: 'nasdaq', symbol: '^IXIC', points: true },
      { id: 'dow', symbol: '^DJI', points: true },
      { id: 'stoxx50', symbol: '^STOXX50E', points: true },
      { id: 'dax', symbol: '^GDAXI', points: true },
      { id: 'ftse', symbol: '^FTSE', points: true },
      { id: 'nikkei', symbol: '^N225', points: true },
      { id: 'hangSeng', symbol: '^HSI', points: true },
    ],
  },
  {
    id: 'crypto',
    items: [
      { id: 'bitcoin', symbol: 'BTC-USD' },
      { id: 'ether', symbol: 'ETH-USD' },
      { id: 'solana', symbol: 'SOL-USD' },
      { id: 'xrp', symbol: 'XRP-USD' },
    ],
  },
  {
    id: 'commodities',
    items: [
      { id: 'gold', symbol: 'GC=F' },
      { id: 'silver', symbol: 'SI=F' },
      { id: 'platinum', symbol: 'PL=F' },
      { id: 'copper', symbol: 'HG=F' },
      { id: 'wti', symbol: 'CL=F' },
      { id: 'brent', symbol: 'BZ=F' },
      { id: 'gas', symbol: 'NG=F' },
    ],
  },
  {
    id: 'currencies',
    items: [
      { id: 'eurUsd', symbol: 'EURUSD=X', points: true, decimals: 4 },
      { id: 'gbpUsd', symbol: 'GBPUSD=X', points: true, decimals: 4 },
      { id: 'eurGbp', symbol: 'EURGBP=X', points: true, decimals: 4 },
      { id: 'usdJpy', symbol: 'JPY=X', points: true, decimals: 2 },
      { id: 'usdChf', symbol: 'CHF=X', points: true, decimals: 4 },
      { id: 'us10y', symbol: '^TNX', points: true, decimals: 2, percent: true },
    ],
  },
];
