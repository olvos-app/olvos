// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports and exports.
import { api } from './client';
import type { LogoIdentity } from './investments';

export type TaxMetric =
  | 'gains'
  | 'losses'
  | 'net'
  | 'dividends'
  | 'interest'
  | 'income'
  | 'withheld'
  | 'fees'
  | 'shortGains'
  | 'shortLosses'
  | 'longGains'
  | 'longLosses';
export type TaxFigures = Record<TaxMetric, string | null> & { known: Record<TaxMetric, string> };
export type TaxSettings = { yearStart: string; holdingDays: number | null };
export type TaxReport = TaxSettings & {
  year: number;
  years: number[];
  yearFrom: string;
  yearTo: string;
  currency: string;
  total: TaxFigures;
  /** Names of accounts kept by hand whose entered figures are in the totals. */
  entered: string[];
  /** `share`: your ownership percentage when it isn't the whole account; figures are already your share. */
  accounts: {
    accountId: string;
    name: string;
    currency: string;
    method: string;
    share: number | null;
    /** Kept by hand: its figures are what was entered, which nothing can check as complete. */
    entered: boolean;
    /** Something in this year counts for it. */
    active: boolean;
    summary: TaxFigures;
    reporting: TaxFigures;
  }[];
  disposals: {
    accountId: string;
    account: string;
    currency: string;
    symbol: string;
    logo?: LogoIdentity;
    method: string;
    date: string;
    acquired: string;
    quantity: string;
    holdingPeriodDays: number;
    period: 'short' | 'long' | 'shortSale' | null;
    optionEvent?: 'expiry' | 'exercise' | 'assignment';
    /** Shares from a merger that also paid cash: listed, not counted, as their cost split depends on the country. */
    basisPending?: boolean;
    costBasis: string;
    proceeds: string;
    realisedGain: string;
    reporting: { costBasis: string | null; proceeds: string | null; realisedGain: string | null };
  }[];
  income: {
    accountId: string;
    account: string;
    symbol: string | null;
    date: string;
    kind: string;
    currency: string;
    amount: string | null;
    reportingAmount: string | null;
  }[];
  unknowns: {
    accountId: string;
    account: string;
    symbol: string | null;
    date: string | null;
    fields: string[];
    reason: string;
  }[];
  /** Some sales use a broker's reported net profit as their gain. */
  brokerNet?: boolean;
};
export const getTaxReport = (input: { year?: number; currency: string }) => api<TaxReport>('reports/tax', input);
export const saveTaxSettings = (input: TaxSettings) => api<TaxSettings>('reports/tax/settings', input);
export const exportTaxReport = (input: { year: number; currency: string }) => api<{ csv: string }>('export/tax', input);

export const exportTransactions = (query: {
  from?: string;
  to?: string;
  accountId?: string;
  query?: string;
  category?: string;
}) => api<{ csv: string }>('export/transactions', query);
export const exportAll = () => api<unknown>('export/all', {});

export const PACK_PARTS = ['netWorth', 'accounts', 'debts', 'holdings', 'spending', 'bills', 'goals'] as const;
export type PackPart = (typeof PACK_PARTS)[number];
type PackLabel = { name: string } | { kind: string; n: number };
type PackAccount = {
  account: PackLabel;
  institution: string | null;
  kind: string;
  currency: string;
  balance: string | null;
  share: number;
  value: string | null;
};
/** A sharing pack: only the parts chosen, built from the same reads as the API, with what is unknown said. */
export type SharingPack = {
  made: string;
  from: string;
  to: string;
  currency: string;
  note: string;
  hideNames: boolean;
  parts: PackPart[];
  netWorth?: {
    amount: string | null;
    asOf: string;
    months: { month: string; amount: string | null; rebuilt: boolean }[];
  };
  accounts?: PackAccount[];
  debts?: PackAccount[];
  holdings?: {
    knownTotal: string | null;
    items: {
      account: PackLabel | null;
      name: string;
      symbol: string | null;
      assetClass: string;
      value: string | null;
      percent: number | null;
    }[];
  };
  spending?: { category: string; amount: string | null }[];
  bills?: {
    days: number;
    total: string | null;
    items: { name: string; date: string; amount: string; currency: string; value: string | null }[];
  };
  goals?: { name: string; currency: string; target: string; amount: string | null; status: string }[];
  unknown: string[];
};
export const buildPack = (choice: {
  parts: PackPart[];
  from: string;
  to: string;
  currency: string;
  hideNames: boolean;
  note: string;
}) => api<SharingPack>('export/pack', choice);

export type ReportChoice = {
  show: 'spending' | 'income' | 'net';
  by: 'category' | 'merchant' | 'account' | 'tag';
  over: 'total' | 'month' | 'quarter' | 'year';
};
export type SavedReport = ReportChoice & { id: string; name: string };
export type ReportResult = ReportChoice & {
  currency: string;
  columns: string[];
  /** Money in less money out is null, here as in the totals, where a payment was left out for want of an exchange rate. */
  rows: { name: string; total: number | null; cells: Record<string, number | null> }[];
  more: number;
  total: number | null;
  columnTotals: Record<string, number | null>;
  /** Pending money in the period, beside `total`; null when a row has no exchange rate. */
  pending?: number | null;
  /** Payments in the period left out because no exchange rate converts them. */
  unconverted?: number;
};
export type MoneyFlow = {
  currency: string;
  income: number;
  spending: number;
  total: number;
  left: { name: string; value: number; kept?: boolean; other?: boolean }[];
  right: { name: string; value: number; kept?: boolean; other?: boolean }[];
  /** Pending money in and out of the period, beside the figures; null when unknown. */
  pending?: { income: number | null; spending: number | null };
  /** Payments in the period left out because no exchange rate converts them. */
  unconverted?: number;
};
/** `kept` and its share are null when a payment was left out for want of an exchange rate. */
type YearSummary = { income: number; spending: number; kept: number | null; savingsRate: number | null };
export type YearReview = YearSummary & {
  year: string;
  years: string[];
  currency: string;
  running: boolean;
  previous: YearSummary | null;
  months: { month: string; income: number; spending: number }[];
  categories: { name: string; value: number }[];
  merchants: { name: string; value: number }[];
  biggestMonth: { month: string; value: number } | null;
  biggestPayment: { description: string; date: string; value: number } | null;
  /** Pending money in and out of the year, beside the figures; null when unknown. */
  pending?: { income: number | null; spending: number | null };
  /** Payments in the year left out because no exchange rate converts them. */
  unconverted?: number;
};
export const getReport = (query: ReportChoice & { from: string; to: string; currency: string }) =>
  api<ReportResult>('reports/run', query);
export const getMoneyFlow = (query: { from: string; to: string; currency: string }) =>
  api<MoneyFlow>('reports/flow', query);
export const getYearReview = (query: { year: string; currency: string }) =>
  api<YearReview | null>('reports/year', query);
export const getSavedReports = () => api<SavedReport[]>('reports/saved', {});
export const saveReport = (report: ReportChoice & { name: string }) => api<SavedReport>('reports/save', report);
export const deleteReport = (id: string) => api<{ saved: boolean }>('reports/delete', { id });

export type MonthRow = {
  month: string;
  date: string;
  netWorth: number;
  saved: number | null;
  change: number | null;
  growth: number | null;
  percent: number | null;
  index: number;
  drawdown: number;
  rebuilt: boolean;
  running: boolean;
};
type NetWorthMonths = { rows: MonthRow[]; noRate?: string[] };
/**
 * The months, when their net worth counts every account. One left out for want of an exchange rate makes them partial:
 * set against today's total they would read as change, so these readers get none and fall back as they would.
 */
export const wholeMonths = (result: NetWorthMonths) => (result.noRate?.length ? [] : result.rows);
export const getNetWorthMonths = (currency: string) =>
  api<{ currency: string; rows: MonthRow[]; unknown: string[]; noRate?: string[] }>('reports/months', { currency });
