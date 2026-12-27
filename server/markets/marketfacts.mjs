// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Public provider facts for one exact listing; separate from the user's dated instrument overrides.
import { MINOR_QUOTES } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';

export const FACT_MODULES = [
  'price',
  'summaryDetail',
  'defaultKeyStatistics',
  'financialData',
  'assetProfile',
  'fundProfile',
  'topHoldings',
  'calendarEvents',
  'earningsHistory',
  'recommendationTrend',
];
// The provider's words for its analysts' consensus, in a fixed set; anything else stays unknown.
const VIEWS = { strong_buy: 'strongBuy', buy: 'buy', hold: 'hold', underperform: 'underperform', sell: 'sell' };
const number = (value, min = 0, max = 1e18) => {
  const raw = value && typeof value === 'object' ? value.raw : value;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max ? raw : null;
};
const text = (value, max = 200) =>
  typeof value === 'string'
    ? value
        .replace(/\p{Cc}/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max) || null
    : null;
const fraction = value => number(value, 0, 1);
const signedFraction = value => number(value, -1, 100);
const amount = value => {
  const valid = number(value);
  return valid === null ? null : valid.toFixed(8).replace(/\.?0+$/, '') || '0';
};
const date = value => {
  const seconds = number(value, 0, 253402214400);
  return seconds === null ? null : new Date(seconds * 1000).toISOString().slice(0, 10);
};
const website = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
};

/** The analysts' views counted by kind for the current month, or null: whole numbers that add up to at least one. */
function viewCounts(recommendations) {
  const now = Array.isArray(recommendations?.trend) ? recommendations.trend.find(row => row?.period === '0m') : null;
  if (!now) return null;
  const count = value => (Number.isInteger(value) && value >= 0 && value <= 10000 ? value : null);
  const counts = {
    strongBuy: count(now.strongBuy),
    buy: count(now.buy),
    hold: count(now.hold),
    sell: count(now.sell),
    strongSell: count(now.strongSell),
  };
  const all = Object.values(counts);
  return all.every(n => n !== null) && all.reduce((sum, n) => sum + n, 0) > 0 ? counts : null;
}

export function normalizeFacts(body, symbol) {
  const result = body?.quoteSummary?.result;
  const data = Array.isArray(result) ? result[0] : null;
  if (!data || typeof data !== 'object' || body.quoteSummary.error) return null;
  const {
    price = {},
    summaryDetail: detail = {},
    defaultKeyStatistics: stats = {},
    financialData: financial = {},
    assetProfile: profile = {},
    fundProfile: fund = {},
    topHoldings: top = {},
    calendarEvents: calendar = {},
    earningsHistory: history = {},
    recommendationTrend: recommendations = {},
  } = data;
  if (price?.symbol && price.symbol !== symbol) return null;
  const minorQuote = MINOR_QUOTES[price?.currency];
  const currency = minorQuote?.[0] ?? (Object.hasOwn(currencies, price?.currency) ? price.currency : null);
  const epsCurrency = Object.hasOwn(currencies, financial?.financialCurrency) ? financial.financialCurrency : null;
  const fundYield = fraction(detail?.yield ?? stats?.yield);
  const quoteAmount = value => {
    const valid = number(value);
    return valid === null ? null : amount(valid / (minorQuote?.[1] ?? 1));
  };
  const holdings = (Array.isArray(top?.holdings) ? top.holdings : []).slice(0, 50).flatMap(holding => {
    const name = text(holding?.holdingName);
    const weight = fraction(holding?.holdingPercent);
    return name && weight !== null ? [{ name, symbol: text(holding.symbol, 24), weight }] : [];
  });
  const sectors = (Array.isArray(top?.sectorWeightings) ? top.sectorWeightings : [])
    .slice(0, 30)
    .flatMap(sector =>
      sector && typeof sector === 'object'
        ? Object.entries(sector).flatMap(([name, value]) => {
            const weight = fraction(value);
            const label = text(name);
            return weight === null || !label ? [] : [{ name: label, weight }];
          })
        : [],
    )
    .slice(0, 30);
  // Dates still to come: the next results (one day, or a range while the day isn't fixed) and the next dividend's
  // ex and payment dates. Past dates are the provider's to drop; here anything dated is kept as reported.
  const earningsDates = (Array.isArray(calendar?.earnings?.earningsDate) ? calendar.earnings.earningsDate : [])
    .map(value => date(value))
    .filter(Boolean)
    .sort();
  const events = {
    earningsFrom: earningsDates[0] ?? null,
    earningsTo: earningsDates.length > 1 ? earningsDates.at(-1) : null,
    exDividendDate: date(calendar?.exDividendDate),
    dividendDate: date(calendar?.dividendDate),
  };
  // Reported quarters, oldest first: earnings per share against the estimate, in the financial currency like `eps`.
  const earnings = (Array.isArray(history?.history) ? history.history : [])
    .flatMap(row => {
      const quarter = date(row?.quarter);
      const actual = number(row?.epsActual, -1e9, 1e9);
      const estimate = number(row?.epsEstimate, -1e9, 1e9);
      const surprise = number(row?.surprisePercent, -100, 100);
      return quarter && (actual !== null || estimate !== null) ? [{ quarter, estimate, actual, surprise }] : [];
    })
    .sort((a, b) => a.quarter.localeCompare(b.quarter))
    .slice(-8);
  // The provider's analyst survey: how many, their consensus and their price targets in the quote currency.
  const analystCount = number(financial?.numberOfAnalystOpinions, 1, 10000);
  const analysts = Number.isInteger(analystCount)
    ? {
        count: analystCount,
        view: VIEWS[financial?.recommendationKey] ?? null,
        // How many of them say what, this month, when the provider gives the breakdown.
        views: viewCounts(recommendations),
        targetLow: currency ? quoteAmount(financial?.targetLowPrice) : null,
        targetMean: currency ? quoteAmount(financial?.targetMeanPrice) : null,
        targetHigh: currency ? quoteAmount(financial?.targetHighPrice) : null,
      }
    : null;
  return {
    symbol,
    source: 'Yahoo Finance',
    currency,
    epsCurrency,
    kind:
      { EQUITY: 'Stock', ETF: 'ETF', MUTUALFUND: 'Fund', CRYPTOCURRENCY: 'Crypto', BOND: 'Bond' }[price?.quoteType] ??
      null,
    asOf: date(price?.regularMarketTime),
    metrics: {
      marketCap: currency ? amount(price?.marketCap ?? detail?.marketCap) : null,
      trailingPE: number(detail?.trailingPE, -1e6, 1e6),
      forwardPE: number(stats?.forwardPE ?? detail?.forwardPE, -1e6, 1e6),
      priceToSales: number(detail?.priceToSalesTrailing12Months, 0, 1e6),
      priceToBook: number(stats?.priceToBook, -1e6, 1e6),
      eps:
        epsCurrency && number(stats?.trailingEps, -1e9, 1e9) !== null
          ? number(stats.trailingEps, -1e9, 1e9).toFixed(8)
          : null,
      dividendYield: fraction(detail?.dividendYield),
      payoutRatio: number(detail?.payoutRatio, 0, 100),
      beta: number(stats?.beta ?? detail?.beta, -100, 100),
      profitMargin: number(financial?.profitMargins, -100, 100),
      revenueGrowth: signedFraction(financial?.revenueGrowth),
      yearLow: currency ? quoteAmount(detail?.fiftyTwoWeekLow) : null,
      yearHigh: currency ? quoteAmount(detail?.fiftyTwoWeekHigh) : null,
      averageVolume: number(detail?.averageVolume),
      expenseRatio: fraction(fund?.feesExpensesInvestment?.annualReportExpenseRatio ?? stats?.annualReportExpenseRatio),
      totalAssets: currency ? amount(detail?.totalAssets ?? stats?.totalAssets) : null,
      yield: fundYield,
      circulatingSupply: number(detail?.circulatingSupply),
      maxSupply: number(detail?.maxSupply),
      volume24h: currency ? amount(detail?.volume24Hr ?? stats?.volume24Hr) : null,
      duration: number(top?.bondHoldings?.duration, 0, 100),
      averageMaturity: number(top?.bondHoldings?.maturity, 0, 200),
    },
    sector: text(profile?.sector),
    industry: text(profile?.industry),
    country: text(profile?.country),
    employees: Number.isInteger(number(profile?.fullTimeEmployees, 1, 1e8))
      ? number(profile.fullTimeEmployees, 1, 1e8)
      : null,
    summary: text(profile?.longBusinessSummary, 12000),
    website: website(profile?.website),
    category: text(fund?.categoryName ?? stats?.category),
    inceptionDate: date(stats?.fundInceptionDate),
    holdings,
    sectors,
    events,
    earnings,
    analysts,
  };
}

export function createMarketFacts(store, { request, enabled, now }) {
  const pending = new Map();
  const retries = new Map();
  async function refresh(symbol, key, cached) {
    if (pending.has(symbol)) return pending.get(symbol);
    const generation = store.generation();
    const job = (async () => {
      try {
        const data = normalizeFacts(await request(symbol), symbol);
        if (!enabled() || generation !== store.generation()) return cached ?? null;
        if (!data && cached?.data) throw Error('Public facts unavailable.');
        const saved = { data, fetchedAt: now().toISOString() };
        store.cache.put(key, saved);
        retries.delete(symbol);
        return saved;
      } catch {
        retries.set(symbol, now().getTime() + 300000);
        return cached ?? null;
      } finally {
        pending.delete(symbol);
      }
    })();
    pending.set(symbol, job);
    return job;
  }
  return async ({ symbol }) => {
    const listing = String(symbol ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9^][A-Z0-9.\-=^]{0,23}$/.test(listing)) {
      throw fail('Choose an asset.');
    }
    const key = `market-facts:v2:${listing}`;
    const cached = store.cache.get(key);
    const fresh = cached && now().getTime() - Date.parse(cached.fetchedAt) < DAY;
    if (!enabled() || fresh || now().getTime() < (retries.get(listing) ?? 0)) {
      return { ...cached, data: cached?.data ?? null, stale: !fresh, online: enabled() };
    }
    if (cached) {
      void refresh(listing, key, cached);
      return { ...cached, stale: true, online: true };
    }
    const saved = await refresh(listing, key, null);
    return { ...saved, data: saved?.data ?? null, stale: !saved, online: enabled() };
  };
}
