// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets: listings, quotes, charts, signals, news and the market-data providers.
import { api, readFresh, sendOnLeave } from './client';

/** A market data provider as Settings shows it: never its key, only whether one is saved. */
export type MarketProvider = {
  id: string;
  name: string;
  region: string;
  covers: string[];
  needsKey: boolean;
  hasKey: boolean;
  on: boolean;
  switchedOff: boolean;
  /** Off until switched on by name (it sends something the others don't). */
  optIn?: boolean;
  url: string;
  note: string;
  status: { at: string; ok: boolean; error?: string } | null;
};
export const getMarketProviders = () => api<MarketProvider[]>('market-providers');
export const configureMarketProviders = (input: { order?: string[]; off?: string[]; on?: string[] }) =>
  api<MarketProvider[]>('market-providers/configure', input);
export const setMarketProviderKey = (input: { id: string; key: string | null }) =>
  api<MarketProvider[]>('market-providers/key', input);

/** What the source itself says, before any facts of yours. */
export type Provided = { name: string; isin: string | null; assetClass: string };
export type InstrumentFacts = {
  name?: string;
  /** Missing or blank uses the source's value; null marks it unknown. */
  isin?: string | null;
  assetClass?: string;
  sector?: string;
  country?: string;
  asOf: string;
  reference: string;
  annualCharge: string | null;
  constituents: { name: string; isin: string; sector: string; country: string; weight: string }[];
  payments: { exDate: string; payDate: string; currency: string; perShare: string }[];
  /** A fund's sector split from a market data provider, in percent. */
  sectorWeights?: { name: string; weight: number }[];
  /** A fund's countries as far as its largest holdings say (two-letter codes); a part of the fund, not the whole. */
  countryWeights?: { name: string; weight: number }[];
};
export type InstrumentStore = { version: number; revision: string; entries: Record<string, InstrumentFacts> };
export type InstrumentEdit = { revision: string; previous: Record<string, InstrumentFacts | null> };

/** An asset found by search: a listing on one exchange. */
export type MarketAsset = {
  symbol: string;
  name: string;
  kind: string;
  exchange: string | null;
  currency?: string | null;
  isin?: string | null;
};
export type MarketRange = '1d' | '5d' | '1m' | '6m' | 'ytd' | '1y' | '5y' | 'max';
export type MarketChart = {
  symbol: string;
  name: string | null;
  exchange: string | null;
  kind: string | null;
  currency: string;
  price: number;
  start: number | null;
  /** What the change over the chart is measured from; null when the service gave none. */
  baseline: { kind: 'before' | 'first'; date: string; time?: string | null; price: number; whole: boolean } | null;
  /** How often a bar is drawn, as the service names it (1d, 1wk, 1mo); null when it isn't known. */
  interval: string | null;
  yearHigh: number | null;
  yearLow: number | null;
  at: string | null;
  /** The price's day where it trades (YYYY-MM-DD). */
  date?: string | null;
  /** `time` (the exchange's local HH:MM) is set for ranges within the day or week. */
  points: { date: string; time?: string; close: number; open?: number; high?: number; low?: number }[];
  /** Dividends paid in the range, per unit in `currency`, dated by the ex date; empty when none are reported. */
  dividends: { date: string; amount: number }[];
  fetchedAt: string;
  stale: boolean;
  known: MarketAsset | null;
};
export const searchMarkets = (q: string) => api<{ results: MarketAsset[]; online: boolean }>('markets/search', { q });
export const getMarketChart = (
  symbol: string,
  range: MarketRange,
  hints: { exchange?: string | null; currency?: string | null; name?: string | null; retry?: boolean } = {},
) => api<MarketChart>('markets/chart', { symbol, range, ...hints });
export type MarketFacts = {
  symbol: string;
  source: string;
  kind: string | null;
  currency: string | null;
  epsCurrency: string | null;
  asOf: string | null;
  metrics: Record<string, number | string | null>;
  sector: string | null;
  industry: string | null;
  country: string | null;
  employees: number | null;
  summary: string | null;
  website: string | null;
  category: string | null;
  inceptionDate: string | null;
  holdings: { name: string; symbol: string | null; weight: number }[];
  sectors: { name: string; weight: number }[];
  /** Dates still to come: the next results (a day, or a range while it isn't fixed) and the next dividend's dates. */
  events: {
    earningsFrom: string | null;
    earningsTo: string | null;
    exDividendDate: string | null;
    dividendDate: string | null;
  };
  /** Reported quarters, oldest first: earnings per share against the estimate, in the financial currency like `eps`. */
  earnings: { quarter: string; estimate: number | null; actual: number | null; surprise: number | null }[];
  /** The provider's analyst survey: a fact about the market, never advice. Targets are in the quote currency. */
  analysts: {
    count: number;
    view: string | null;
    /** How many say what this month, when the provider gives the breakdown. */
    views?: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number } | null;
    targetLow: string | null;
    targetMean: string | null;
    targetHigh: string | null;
  } | null;
};
export type MarketFactsResult = { data: MarketFacts | null; fetchedAt?: string; stale: boolean; online: boolean };
export const getMarketFacts = (symbol: string) => api<MarketFactsResult>('markets/facts', { symbol });
/** Today's quote for one listing: the price, the previous close and the day's closes, for overviews and lists. */
export type MarketQuote = {
  symbol: string;
  name: string | null;
  kind: string | null;
  currency: string;
  price: number;
  /** The close the service reports for the session before; null when it reports none, and then there is no move. */
  previous: number | null;
  at: string | null;
  /** The price's day where it trades (YYYY-MM-DD). */
  date?: string | null;
  /** The trading session the service counts as current: its exchange-local day and when it ends. */
  session?: { day: string; starts?: string; ends: string } | null;
  closes: number[];
  fetchedAt: string;
  stale: boolean;
};
export type FinancialRow = { date: string; revenue?: number; netIncome?: number; freeCashFlow?: number };
/** More about one listing: reported financials, recent headlines and similar listings; each null when unknown. */
export type MarketDetails = {
  symbol: string;
  online: boolean;
  financials: { currency: string; annual: FinancialRow[]; quarterly: FinancialRow[] } | null;
  /**
   * `tone`: sentiment for the listing in that story, -1 to 1: a news provider's own, or (`toneBy: 'assistant'`) read
   * by the assistant's model. `via`: the news provider the headline came from.
   */
  news:
    | {
        title: string;
        publisher: string | null;
        link: string;
        at: string;
        tone?: number | null;
        toneBy?: 'assistant';
        via?: string | null;
      }[]
    | null;
  /** The tone of the last week's scored headlines, when there are enough to say anything. */
  tone?: { score: number; count: number; lean: 'positive' | 'mixed' | 'negative' } | null;
  similar: string[] | null;
  /** News providers with a key weren't asked: this person used their share for today. */
  newsLimited?: boolean;
};
export const getMarketDetails = (symbol: string) => api<MarketDetails>('markets/details', { symbol });
export const getMarketQuotes = (symbols: string[]) =>
  api<{ quotes: Record<string, MarketQuote | null>; online: boolean }>('markets/spark', { symbols });
/** A date coming up for a listing: its results (a range while the day isn't fixed), ex-dividend or dividend day. */
export type MarketEvent = {
  listing: string;
  kind: 'results' | 'exDividend' | 'dividend';
  date: string;
  to: string | null;
};
export const getMarketCalendar = (symbols: string[]) =>
  api<{ events: MarketEvent[]; online: boolean }>('markets/calendar', { symbols });
/** Today's quotes for held listings, by the broker's symbol; the server finds the listing each is priced on. */
export const getHeldQuotes = (
  items: { symbol: string; name?: string; exchange: string | null; currency: string | null; crypto: boolean }[],
) =>
  api<{
    quotes: Record<string, MarketQuote | null>;
    /** The same by `listingKey`, for a ticker held on two exchanges. */
    byListing?: Record<string, MarketQuote | null>;
    online: boolean;
  }>('markets/held', { items });
/** What followed the earlier cases of a signal on this listing: `enough` false when there are too few to sum up. */
export type SignalRecord =
  | { cases: number; after: 'month' | 'quarter'; enough: true; higher: number; average: number }
  | { cases: number; after: 'month' | 'quarter'; enough: false };
type Unavailable = { available: false; needs: number | null };
type Trend = {
  available: true;
  side: 'above' | 'below' | 'level';
  distance: number;
  since: string | null;
  settled?: boolean;
  record: SignalRecord;
};
/** An indicator's vote by the fixed rules of shared/markets/signals.mjs. */
export type SignalVote = 'buy' | 'sell' | 'neutral';
/** Signals for one listing from its daily closes (shared/markets/signals.mjs); `signals` null when there are no recent ones. */
export type ListingSignalsResult = {
  symbol: string | null;
  currency: string | null;
  asOf: string | null;
  days: number;
  stale: boolean;
  signals: {
    trend200: Trend | Unavailable;
    trend50: Trend | Unavailable;
    drawdown:
      | {
          available: true;
          below: number;
          high: string;
          depth: number | null;
          /** The year's lowest and highest closes and the last one, for drawing. */
          range?: { low: number; high: number; close: number };
          record?: SignalRecord;
        }
      | Unavailable;
    /** The 50-day average against the 200-day one. */
    cross?: Trend | Unavailable;
    /** Counted in the reading, with no tile: the price against its 20-day average. */
    trend20?: Trend | Unavailable;
    swings: { available: true; now: number; usual: number; level: 'calm' | 'usual' | 'unsettled' } | Unavailable;
    /** This month's trading against its usual month; a busy month's price direction. Not counted in the reading. */
    volume?:
      | { available: true; ratio: number; level: 'quiet' | 'usual' | 'busy'; price?: 'up' | 'down' | 'flat' }
      | Unavailable;
    /** How one-sided the last fourteen closes were (0 to 100); `since` and `record` only for a strong or weak run. */
    strength?:
      | {
          available: true;
          value: number;
          run: 'strong' | 'weak' | 'middle';
          since?: string | null;
          record?: SignalRecord;
        }
      | Unavailable;
    /** The last month's move, and the share of the listing's month-long moves of the last year that were smaller. */
    pace?: { available: true; move: number; lean?: 'up' | 'down' | 'flat'; rank: number } | Unavailable;
  } | null;
  /** What the indicators' votes add up to; not available with fewer than three of them. */
  reading?:
    | {
        available: true;
        label: 'strongSell' | 'sell' | 'neutral' | 'buy' | 'strongBuy';
        score: number;
        buy: number;
        sell: number;
        neutral: number;
        votes: { id: string; vote: SignalVote }[];
      }
    | { available: false; votes: { id: string; vote: SignalVote }[] };
  /** The last year's closes with their 50- and 200-day averages (null where an average isn't known yet). */
  chart?: { dates: string[]; close: number[]; average50: (number | null)[]; average200: (number | null)[] };
};
export const getListingSignals = (input: {
  symbol: string;
  exchange: string | null;
  currency: string | null;
  name?: string | null;
}) => api<ListingSignalsResult>('markets/signals', input);
/** The kept signals of the listings held and watched; `changed` names what changed in the week up to `asOf`. */
export type SignalsFollowed = {
  rows: {
    symbol: string;
    name: string;
    asOf: string;
    /** Its closes are over a week old: shown with their date, and never as this week's. */
    stale: boolean;
    long: { side: 'above' | 'below' | 'level'; since: string | null; settled: boolean; distance: number } | null;
    short: { side: 'above' | 'below' | 'level'; since: string | null; settled: boolean; distance: number } | null;
    below: number | null;
    depth: number | null;
    /** What the indicators add up to, when there are enough of them. */
    reading?: {
      label: 'strongSell' | 'sell' | 'neutral' | 'buy' | 'strongBuy';
      score: number;
      buy: number;
      sell: number;
      neutral: number;
    } | null;
    /** The last month's move in percent, the year's range with the last close, and the year's closes thinned. */
    month?: number | null;
    range?: { low: number; high: number; close: number } | null;
    line?: number[] | null;
    changed: ('long' | 'short' | 'fall')[];
  }[];
  followed: number;
  unread: number;
};
/** `read`: first work out a few listings not read lately (slower); without it, only what's already kept. */
export const getSignalsFollowed = (read: boolean) =>
  read
    ? readFresh<SignalsFollowed>('markets/signals/followed', { read })
    : api<SignalsFollowed>('markets/signals/followed', { read });
/** News across the listings held and watched: headlines newest first, each with its listing; tones per listing. */
export type NewsFeed = {
  items: (NonNullable<MarketDetails['news']>[number] & { listing: string; name: string })[];
  tones: ({ symbol: string; name: string } & NonNullable<MarketDetails['tone']>)[];
  followed: number;
  unread: number;
};
/** `read`: first read a few listings not read lately (slower, uncached); without it, only what's already kept. */
export const getNewsFeed = (read: boolean) =>
  read ? readFresh<NewsFeed>('markets/news', { read }) : api<NewsFeed>('markets/news', { read });
/** Listings watched on Markets, saved with the workspace. */
export type WatchItem = {
  symbol: string;
  name: string;
  kind: string | null;
  exchange: string | null;
  currency: string | null;
  addedOn: string;
};
export const getWatchlist = () => api<{ items: WatchItem[] }>('markets/watchlist');
export const watchSymbol = (asset: {
  symbol: string;
  name?: string | null;
  kind?: string | null;
  exchange?: string | null;
  currency?: string | null;
}) => api<{ items: WatchItem[] }>('markets/watchlist', { add: asset });
export const unwatchSymbol = (symbol: string) => api<{ items: WatchItem[] }>('markets/watchlist', { remove: symbol });

/** What a person drew on a listing's price chart, by the chart library's tool names. */
export type ChartDrawing = { name: string; points: { timestamp?: number; value?: number }[] };
/** `at` marks the saved copy; a save names the copy it started from (`base`, and its drawings by id in `from`). */
export type SavedDrawings = { drawings: ChartDrawing[]; at: string | null };
export type DrawingsBase = { base: string | null; from: string[] };
export const getChartDrawings = (symbol: string) => api<SavedDrawings>('markets/drawings', { symbol });
export const saveChartDrawings = (symbol: string, drawings: ChartDrawing[], started: DrawingsBase) =>
  api<SavedDrawings>('markets/drawings/save', { symbol, drawings, ...started });
export const saveChartDrawingsOnLeave = (symbol: string, drawings: ChartDrawing[], started: DrawingsBase) =>
  sendOnLeave('markets/drawings/save', { symbol, drawings, ...started });
