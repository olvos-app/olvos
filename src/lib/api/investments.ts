// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments: holdings, facts, allocation, returns, dividends, fees, risk, lots and the trade journal.
import type { Workspace } from '../../types';
import { api } from './client';
import type { InstrumentFacts, Provided } from './markets';

export type Change = {
  currency: string;
  start: string | null;
  startDate: string | null;
  startEstimated: boolean;
  end: string | null;
  endDate: string | null;
  change: string | null;
  netDeposits: string | null;
  deposits: string | null;
  withdrawals: string | null;
  /** Unknown when a close in the period has no result from its source (`realizedUnknown` counts them). */
  realized: string | null;
  realizedUnknown?: number;
  /** Unknown when a payment has no exchange rate to the account's currency. */
  income: string | null;
  /** Income in the reporting currency asked for, each payment converted and rounded once; null when a rate is missing. */
  incomeIn?: { currency: string; amount: string | null; sinceStart?: string | null };
  /** Realised results in the reporting currency, each close converted and rounded once; null when a rate is missing. */
  realizedIn?: { currency: string; amount: string | null; sinceStart?: string | null };
  fees: string | null;
  taxes: string | null;
  adjustments: string | null;
  unrealized: string | null;
  /** What is left when market movement can't be told apart from money moved that isn't known. */
  unsplit?: string | null;
  coverage: { from: string | null; to: string | null };
  cashMovementsComplete: boolean;
  /** Amounts in another currency that no exchange rate could convert: movements, and results of closed trades. */
  unconverted?: number;
  /** Deposits, withdrawals and transfers, holdings moved in kind included, whose amount isn't known. */
  unknownFlows?: number;
  /** The day movements are known up to, when only the end of the period is missing. */
  knownUpTo?: string | null;
};
export type PortfolioGroup = {
  name: string;
  copied: boolean;
  avatar?: string;
  positions: number;
  /** Unknown when a position's worth isn't known (a gain the source didn't give). */
  value: string | null;
  invested: string;
  pnl: string | null;
  cash: string;
};
export type HoldingGroup = {
  key: string;
  symbol: string | null;
  name: string;
  assetClass: string;
  isin: string | null;
  exchange: string | null;
  positions: number;
  portfolios: string[];
  strategies?: string[];
  metadataKeys?: string[];
  fundKeys?: string[];
  scopes?: { key: string; label: string; overridden: boolean; provided?: Provided | null }[];
  provided?: Provided | null;
  factsScoped?: boolean;
  quantity?: string | null;
  facts?: InstrumentFacts | null;
  /** Who the facts are from: saved by you, or filled in by a market data provider. */
  factsFrom?: 'you' | 'provider' | null;
  listings?: { key: string; symbol: string; exchange: string | null; currency: string | null }[];
  identityConfidence?: string;
  /** The day a bond matures (US Treasuries, from TreasuryDirect). */
  maturity?: string;
  /** Standing in at what was paid: no price since the buy, so its value is the buy's. */
  atCost?: true;
  costOnly?: true;
  costSince?: string;
  /** Unknown when a position's gain isn't given and its amount isn't known to be its worth. */
  value: string | null;
  /** Unknown when a position's cost has no rate to the account's currency. */
  invested: string | null;
  pnl: string | null;
};
export type RealizedGroup = { name: string; pnl: string; trades: number; wins: number; unknown?: number };
export type AccountInsights = {
  currency: string;
  change: Change;
  /** Daily values; `estimated` marks a day rebuilt from statements and saved prices rather than a saved value. */
  series: { date: string; total: string; invested: string | null; estimated?: boolean }[];
  /** Present when some days are estimated: how cash was known and the anchor used. */
  estimate?: {
    cash: 'balance' | 'running-sum' | null;
    anchored: { date: string; coveredFrom: string | null } | null;
    days: number;
  };
  portfolios: PortfolioGroup[];
  holdings: HoldingGroup[];
  /** Open positions whose value today isn't known (no rate, or no price): a mix can't count them. */
  unvalued?: number;
  realizedByPortfolio: RealizedGroup[];
  openPositions: number;
  /** A pension kept by hand: money paid in to date by who paid it, in the account's currency. */
  paidIn?: {
    you: string | null;
    employer: string | null;
    unsaid: string | null;
    missing: { you: number; employer: number; unsaid: number };
  };
  /** What the source could not fully read or value, in plain language. */
  warnings: string[];
  fetchedAt: string | null;
};
/** Exchange rates by date, for converting history at the rate of its day. */
export type DatedRates = Record<string, Record<string, string>>;
/** A synced cash account's daily balances: verified on sync days, derived between them from a complete ledger. */
export type CashHistory = {
  currency: string;
  series: { date: string; total: string; derived?: boolean }[];
  derived: number;
};
export type Insights = {
  from: string;
  to: string;
  accounts: Record<string, AccountInsights>;
  cash?: Record<string, CashHistory>;
  fx?: DatedRates;
};

export type LotComparison = {
  computed: string | null;
  reported: string | null;
  difference: string | null;
  reason: string | null;
};
export type LotLedger = {
  accountId: string;
  method: string;
  currency: string;
  assumption: string;
  holdings: {
    symbol: string;
    status: 'complete' | 'unknown';
    reason: string | null;
    /** What a unit is worth now in the ledger's currency, from the source's position; null when it can't be said. */
    price?: number | null;
    corporateActions: {
      id: string;
      date: string;
      type: string;
      label: string;
      other?: string;
      ratio?: string;
      /** Cash a merger paid with the new shares, in the ledger's currency. */
      cash?: string;
    }[];
    /** Part of the cost came through a merger that also paid cash: how it splits depends on the country. */
    basisPending?: boolean;
    /** A short sale's lot has a negative quantity, and what it brought in as a negative cost. */
    openLots: { id: string; date: string; quantity: string; unitCost: string; cost: string; short?: boolean }[];
    disposals: {
      date: string;
      quantity: string;
      costBasis: string;
      proceeds: string;
      /** Null when it isn't known (see basisPending). */
      realisedGain: string | null;
      holdingPeriodDays: number;
      lots: { date: string; quantity: string; costBasis: string; holdingPeriodDays: number; proceeds?: string }[];
      /** A short sale bought back: proceeds came in when it was opened, the cost is the buy-back. */
      short?: boolean;
      /** Sold from shares a merger delivered along with cash: their cost split depends on the country. */
      basisPending?: boolean;
    }[];
    crossCheck: { costBasis: LotComparison; realisedGain: LotComparison };
  }[];
};
export const getLots = (accountId: string, symbol: string) => api<LotLedger>('lots', { accountId, symbol });

export type Classification = { id: string; name: string; groups: { id: string; name: string; colour: string }[] };
export type Classifications = {
  version: number;
  classifications: Classification[];
  assignments: Record<string, Record<string, string>>;
  revision: string;
};
export const getClassifications = () => api<Classifications>('classifications');
export const saveClassifications = (data: Omit<Classifications, 'revision'>, expectedRevision: string) =>
  api<Classifications>('classifications/save', { ...data, expectedRevision });

/** Saved allocation targets; `glide` moves them gradually to another mix by a date (`targetsOn` in
 * shared/investments/allocation.mjs). */
export type SavedTargets = {
  dimension?: string;
  targets: Record<string, number>;
  glide?: { from: string; until: string; targets: Record<string, number> };
};
export const getAllocation = (dimension = 'assetClass') =>
  api<SavedTargets>(`allocation?dimension=${encodeURIComponent(dimension)}`);
/** A named set of targets to switch to (server/investments/strategies.mjs). */
export type Strategy = {
  id: string;
  name: string;
  dimension: string;
  targets: Record<string, number>;
  glide?: { until: string; targets: Record<string, number> };
  savedOn: string;
};
export const getStrategies = (dimension: string) =>
  api<{ strategies: Strategy[] }>(`allocation/strategies?dimension=${encodeURIComponent(dimension)}`);
export const saveStrategy = (input: {
  name: string;
  dimension: string;
  targets: Record<string, number>;
  glide: Strategy['glide'] | null;
}) => api<{ strategy: Strategy }>('allocation/strategies/save', input);
export const removeStrategy = (id: string) => api<{ removed: boolean }>('allocation/strategies/remove', { id });
export const applyStrategy = (id: string) => api<SavedTargets>('allocation/strategies/use', { id });
export type ContributionLimitInput = {
  id?: string;
  name: string;
  amount: string;
  currency: string;
  yearStart: string;
  accountIds: string[];
  withdrawalsRestore: boolean;
};
export type ContributionLimit = ContributionLimitInput & {
  id: string;
  used: string;
  remaining: string | null;
  percent: number | null;
  yearFrom: string;
  yearTo: string;
  unknown: number;
  incompleteAccounts: string[];
};
export const getContributionLimits = () => api<{ limits: ContributionLimit[] }>('limits');
export const saveContributionLimit = (limit: ContributionLimitInput) =>
  api<ContributionLimitInput>('limits/save', limit);
export const removeContributionLimit = (id: string) => api<{ removed: boolean }>('limits/remove', { id });
export const saveAllocation = (
  targets: Record<string, number>,
  dimension = 'assetClass',
  glide: { until: string; targets: Record<string, number> } | null = null,
) => api<SavedTargets>('allocation/save', { targets, dimension, glide });

export type ReturnsResult = {
  status: 'ready' | 'unknown';
  from: string;
  to: string;
  time?: number;
  money?: number | null;
  yearly?: number | null;
  series?: { date: string; value: number }[];
  /** Time-weighted return of each month in the range. */
  months?: { month: string; percent: number }[];
  /** With `daily`: what each day gained or lost, deposits and withdrawals taken out; `percent` of the day before. */
  days?: { date: string; change: number; exact: number; percent: number | null }[];
  included: string[];
  excluded: {
    name: string;
    accountId: string;
    knownFrom: string | null;
    reason: 'deposits' | 'no-values' | 'no-rate' | 'hand-kept';
  }[];
};
export const getReturns = (query: {
  from: string;
  to: string;
  accountId?: string;
  currency: string;
  daily?: boolean;
}) => api<ReturnsResult>('returns', query);
/**
 * Returns over everything known, for views that page back through history. Accounts combine only over dates all of
 * them cover, so it asks again from the latest day an account's deposits are known.
 */
export async function getKnownReturns(query: Parameters<typeof getReturns>[0]): Promise<ReturnsResult> {
  const result = await getReturns(query);
  if (result.status === 'ready') return result;
  const start = result.excluded
    .flatMap(e => (e.reason === 'deposits' && e.knownFrom && e.knownFrom > query.from ? [e.knownFrom] : []))
    .sort()
    .at(-1);
  return start ? getReturns({ ...query, from: start }) : result;
}
export type BenchmarkResult = {
  status: 'ready' | 'loading' | 'missing' | 'off';
  rows: { date: string; adjClose: string }[];
  /** The currency the rows are in: the listing's own, or `reporting` when it could be converted at dated rates. */
  currency?: string;
};
export const getBenchmark = (query: {
  symbol: string;
  from: string;
  to: string;
  currency?: string;
  reporting?: string;
}) => api<BenchmarkResult>('benchmark', query);

export type FeesResult = {
  currency: string;
  commission: number;
  spread: number;
  other: number;
  total: number;
  share: number | null;
  sources: { name: string; amount: number }[];
  /** The costliest holdings; a symbol, ISIN or class only when every trade under the name agreed on it. */
  holdings: { name: string; amount: number; symbol?: string; isin?: string; assetClass?: string }[];
  /** `unconverted`: fees of the year left out for want of an exchange rate. */
  years: { year: string; amount: number; unconverted: number }[];
  unknown: string[];
  mixed: boolean;
  /** Fees in a currency with no exchange rate: left out of the totals. */
  unconverted?: number;
};
export const getFees = (query: { from: string; to: string; accountId?: string; currency: string }) =>
  api<FeesResult>('fees', query);

/** How the positions closed in a period turned out, in `currency` at the share owned (shared/investments/journal.mjs). */
export type JournalResult = {
  currency: string;
  count: number;
  known: number;
  wins: number;
  losses: number;
  winRate: number | null;
  total: number;
  averageWin: number | null;
  averageLoss: number | null;
  averageDays: number | null;
  best: { name: string; result: number; closedAt: string } | null;
  worst: { name: string; result: number; closedAt: string } | null;
  months: { month: string; count: number; wins: number; total: number }[];
  /** What the wins added up to per unit lost, and the usual win beside the usual loss; null without both. */
  profitFactor: number | null;
  winToLoss: number | null;
  /** Results by kind of asset and by account (`name` null: not said), and by how long each was held. */
  classes: { name: string | null; count: number; known: number; wins: number; total: number }[];
  accounts: { id: string | null; name: string | null; count: number; known: number; wins: number; total: number }[];
  spans: { span: 'short' | 'medium' | 'long'; count: number; known: number; wins: number; total: number }[];
  /** Results by the person's own tags, once a closed position has one; `tag` null gathers the untagged. */
  tags: { tag: string | null; count: number; known: number; wins: number; total: number }[];
  unknown: string[];
};
/** What a symbol is known to name, for its picture; absent when no source says. */
export type LogoIdentity = { symbol: string; crypto: boolean; isin?: string; exchange?: string };
/** What a sold listing's price did after the sale: per sale and across them (shared/investments/aftersale.mjs). */
export type AfterSaleResult = {
  rows: {
    name: string;
    symbol: string;
    logo?: LogoIdentity;
    soldOn: string;
    status: 'ready' | 'waiting' | 'missing';
    after: Record<number, number | null>;
    latest: { move: number | null; date: string } | null;
    /** The benchmark's own move over the same days, when one was asked for and its prices are in. */
    benchmark?: Record<number, number | null>;
  }[];
  summary: {
    days: 30 | 90 | 365;
    known: number;
    higher: number;
    average: number | null;
    /** With a benchmark: sales where both moves are known, and in how many the price did better. */
    compared?: number;
    ahead?: number;
  }[];
  waiting: number;
  /** Older sales in the period left out of the rows and the summary (the most recent ones are followed). */
  omitted: number;
  /** The benchmark's prices, when one was asked for. */
  benchmark?: 'ready' | 'loading' | 'missing' | 'off';
};
/** `look`: which look this is while prices are awaited; a later look is a fresh request, not the kept answer. */
export const getAfterSale = (
  query: {
    from?: string;
    to?: string;
    accountId?: string;
    symbols?: string[];
    benchmark?: { symbol: string; currency: string };
  },
  look = 0,
) => api<AfterSaleResult>('journal/after', look ? { ...query, look } : query);
export const getJournal = (query: { from: string; to: string; accountId?: string; currency: string }) =>
  api<JournalResult>('journal', query);

/** A person's own words about a holding or a closed position. */
export type HoldingNote = {
  note: string;
  tags: string[];
  symbol?: string | null;
  name?: string | null;
  updatedOn: string;
};
export type HoldingNotes = { holdings: Record<string, HoldingNote>; trades: Record<string, HoldingNote> };
export const getHoldingNotes = () => api<HoldingNotes>('holdings/notes');

/** Held funds' overlap from their issuers' holdings: only the lines held somewhere else too. */
export type FundOverlap = {
  funds: Record<
    string,
    {
      source: string | null;
      via: 'same' | 'similar' | null;
      asOf: string | null;
      count: number;
      /** The fund's holdings by currency, as [code, percent]. */
      currencies?: [string, number][];
      lines: [string, number][];
    }
  >;
  names: Record<string, string>;
  pairs: { a: string; b: string; percent: number; shared: number }[];
};
export const getFundOverlap = () => api<FundOverlap>('funds/overlap');
/** Writes one note; left empty (no words, no tags) it is removed. */
export const saveHoldingNote = (input: {
  kind: 'holding' | 'trade';
  key: string;
  note: string;
  tags: string[];
  symbol?: string | null;
  name?: string | null;
}) => api<HoldingNotes>('holdings/notes/save', input);

/** One payer of dividends: the ticker its payments name, and who that is when a saved holding says so. */
export type DividendPayer = {
  name: string;
  amount: number;
  identity: { symbol: string; name: string; isin: string | null; exchange: string | null; assetClass: string } | null;
};
export type DividendsResult = {
  currency: string;
  any: boolean;
  received: number;
  taxes: number;
  holdings: DividendPayer[];
  /** The last twelve months, each with its five biggest payers; `incomplete` when a payment had no exchange rate. */
  past: { month: string; amount: number; incomplete?: boolean; payers: DividendPayer[] }[];
  next: { month: string; amount: number }[];
  estimate: number | null;
  yield: number | null;
  /** The last year paid by holdings still owned, as a percentage of what was paid for them; null unless verified. */
  yieldOnCost: number | null;
  notEstimated: string[];
  /** Accounts without an estimate because a payment of the last year has no exchange rate. */
  unrated?: string[];
  /** Payments in a currency with no exchange rate, left out. */
  unconverted: number;
};
export const getDividends = (query: { from: string; to: string; accountId?: string; currency: string }) =>
  api<DividendsResult>('dividends', query);

export type RiskResult = {
  from: string;
  to: string;
  drawdown: {
    percent: number;
    from: string;
    to: string;
    recovered: string | null;
    current: number;
    series?: { date: string; percent: number }[];
  } | null;
  volatility: { percent: number; sharpe: number | null; riskFreePercent: number } | null;
  checks: RiskCheck[];
  rules: RuleSettings;
  included: string[];
  excluded: ReturnsResult['excluded'];
};
export const getRisk = (query: { accountId?: string; currency: string }) => api<RiskResult>('risk', query);
/** One portfolio rule's verdict: a plain sentence, the guideline it was judged against, and its editable bounds. */
export type RiskCheck = {
  id: string;
  label: string;
  look: boolean;
  title: string;
  detail: string;
  percent?: number;
  threshold: number;
  unit: string;
  min: number;
  max: number;
  /** A reading in the rule's own unit (months, %), when the meter's percent is relative to the guideline. */
  observed?: string;
  off?: boolean;
  unknown?: boolean;
};
export type RuleSettings = Record<string, { enabled: boolean; threshold: number }>;
export const saveRules = (rules: Partial<Record<string, Partial<{ enabled: boolean; threshold: number }>>>) =>
  api<RuleSettings>('risk/rules', rules);

/** `was`: the value this page read for that date, null when there was none. */
export const saveValuation = (input: { accountId: string; date: string; amount: string; was: string | null }) =>
  api<{ workspace: Workspace }>('valuations/save', input);
export const deleteValuation = (input: { accountId: string; date: string; was: string | null }) =>
  api<{ workspace: Workspace }>('valuations/delete', input);

export type Contribution = { key: string; name: string; realized: number; income: number; open: number; total: number };
export type ContributionsResult = {
  items: Contribution[];
  others: { count: number; total: number };
  total: number;
  unknown: number;
};
export const getContributions = (query: { from: string; to: string; accountId?: string; currency: string }) =>
  api<ContributionsResult>('contributions', query);

/** A buy or sale entered by hand; a sale has a negative quantity. */
export type HoldingEntry = {
  id: string;
  accountId: string;
  date: string;
  symbol: string;
  name: string;
  quantity: number;
  price: number;
  currency: string;
  /** As entered; left out when it wasn't said (an imported list). */
  assetClass?: string;
  /** Where it is listed; left out for a fund named by hand. */
  exchange?: string;
  /** Units bought into a pension: who paid for them. */
  contributor?: 'you' | 'employer';
};
export type HoldingInput = {
  priceFeed?: PriceFeed;
  symbol: string;
  name: string;
  assetClass: string | null;
  exchange?: string | null;
  currency: string;
  quantity: number;
  price: number;
  date: string;
  contributor?: 'you' | 'employer';
  /** Into a named pension pot (its own account): an existing one, or a new one by name. Left out: "Added by hand". */
  pot?: { id: string } | { name: string };
};
/** A pension pot named by hand: an account of its own, in one currency. */
export type PensionPot = { id: string; name: string; currency: string; accountId: string };
export const getHoldingEntries = () => api<{ entries: HoldingEntry[]; pots: PensionPot[] }>('holdings/entries', {});
export const addHolding = (input: HoldingInput) => api<{ accountId: string; entryId: string }>('holdings/add', input);
export const removeHoldingEntry = (id: string) => api<unknown>('holdings/remove', { id });
/** What moving one fund kept by hand into a pension pot carries; `revision` names exactly those entries. */
export type MovePreview = {
  from: { accountId: string; name: string };
  symbol: string;
  currency: string;
  buys: number;
  sales: number;
  prices: number;
  units: number;
  /** Paid for the buys, a decimal string in the fund's currency. */
  paid: string;
  firstDate: string | null;
  lastDate: string | null;
  payers: { you: number; employer: number; unsaid: number };
  /** Pots this fund can move into: same currency, owned and matched alike, not holding it yet. */
  pots: { id: string; name: string }[];
  revision: string;
};
type MoveAsk = { accountId: string; symbol: string; currency: string };
export const movePreview = (input: MoveAsk) => api<MovePreview>('holdings/move/preview', input);
export const moveHolding = (input: MoveAsk & { revision: string; pot: { id: string } | { name: string } }) =>
  api<{ accountId: string; moved: number }>('holdings/move', input);
/** A unit price entered by hand for a fund no price service knows. */
export type HoldingPrice = { id: string; date: string; symbol: string; price: number; currency: string };
export const getHoldingPrices = () => api<{ prices: HoldingPrice[] }>('holdings/prices', {});
export const setHoldingPrice = (input: {
  symbol: string;
  name: string;
  currency: string;
  price: number;
  date: string;
  priceFeed?: PriceFeed;
}) => api<{ entryId: string }>('holdings/price', input);

export type PriceFeed = {
  url: string;
  format: 'json' | 'csv' | 'html';
  pricePath?: string;
  datePath?: string;
  priceColumn?: string;
  dateColumn?: string;
  /** Web pages: CSS selectors of the price and, optionally, its date. */
  selector?: string;
  dateSelector?: string;
  /** Extra request headers, e.g. an API key. Values are sent once and kept sealed on the server. */
  headers?: { name: string; value: string }[];
  /** Names of headers already saved with this link (their values never come back). */
  headerNames?: string[];
  currency: string;
  multiplier?: string;
};
export type FeedPrice = { price: string; date: string; currency: string };
export type HoldingFeed = {
  symbol: string;
  currency: string;
  name: string;
  feed: PriceFeed;
  checkedAt?: string;
  lastSuccess?: string;
  lastPrice?: FeedPrice;
  error?: string | null;
};
export const getHoldingFeeds = () => api<{ feeds: HoldingFeed[] }>('holdings/feeds', {});
export const testHoldingFeed = (feed: PriceFeed) => api<FeedPrice>('holdings/feed/test', feed);
export const saveHoldingFeed = (input: { symbol: string; currency: string; name: string; feed: PriceFeed | null }) =>
  api<unknown>('holdings/feed/save', input);
export const checkHoldingFeed = (input: { symbol: string; currency: string }) =>
  api<FeedPrice | { error: string } | { skipped: boolean }>('holdings/feed/check', input);

export const getInsights = (from: string, to: string, currency?: string) =>
  api<Insights>('insights', { from, to, currency });
