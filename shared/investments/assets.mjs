// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One asset-class vocabulary for every source, mapped from each broker's own words (IBKR "STK", Alpaca "us_equity").

import { decodeEntities } from '../core/text.mjs';

export const ASSET_CLASSES = {
  Stock: 'Stocks',
  ETF: 'ETFs',
  Fund: 'Funds',
  Bond: 'Bonds',
  Option: 'Options',
  Future: 'Futures',
  CFD: 'CFDs',
  Forex: 'Forex',
  Crypto: 'Crypto',
  Commodity: 'Commodities',
  Index: 'Indices',
  Metal: 'Metals',
  Copy: 'Copy & smart portfolios',
  Cash: 'Cash',
  Other: 'Other',
};

const ALIASES = [
  [/^(stk|stocks?|equity|equities|us_equity|common( stock)?|shares?|adr|reit)$/, 'Stock'],
  [/^(etfs?|etp|etn)$/, 'ETF'],
  [/^(fund|funds|mutual ?fund|mf|ucits)$/, 'Fund'],
  [/^(bonds?|bill|bills|notes?|fixed ?income|treasur(y|ies))$/, 'Bond'],
  [/^(opt|options?|equity option|index option|fop|future option|iopt|war|warrants?|us_option)$/, 'Option'],
  [/^(fut|futures?)$/, 'Future'],
  [/^(cfds?)$/, 'CFD'],
  [/^(cash|forex|fx|currenc(y|ies))$/, 'Forex'],
  [/^(crypto|cryptocurrenc(y|ies)|coins?|tokens?)$/, 'Crypto'],
  [/^(cmdty|commodit(y|ies))$/, 'Commodity'],
  [/^(ind|index|indices)$/, 'Index'],
  [/^(metals?|precious metals?|gold|silver)$/, 'Metal'],
];
// A fund issuer together with an index or fund word: "VANG S&P500 USDA", but not the company "Invesco Ltd".
const FUND_NAME =
  /\b(UCITS|ETF|ETC|ETP)\b|\b(VANG|VANGUARD|ISHARES|SPDR|XTRACKERS|AMUNDI|LYXOR|WISDOMTREE|INVESCO)\b.*(S&P|NASDAQ|FTSE|MSCI|STOXX|DAX|\bCORE\b|\bWORLD\b|\bDIST\b|\bACC\b|TREASURY)/i;
const METALS = /^(xau|xag|xpt|xpd|gold|silver|platinum|palladium)/i;

/**
 * The class the source's own word names, refined for named funds and metals, or null. For decisions that must not take
 * an unknown for a share; assetClassOf is for display.
 */
export function knownAssetClass(raw, position = {}) {
  const text = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!text) return null;
  let found = ALIASES.find(([re]) => re.test(text))?.[1] ?? null;
  if (found === 'Commodity' && METALS.test(String(position.symbol || position.name || ''))) found = 'Metal';
  // Brokers often report ETFs as plain stock, so the name decides when it's clearly a fund.
  if (found === 'Stock' && FUND_NAME.test(decodeEntities(position.name))) return 'ETF';
  return found;
}

/** Asset class for display: the source's word, then symbol, name and leverage; copying is a strategy, not a class. */
export function assetClassOf(raw, position = {}) {
  const found = knownAssetClass(raw, position);
  if (found) return found;
  const name = String(position.name || '');
  if (/\b(ETF|UCITS ETF|ETC)\b/i.test(name)) return 'ETF';
  if (/\bfund\b/i.test(name)) return 'Fund';
  if (Number(position.leverage) > 1) return 'CFD';
  return position.symbol && !position.copyName ? 'Stock' : 'Other';
}

// Provider sector keys, as fund weightings report them, and the sector each means.
const PROVIDER_SECTORS = {
  realestate: 'Real estate',
  real_estate: 'Real estate',
  consumer_cyclical: 'Consumer discretionary',
  consumer_defensive: 'Consumer staples',
  basic_materials: 'Materials',
  financial_services: 'Financials',
  communication_services: 'Communication services',
  healthcare: 'Health care',
  technology: 'Technology',
  utilities: 'Utilities',
  industrials: 'Industrials',
  energy: 'Energy',
};

/**
 * A sector as a person reads it: a provider's key becomes the sector it means; one not known is shown as written,
 * spaced and capitalised, never put under another sector.
 */
export function sectorLabel(name) {
  const key = String(name ?? '').trim();
  const known = PROVIDER_SECTORS[key.toLowerCase()];
  if (known) return known;
  const spaced = key.replaceAll('_', ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The sectors the facts editor offers for a holding or a fund's weights; stored as written, so they are data. */
export const SECTORS = [
  'Communication services',
  'Consumer discretionary',
  'Consumer staples',
  'Energy',
  'Financials',
  'Health care',
  'Industrials',
  'Materials',
  'Real estate',
  'Technology',
  'Utilities',
];

const SPOT = { XAU: 'gold', XAG: 'silver', XPT: 'platinum', XPD: 'palladium' };
/**
 * The metal a spot symbol stands for (XAU, XAUUSD, XAG/EUR), or null. Only the currency codes for metals: GOLD is also a
 * mining company's ticker, so a word never decides.
 */
export function spotMetal(symbol) {
  const found = /^(XAU|XAG|XPT|XPD)([-./]?(USD|EUR|GBP|CHF|JPY))?(=X)?$/.exec(String(symbol ?? '').toUpperCase());
  return found ? SPOT[found[1]] : null;
}
