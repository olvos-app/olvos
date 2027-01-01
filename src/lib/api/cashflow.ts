// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash flow: transactions, review, categories, recurring payments, budgets, events, forecasts and imports.
import { localDate } from '../../../shared/core/period.mjs';
import { api } from './client';

export type Transaction = {
  sourceEvidence?: {
    externalId: string;
    date: string;
    dateBasis: string;
    amount: string;
    currency: string;
    origin?: string;
    originalAmount?: string;
    signFlipped?: boolean;
  };
  id: string;
  accountId: string;
  date: string;
  description: string;
  amount: string;
  kind: string;
  category: string;
  externalId?: string;
  /** A readable merchant name worked out from the bank's text, when it differs; the description stays as reported. */
  merchant?: string;
  splits?: { category: string; amount: string }[];
  tags?: string[];
  /** Tags given by rules (Settings → Categories), kept apart from the ones given by hand. */
  ruleTags?: string[];
  /** Money in that refunds or pays back this purchase (its id): counted as less spending, not income. */
  refundOf?: string;
  note?: string;
  expectBack?: { amount: string; by?: string };
  /** Not yet booked by the bank: its booked row replaces it at a later sync. */
  pending?: boolean;
};
export const getTransactions = (query: {
  from?: string;
  to?: string;
  accountId?: string;
  query?: string;
  category?: string;
  page?: number;
  pageSize?: number;
}) => api<HistoryPage<Transaction>>('transactions', query);
/** Money in and out not yet booked by the bank, in the reporting currency; null when a row has no exchange rate. */
export type Pending = { income: number | null; spending: number | null };
export type CashflowSummary = {
  income: number;
  spending: number;
  saved: number;
  savingsRate: number | null;
  contributions: number;
  categories: { name: string; value: number }[];
  /** Not yet booked: shown beside the totals, never in them. */
  pending?: Pending;
  /** Payments in a currency without an exchange rate: left out of the figures, never guessed. */
  unconverted?: number;
  count: number;
  /** Waiting to be sorted, across all periods and accounts. */
  uncategorized: number;
  /** Suggested transfers and refunds to confirm. */
  matches: number;
  /** Unusually large payments waiting for a decision, and how many are decided. */
  oneOffs: number;
  /** Everything waiting for a decision, across the app. */
  toReview: number;
  oneOffsDecided: number;
};
export const getCashflow = (query: { from?: string; to?: string; accountId?: string; currency: string }) =>
  api<CashflowSummary>('cashflow', query);

/** What Money in, out and Kept are made of (shared/app/explain.mjs `flowParts`), in the reporting currency. */
export type FlowExplained = {
  parts: {
    id: string;
    name: string;
    currency: string;
    converted: boolean;
    share: number;
    income: number;
    spending: number;
    kept: number;
    rows: number;
    unconverted: number;
    /** The account's history starts partway through the period. */
    from: string | null;
  }[];
  left: { transfers: number; pending: number };
  /** Each account's average over the months asked for (the page's usual month); absent when none were asked. */
  usual?: { id: string; name: string; income: number; spending: number; kept: number }[];
};
export const getCashflowExplained = (query: {
  from?: string;
  to?: string;
  accountId?: string;
  currency: string;
  usual?: string[];
}) => api<FlowExplained>('cashflow/explain', query);

/** What moved net worth after `from` through `to`, in the reporting currency (decimal strings). */
export type NetWorthChanges = {
  from: string;
  to: string;
  currency: string;
  /**
   * Cash and debt accounts with booked movements or movements not proven complete, and synced investment accounts with
   * the money put into them (`contributions`).
   */
  accounts: Record<
    string,
    {
      causes: Record<string, string>;
      complete?: boolean;
      from?: string | null;
      unconverted?: number;
      undirected?: number;
    }
  >;
};
export const getNetWorthChanges = (from: string, to: string, currency: string) =>
  api<NetWorthChanges>('networth/changes', { from, to, currency });

export type HistoryPage<T> = { total: number; page: number; pages: number; rows: T[] };
export type HistoryQuery = {
  /** Without one, activity from every investment source together (each row names its account). */
  accountId?: string;
  kind: 'trades' | 'activity' | 'positions';
  kinds?: string[];
  accountIds?: string[];
  sort?: string;
  from?: string;
  to?: string;
  query?: string;
  group?: string;
  page?: number;
  pageSize?: number;
};
export const getHistory = <T>(query: HistoryQuery) => api<HistoryPage<T>>('history', query);

/**
 * `usual` figures leave out one-offs: averages use them. A month with payments no exchange rate converts has its
 * figures unknown (null) and says how many (`unconverted`).
 */
export type CashflowMonth = {
  month: string;
  income: number | null;
  spending: number | null;
  usualIncome: number | null;
  usualSpending: number | null;
  pending?: Pending;
  unconverted?: number;
};
export const getCashflowMonths = (query: { accountId?: string; currency: string; months?: number }) =>
  api<CashflowMonth[]>('cashflow/months', query);

/** A payment that repeats (see server/cashflow/spending.mjs). `value` and `monthly` are in the reporting currency. */
export type RecurringPayment = {
  id: string;
  name: string;
  match: string;
  accountId: string;
  category: string;
  cadence: 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  count: number;
  first: string;
  last: string;
  next: string;
  amount: string;
  currency: string;
  value: number;
  monthly: number;
  change: { from: string; to: string; percent: number } | null;
  active: boolean;
  day?: number;
  /** The day a contract or offer ends, as a person said (server/cashflow/recurring.mjs). */
  ends?: string;
  confirmed?: boolean;
  manual?: boolean;
  /** A hand-added bill's payment for its current due date (server/cashflow/recurring.mjs), in the payment's own currency. */
  paid?: {
    due: string;
    date: string;
    transactionId: string;
    linked: boolean;
    amount: string;
    currency: string;
  } | null;
};
/** Null for what isn't known: a payment with no exchange rate, or no earlier period to compare with. */
export type CategoryChange = {
  name: string;
  current: number | null;
  usual: number | null;
  change: number | null;
};
export type SpendingInsights = {
  recurring: RecurringData;
  changes: {
    from: string;
    to: string;
    soFar: boolean;
    unit: 'month' | 'period';
    compared: { from: string; to: string }[];
    currency: string;
    total: number | null;
    usual: number | null;
    /** Payments, now or before, with no exchange rate to `currency`. */
    unconverted: number;
    categories: CategoryChange[];
  };
};
export type RecurringData = {
  currency: string;
  items: RecurringPayment[];
  monthly: number;
  yearly: number;
  hidden: { id: string; name: string }[];
  /** Running bills left out, as no exchange rate converts them. */
  unconverted: number;
  upcoming: {
    days: number;
    total: number;
    items: {
      id: string;
      recurringId?: string;
      name: string;
      date: string;
      value: number;
      amount: string;
      currency: string;
      late: boolean;
    }[];
  };
  /** The next of each quarterly or yearly bill within a year, and what to put aside a month for it (server/cashflow/recurring.mjs). */
  ready: {
    total: number;
    perMonth: number;
    items: {
      id: string;
      name: string;
      cadence: 'quarterly' | 'yearly';
      date: string;
      value: number;
      amount: string;
      currency: string;
      months: number;
      perMonth: number;
      late: boolean;
    }[];
  };
  /** Bills paid in another currency, per currency: a month's cost there, and here at today's rate. */
  otherCurrencies?: { currency: string; amount: string; value: number; count: number }[];
};
export const getRecurring = (currency: string) => api<RecurringData>('recurring', { currency });
export const editRecurring = (input: {
  id: string;
  name?: string;
  day?: number | null;
  status?: 'confirmed' | 'wrong' | null;
  ends?: string | null;
}) => api<{ saved: boolean }>('recurring/edit', input);
export const addRecurring = (input: {
  name: string;
  amount: string;
  currency: string;
  cadence: string;
  start: string;
}) => api<unknown>('recurring/add', input);
export const removeRecurring = (id: string) => api<{ saved: boolean }>('recurring/remove', { id });
/** Payments that may have paid a hand-added bill's latest due date, best first; `likely` is the exact amount alone. */
export type BillCandidate = {
  id: string;
  date: string;
  due: string;
  name: string;
  amount: string;
  currency: string;
  likely: boolean;
};
export const getBillCandidates = (id: string) => api<{ items: BillCandidate[] }>('recurring/candidates', { id });
/** Say a payment paid a hand-added bill, or (`paid: false`) that it did not. */
export const linkBillPayment = (input: { id: string; transactionId: string; paid: boolean }) =>
  api<{ saved: boolean }>('recurring/link', input);
export const getSpending = (query: { from?: string; to?: string; accountId?: string; currency: string }) =>
  api<SpendingInsights>('spending', query);

export type BudgetRollover = { rollover: boolean; rolloverFrom?: string };
export type BudgetItem = {
  category: string;
  baseLimit: number;
  rollover: boolean;
  carry: number | null;
  limit: number | null;
  spent: number;
  left: number | null;
  share: number;
  /** A payment or refund here has no exchange rate: `spent` is only what is known, and `left` is null. */
  lacking?: boolean;
  state: 'ok' | 'near' | 'over' | 'unknown';
  /** Pending spending this month, beside `spent`; null when it has no exchange rate. */
  pending: number | null;
};
export type BudgetStatus = {
  month: string;
  currency: string;
  elapsed: number;
  items: BudgetItem[];
  limit: number | null;
  spent: number;
  unbudgeted: number;
  /** Purchases this month left out of `spent` because no exchange rate converts them. */
  unconverted?: number;
  suggested: Record<string, number>;
  /** The currency of saved budgets no exchange rate brings into this one; null when every budget is listed. */
  unrated: string | null;
  categories: string[];
  model: 'categories' | 'flexible';
  saved: {
    limits: Record<string, number>;
    flexible: number | null;
    rollovers: Record<string, BudgetRollover>;
    flexibleRollover: BudgetRollover;
  };
  flexibleSuggested: number;
  billsMonthly: number;
  history: { month: string; limit: number; spent: number }[];
};
export const getBudgets = (query: { month: string; currency: string }) => api<BudgetStatus>('budgets', query);
export const saveBudgets = (body: {
  currency: string;
  limits: Record<string, string>;
  model: BudgetStatus['model'];
  flexible: string;
  rollovers: Record<string, BudgetRollover>;
  flexibleRollover: BudgetRollover;
  month: string;
}) => api<{ saved: number }>('budgets/save', body);
/** A note on the net worth timeline: a date and a few words. */
export type TimelineNote = { id: string; date: string; text: string };
/** A month's review: its figures, what is left to look at, and the record that it was reviewed (when it was). */
export type MonthReview = {
  month: string;
  ended: boolean;
  currency: string;
  figures: { income: number; spending: number; saved: number; count: number };
  /** Pending money in and out of the month, beside the figures and never recorded with a review. */
  pending?: Pending;
  steps: {
    uncategorized: number;
    sortRoute: string;
    attention: number;
    /** Data checks that couldn't run: they say nothing either way. */
    unchecked: number;
    issues: {
      id: string;
      severity: 'attention' | 'info';
      title: string;
      detail: string;
      key?: string;
      params?: { count?: number; limit?: boolean };
      action: { label: string; route: string };
    }[];
    /** Categories that ran well above their usual in the month, biggest jump first. */
    unusual?: { name: string; current: number; usual: number }[];
  };
  /** A finished month against what was planned; null while it runs. Each part null when there is nothing to compare. */
  plan?: {
    kept: {
      kept: number;
      usual: number | null;
      difference: number | null;
      parts: { income: number; spending: number; oneOffs: number } | null;
    } | null;
    budgets: { limit: number; spent: number; over: string[] } | { unknown: true } | null;
    investing: { checks: number; followed: number; behind: number; ahead: number; unknown: number } | null;
  } | null;
  record: { closedAt: string; note: string; currency: string; figures: MonthReview['figures'] } | null;
  /** Set when the month's transactions changed after the review: which figures moved, in the review's currency. */
  changed: {
    currency: string;
    transactions: boolean;
    /** Reviewed while pending transactions still counted in the figures. */
    oldRule?: boolean;
    figures: { id: 'income' | 'spending' | 'saved' | 'count'; was: number; now: number }[];
  } | null;
  reviewed: string[];
  /** The reviewed months, newest first, with when each was reviewed and its note. */
  history?: { month: string; closedAt: string; note: string }[];
};
// Each call says which day it is here, so the page and the answer judge a month by the same calendar.
export const getMonthReview = (month: string, currency: string) =>
  api<MonthReview>('review/month', { month, currency, today: localDate() });
export const closeMonthReview = (month: string, note: string, currency: string) =>
  api<MonthReview>('review/month/close', { month, note, currency, today: localDate() });
export const reopenMonthReview = (month: string, currency: string) =>
  api<MonthReview>('review/month/reopen', { month, currency, today: localDate() });
export type SpendingEventInput = { id?: string; name: string; start: string; end: string; accountIds: string[] };
export type SpendingEvent = SpendingEventInput & {
  id: string;
  status: 'past' | 'running' | 'future';
  days: number;
  span: number;
  spent: number;
  count: number;
  unconverted: number;
  perDay: number | null;
  usualPerDay: number | null;
  ratio: number | null;
  categories: { category: string; amount: number }[];
};
export const getSpendingEvents = (currency: string) =>
  api<{ currency: string; events: SpendingEvent[] }>('events', { currency });
export const saveSpendingEvent = (event: SpendingEventInput) =>
  api<SpendingEventInput & { id: string }>('events/save', event);
export const removeSpendingEvent = (id: string) => api<{ removed: boolean }>('events/remove', { id });

type MatchSide = { date: string; description: string; account: string };
export type Match = {
  type: 'transfer' | 'refund';
  outId: string;
  inId: string;
  amount: string;
  currency: string;
  out: MatchSide;
  in: MatchSide;
};
export const getMatches = () => api<{ count: number; items: Match[] }>('matches', {});
export const decideMatch = (action: 'confirm' | 'undo' | 'dismiss', match: Match) =>
  api<unknown>(`matches/${action}`, match);

export const saveTransactionDetails = (details: {
  id: string;
  splits?: { category: string; amount: string }[];
  tags?: string[];
  note?: string;
  expectBack?: { amount: string; by: string } | null;
}) => api<{ saved: boolean }>('transactions/details', details);

/** A purchase expected back and not all back yet: amounts in its account's currency. */
export type OwedBackItem = {
  id: string;
  date: string;
  description: string;
  account: string;
  currency: string;
  expected: string;
  received: string;
  pending: string;
  left: string;
  by: string | null;
  late: boolean;
};
export type OwedBack = { items: OwedBackItem[]; totals: { currency: string; left: string }[] };
export const getOwedBack = () => api<OwedBack>('paybacks');

/** A purchase that money in could pay back, with how much of it others have paid back already. */
export type PayBackOption = {
  id: string;
  date: string;
  description: string;
  amount: string;
  category: string;
  account?: string;
  currency?: string;
  /** Booked money in linked to it; `pendingBack` is linked money in not booked yet. */
  paidBack: string;
  pendingBack: string;
};
export const getPayBackOptions = (id: string) =>
  api<{ linked: PayBackOption | null; items: PayBackOption[] }>('transactions/payback/options', { id });
export const payBack = (id: string, purchaseId: string) =>
  api<{ saved: boolean }>('transactions/payback', { id, purchaseId });
export const removePayBack = (id: string) => api<{ saved: boolean }>('transactions/payback/remove', { id });

export type OneOffDecision = 'moved' | 'oneoff' | 'normal';
export type OneOff = {
  id: string;
  date: string;
  description: string;
  kind: string;
  category: string;
  account: string;
  value: number;
  decision: OneOffDecision | null;
};
export const getOneOffs = (currency: string) =>
  api<{ count: number; items: OneOff[]; decided: OneOff[] }>('oneoffs', { currency });
export const decideOneOff = (id: string, decision: OneOffDecision | null) =>
  api<{ saved: boolean }>('oneoffs/decide', { id, decision });

export type ReviewItem = Transaction & { account: string; currency: string; addedAt: string };
export type ReviewInbox = {
  count: number;
  fresh: number;
  oneOffs: number;
  matches: number;
  uncategorized: number;
  items: ReviewItem[];
};
export const getReview = (currency: string) => api<ReviewInbox>('review', { currency });
export type InboxFigure = 'moneyIn' | 'moneyOut' | 'usual' | 'netWorth' | 'investments';
export type InboxItem = {
  id: string;
  group: 'transactions' | 'data' | 'plans';
  key: string;
  params: Record<string, number | string | boolean>;
  figures: InboxFigure[];
  route: string;
  wait: boolean;
  affected?: { id: string; name: string }[];
  /** Someone else reviews this, as the household agreed: their name, or null for the admin. */
  reviewer?: string | null;
};
export type InboxUnknown = { key: 'nothingConnected' | 'rates' | 'check'; params?: { area: string } };
export type Inbox = { count: number; items: InboxItem[]; hidden: number; unknown: InboxUnknown[] };
export const getInbox = (currency: string) => api<Inbox>('inbox', { currency });
export const respondToInbox = (id: string, mode: 'dismiss' | 'snooze' | 'restore', currency: string) =>
  api<{ saved: boolean }>('inbox/respond', { id, mode, currency, ...(mode === 'snooze' ? { days: 7 } : {}) });
export type ChangeSide = { amount: string | null; asOf: string | null; currency: string; accountKind: string };
export type ChangeEntry = {
  id: string;
  name: string;
  currency: string;
  accountKind: string;
  kind: 'added' | 'removed' | 'updated' | 'corrected' | 'rows';
  before: ChangeSide | null;
  after: ChangeSide | null;
  rows: { recent: number; history: number; removed: number };
};
export type ChangeRecord = {
  id: string;
  at: string;
  cause: { kind: 'sync' | 'import' | 'edit' | 'undo'; source?: string };
  accounts: ChangeEntry[];
};
export type Changes = { changes: ChangeRecord[]; seen: string | null; unseen: number };
// Every change kept (at most 500), so the card's sums are never of a part.
export const getChanges = () => api<Changes>('changes', { limit: 500 });
export const markChangesSeen = () => api<Changes>('changes/seen', {});
export const confirmReview = (id: string, undo = false) => api<{ saved: boolean }>('review/confirm', { id, undo });
/** Confirms the new transactions up to the newest one shown (its `addedAt`), never one that arrived since. */
export const confirmAllReview = (upTo: string) => api<{ before: string }>('review/confirm-all', { upTo });
export const restoreReview = (before: string) => api<{ saved: boolean }>('review/restore', { before });
export const resetCategory = (id: string) => api<{ saved: boolean }>('transactions/category/reset', { id });

export type CashForecast = {
  currency: string;
  days: number;
  start: number;
  stale: { name: string; asOf: string }[];
  left: string[];
  /** Cash accounts left out because no statement has said their balance. */
  unknown?: string[];
  /** Something it can't count, so the path is only of what is known; `flows`: money that comes or goes, not a balance. */
  partial?: boolean;
  lacks?: { now: boolean; later: boolean; flows: boolean };
  points: { date: string; balance: number }[];
  lowest: { date: string; balance: number };
  /** How cash gets to its lowest point: each part's events by that day and everyday spending, adding up to it from
   * `start`, and the named ones in date order. */
  toLowest?: {
    parts: Record<'income' | 'bills' | 'cards' | 'loans' | 'moves' | 'freed', number>;
    everyday: number;
    items: { date: string; name: string; part: string; amount: number }[];
  };
  end: { date: string; balance: number };
  firstNegative: { date: string; balance: number } | null;
  /** What the accounts are meant to keep between them, and the first day all cash together would be less. */
  reserve?: number;
  belowReserve?: { date: string; balance: number } | null;
  assumes: { income: number; bills: number; other: number };
  /** The regular income the projection counts, and income a person marked as not regular. */
  income?: { id: string; name: string; monthly: number }[];
  incomeHidden?: { id: string; name: string }[];
  /** Card repayments it counts, from the day set on the card or learned from past repayments. */
  cards?: {
    id: string;
    name: string;
    day: number;
    from: 'learned' | 'set';
    pays: 'balance' | 'fixed';
    owed: number;
    due: { date: string; amount: number }[];
    /** The account it is repaid from, set on the card or learned from where repayments left; null when unknown. */
    payer?: { id: string; name: string; from: 'learned' | 'set' } | null;
  }[];
  /** Cards with spending whose repayment day isn't known: their spending counts as it happens. */
  cardsUnknown?: { id: string; name: string }[];
  /** Loan repayments it counts, learned from past repayments arriving on the loan. */
  loans?: {
    id: string;
    name: string;
    from: 'learned';
    due: { date: string; amount: number }[];
    payer?: { id: string; name: string; from: 'learned' | 'set' } | null;
  }[];
  /** Loans repaid in a way that can't be told apart (partly as spending, or no steady day): not counted. */
  loansUnknown?: { id: string; name: string }[];
  /** Locked cash that comes free within the forecast, counted on its day. */
  freed?: { name: string; date: string; amount: number }[];
  /** The same weeks account by account, each with only the bills, income and card repayments known to be its own. */
  accounts?: {
    id: string;
    name: string;
    start: number;
    arrives?: { date: string; amount: number };
    income: number;
    bills: number;
    /** Repayments of the cards paid from it. */
    cards?: number;
    /** Repayments of the loans paid from it. */
    loans?: number;
    /** Planned transfers reaching and leaving it within these weeks. */
    movedIn?: number;
    movedOut?: number;
    lowest: { date: string; balance: number };
    end: number;
    /** The first day its own bills would take it below zero. */
    short: { date: string; balance: number } | null;
    /** The amount to keep on it, when one is set, and the first day it would hold less. */
    reserve?: number;
    under?: { date: string; balance: number } | null;
    balances: number[];
  }[];
  /** What belongs to no one account, summed over the forecast: it counts in the total, not in any account's line. */
  apart?: { income: number; bills: number; cards: number; loans?: number; everyday: number };
  /** Planned transfers from today, soonest first. `value`: reporting currency, null if unknown; `counted`: inside these
   * weeks and valued. A side that isn't visible is null. */
  transfers?: {
    id: string;
    date: string;
    amount: string;
    currency: string;
    value: number | null;
    /** The viewer's part of it on the account it leaves and on the one it reaches (accounts owned in part). */
    out: number | null;
    in: number | null;
    from: { id: string; name: string } | null;
    to: { id: string; name: string } | null;
    note: string;
    counted: boolean;
    /** The day it can happen, when the account it leaves opens later than `date`. */
    waits?: string;
    /** Its account is still locked on that day and doesn't open in these weeks. */
    locked?: boolean;
  }[];
  /** Until the next steady income (or the forecast's end): held, spoken for and left. Null when some cash is unknown. */
  usable?: {
    until: string;
    days: number;
    income: { date: string; name: string; amount: number } | null;
    held: number;
    setAside: number;
    committed: number;
    moves: number;
    freed: number;
    everyday: number;
    free: number;
    /** A day on the way tighter than the end, unsure income left out; `left` is after what is kept. */
    tight?: { date: string; left: number };
    unsure: { date: string; name: string; amount: number }[];
    locked: { name: string; amount: number | null; date?: string; year?: number }[];
    /** Credit left on cards with a limit, at the viewer's share: borrowed, never counted as free. */
    credit?: { name: string; available: number | null }[];
  } | null;
};
/** Plan a transfer between accounts (forecast only); the amount is in the leaving account's currency. */
export const planTransfer = (input: { from: string; to: string; date: string; amount: string; note: string }) =>
  api<{ saved: string }>('transfers/planned/save', { ...input, today: localDate() });
export const removePlannedTransfer = (id: string) => api<{ removed: boolean }>('transfers/planned/remove', { id });
export const getForecast = (query: { currency: string; days: number }) =>
  api<CashForecast | null>('forecast', { ...query, today: localDate() });

export type CashRunway = {
  currency: string;
  monthly: number;
  cash: number;
  months: number;
  investments: number;
  withInvestments: number;
  /** Loan repayments a month, counted with usual spending: transfers, but cash all the same. */
  loans?: number;
  /** Loans whose repayments can't be measured, so they aren't in `monthly`: the months may be fewer. */
  loansUnknown?: { id: string; name: string }[];
  /** Accounts left out because no statement has said their balance. */
  unknown?: string[];
  /** Accounts left out, balance and payments, because no exchange rate converts their currency. */
  left?: string[];
  /** What isn't all in: without some cash the months are a minimum, without some spending they aren't known. */
  lacks?: { cash: boolean; investments: boolean; spending: boolean };
};
/** The days the main pay arrived and when the next is expected; null without a pay that can be relied on. */
export type PayDays = { name: string; cadence: string; dates: string[]; next: string };
export const getPayDays = (currency: string) => api<PayDays | null>('paydays', { currency, today: localDate() });
export const getRunway = (currency: string) => api<CashRunway | null>('runway', { currency });

export type ImportMapping = {
  date: string | null;
  description: string | null;
  amount: string | null;
  debit: string | null;
  credit: string | null;
  direction?: string | null;
  currency?: string | null;
  dates: string;
  decimal: string;
};
export type ImportPreview = {
  format: string;
  formatName: string;
  total: number;
  fresh: number;
  existing: number;
  overlaps: number;
  overlapExamples: { date: string; description: string; amount: string }[];
  flipped: boolean;
  flippable: boolean;
  ignored: number;
  problems: { row: number; message: string }[];
  problemCount: number;
  /** The first and last day of the rows importing would add; null when it adds none. */
  dates: { from: string; to: string } | null;
  sample: { date: string; description: string; amount: string; kind: string; category: string }[];
  headers: string[];
  mapping: ImportMapping;
  datesSure: boolean;
  /** A file without a header row: its columns' meaning was guessed from what they hold. */
  columnsGuessed?: boolean;
  fileAccounts: string[];
  currencyMismatch: string | null;
  /** What a one-account file says about its account; `match` is the account with the same identity. */
  statement: {
    identity: string | null;
    institution: string | null;
    name: string | null;
    currency: string | null;
    kind: string;
    balance: { amount: string; date: string } | null;
    match: string | null;
    /** Importing into the chosen account sets this balance (`amount` null: it becomes unknown from that day). */
    balanceChange: { amount: string | null; date: string } | null;
  } | null;
};
type ImportRequest = {
  name: string;
  text: string;
  accountId: string;
  mapping: Partial<ImportMapping>;
  accounts: Record<string, string>;
  keepOverlaps: boolean;
  flip?: boolean;
  /** For a new account (`accountId` NEW_ACCOUNT): its currency when the file has none. */
  currency?: string;
};
/** The destination that creates an account from the statement. */
export const NEW_ACCOUNT = '__new';
/** A statement's closing balance beside the last balance a sync saved on its day: information, never a verdict. */
export type StatementComparison = {
  status: 'same-day' | 'several-same-day' | 'no-same-day' | 'currency-differs' | 'choose-account' | 'unsupported';
  statement?: { amount: string; date: string; currency: string };
  account?: { id: string; name: string; currency: string };
  /** The balance saved for the statement's day; a time only when one was saved, read in the server's zone. */
  saved?: { amount: string; date: string; time: string | null; zone: string | null };
  /** Balances saved for the same moment that differ, so none is shown. */
  count?: number;
};
export const compareStatement = (request: { name: string; text: string; accountId: string | null }) =>
  api<StatementComparison>('import/compare', request);
export const previewImport = (request: ImportRequest) => api<ImportPreview>('import/preview', request);
export const commitImport = (request: ImportRequest) =>
  api<{ added: number; skipped: number }>('import/commit', request);
/** The statement's account and its transactions, saved together or not at all. */
export const createFromImport = (request: ImportRequest & { accountName: string }) =>
  api<{ added: number; skipped: number; accountId: string; alreadyIn?: string }>('import/create', request);

/** Each big category's spending per month, oldest first; null for a month with no data, or a payment with no rate. */
export type SpendingMonths = {
  currency: string;
  months: string[];
  /** The last month is only so far. */
  partial: boolean;
  categories: { name: string; values: (number | null)[]; total: number | null; other?: boolean }[];
  /** Payments in these months with no exchange rate to `currency`. */
  unconverted: number;
};
export const getSpendingMonths = (query: { accountId?: string; currency: string }) =>
  api<SpendingMonths>('spending/months', query);
/** Where the period's spending went, as sources placed it: by country and by point, in `currency`. */
export type SpendingPlaces = {
  from: string;
  to: string;
  currency: string;
  /** All spending in the period (null when a payment has no exchange rate), and the part a source said where. */
  total: number | null;
  placed: number;
  /** Payments left out of the places, as no exchange rate converts them. */
  unconverted: number;
  countries: { country: string; amount: number }[];
  points: { lat: number; lon: number; city: string | null; country: string | null; amount: number; count: number }[];
};
export const getSpendingPlaces = (query: { accountId?: string; currency: string; from: string; to: string }) =>
  api<SpendingPlaces>('spending/places', query);
export const addCategoryRule = (match: string, category: string) =>
  api<{ updated: number }>('categories/rule', { match, category });

export type HandAccount = { id: string; name: string; kind: string; currency: string };
export const getHandAccounts = () => api<{ accounts: HandAccount[] }>('transactions/hand-accounts', {});
export const addPayment = (payment: {
  accountId: string;
  date: string;
  amount: string;
  kind: 'Expense' | 'Income';
  description: string;
  category?: string;
  note?: string;
}) => api<{ id: string; alike: number }>('transactions/add', payment);
/** Correct a payment added by hand; its category, tags and note stay. */
export const changePayment = (payment: {
  id: string;
  accountId: string;
  date: string;
  amount: string;
  kind: 'Expense' | 'Income';
  description: string;
}) => api<{ saved: true }>('transactions/change', payment);
export const removePayment = (id: string) => api<{ removed: true }>('transactions/remove', { id });
export type ReceiptStatus = {
  enabled: boolean;
  available: boolean;
  provider: { id: string; name: string; key: string; host: string | null; local: boolean } | null;
  left: number;
};
export const getReceipts = () => api<ReceiptStatus>('receipts', {});
export const allowReceipts = (enabled: boolean, shown: string) =>
  api<ReceiptStatus>('receipts/allow', { enabled, shown });
export const readReceipt = (image: string) =>
  api<{ merchant: string | null; date: string | null; total: string | null; currency: string | null }>(
    'receipts/read',
    { image },
  );
