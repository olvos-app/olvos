// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Combines per-source investment insights into one portfolio, in the reporting currency.
import '../i18n/text/investments';

import { missingFromTotal as missing, portfoliosAcross, realizedAcross } from '../../shared/accounts/combined.mjs';
import { owned } from '../../shared/core/domain.mjs';
import { quantityAtShare, quantitySum } from '../../shared/investments/exposure.mjs';
import { i18n } from '../i18n';
import type { Account } from '../types';
import type { AccountInsights, InstrumentFacts, Provided } from './api';
import { continued, type Convert } from './model';

export type Holding = {
  key: string;
  symbol: string | null;
  name: string;
  /** Normalised class (shared/investments/assets.mjs), e.g. Stock, ETF, Crypto. */
  assetClass: string;
  isin: string | null;
  exchange: string | null;
  /** Unknown when any part has no value today: a gain the source didn't give, or no rate. */
  value: number | null;
  /** Unknown when any part's cost has no rate to the reporting currency. */
  invested: number | null;
  pnl: number | null;
  positions: number;
  sources: Account[];
  portfolios: string[];
  strategies: string[];
  listings?: { key: string; symbol: string; exchange: string | null; currency: string | null }[];
  identityConfidence?: string;
  metadataKeys?: string[];
  /** The funds it is, for overlap: as listed, or its own once corrected for one position. */
  fundKeys?: string[];
  /** Each source's own position, for facts that apply there alone. */
  scopes?: { key: string; label: string; overridden: boolean; provided?: Provided | null }[];
  factsScoped?: boolean;
  provided?: Provided | null;
  quantity?: string | null;
  facts?: InstrumentFacts | null;
  factsFrom?: 'you' | 'provider' | null;
  /** Some of it stands in at what was paid: no price since the buy. */
  atCost?: boolean;
  /** All of it does: its value is only what was paid. */
  costOnly?: boolean;
  /** The oldest buy standing in for a price. */
  costSince?: string;
};

export type Portfolio = {
  key: string;
  name: string;
  /** What an account holds beyond its positions: cash, or a part that couldn't be valued. */
  rest?: 'cash' | 'not-valued' | null;
  source: Account;
  copied: boolean;
  /** A copied investor's public profile picture, kept by the server's logo cache. */
  avatar?: string | null;
  /** Unknown when the source can't say, or with no exchange rate. */
  value: number | null;
  invested: number | null;
  pnl: number | null;
  positions: number;
};

type Lookup = (account: Account) => AccountInsights | null;

/**
 * How many of these accounts' parts have no known value in the reporting currency: an account with no rate, a holding
 * or the cash inside a portfolio with no rate, or a position the server couldn't value (no rate, no price). A mix
 * missing any of them can't say weights, a rebalance or where a plan takes it.
 */
export function unvaluedParts(accounts: Account[], insightsFor: Lookup, convert: Convert): number {
  let count = 0;
  for (const account of accounts) {
    if (account.share === 0) continue; // nothing of it is yours, so nothing of it is in the mix
    const insights = insightsFor(account);
    // Positions the server couldn't value count even when none was left to list: a known balance doesn't say what
    // the account holds.
    count += insights?.unvalued ?? 0;
    if (!insights?.holdings.length) {
      if (!insights?.unvalued && convert(owned(account), account.currency) === null) count += 1;
      continue;
    }
    // A holding with no value is already in `unvalued`; one with a value can still lack a rate.
    for (const h of insights.holdings) {
      if (h.value !== null && convert(owned(account, h.value), insights.currency) === null) count += 1;
    }
    for (const p of insights.portfolios) {
      if (p.cash && Number(p.cash) !== 0 && convert(owned(account, p.cash), insights.currency) === null) count += 1;
    }
  }
  return count;
}

/**
 * Why parts of the investments can't be valued, by name: holdings standing in at what was paid (no price since the
 * buy), holdings whose value isn't known, and accounts with no exchange rate. The same parts unvaluedParts counts.
 */
export function unvaluedReasons(
  accounts: Account[],
  insightsFor: Lookup,
  convert: Convert,
): { atCost: { key: string; name: string }[]; noValue: string[]; noRate: string[] } {
  const atCost = new Map<string, string>();
  const noValue = new Set<string>();
  const noRate = new Set<string>();
  for (const account of accounts) {
    if (account.share === 0) continue;
    const insights = insightsFor(account);
    if (!insights?.holdings.length) {
      if (insights?.unvalued) noValue.add(account.name);
      else if (convert(owned(account), account.currency) === null) noRate.add(account.name);
      continue;
    }
    for (const h of insights.holdings) {
      // Each cause on its own: a buy price and a missing rate can both hold for one holding, and both are said.
      if (h.value === null) {
        noValue.add(h.symbol || h.name);
        continue;
      }
      if (h.atCost) atCost.set(h.key, h.symbol || h.name);
      if (convert(owned(account, h.value), insights.currency) === null) noRate.add(account.name);
    }
    for (const p of insights.portfolios) {
      if (p.cash && Number(p.cash) !== 0 && convert(owned(account, p.cash), insights.currency) === null) {
        noRate.add(account.name);
      }
    }
  }
  return { atCost: [...atCost].map(([key, name]) => ({ key, name })), noValue: [...noValue], noRate: [...noRate] };
}

/** Same instrument across sources merges into one row; manual accounts are one row each. */
export function combinedHoldings(accounts: Account[], insightsFor: Lookup, convert: Convert): Holding[] {
  const rows = new Map<string, Holding>();
  for (const account of accounts) {
    const insights = insightsFor(account);
    if (!insights?.holdings.length) {
      // With no rate it is still held: listed with an unknown value, never dropped.
      const value = convert(owned(account), account.currency);
      rows.set(`account:${account.id}`, {
        key: `account:${account.id}`,
        symbol: null,
        name: account.name,
        assetClass:
          account.kind === 'Crypto'
            ? 'Crypto'
            : account.kind === 'Metals'
              ? 'Metal'
              : account.kind === 'Cash'
                ? 'Cash'
                : 'Other',
        isin: null,
        exchange: null,
        value,
        invested: value,
        pnl: null,
        positions: 0,
        sources: [account],
        portfolios: [],
        strategies: [],
      });
      continue;
    }
    for (const h of insights.holdings) {
      // Kept with its identity when its cost or value isn't known (no rate, no price), so it is listed and never
      // counted as nothing; one unknown part leaves the combined row unknown.
      const invested = h.invested === null ? null : convert(owned(account, h.invested), insights.currency);
      const value = h.value === null ? null : convert(owned(account, h.value), insights.currency);
      const pnl = h.pnl === null || invested === null ? null : convert(owned(account, h.pnl), insights.currency);
      const row = rows.get(h.key) || {
        key: h.key,
        symbol: h.symbol,
        name: h.name,
        assetClass: account.kind === 'Crypto' ? 'Crypto' : h.assetClass,
        isin: h.isin,
        exchange: h.exchange,
        listings: [],
        identityConfidence: h.identityConfidence,
        metadataKeys: [],
        fundKeys: [],
        scopes: [],
        provided: h.provided,
        quantity: '0',
        facts: h.facts,
        factsFrom: h.factsFrom,
        value: 0,
        invested: 0,
        pnl: 0,
        positions: 0,
        sources: [],
        portfolios: [],
        strategies: [],
      };
      for (const listing of h.listings || []) {
        if (!row.listings?.some(l => l.key === listing.key)) row.listings?.push(listing);
      }
      const mineOverTheirs = h.factsFrom === 'you' && row.factsFrom === 'provider';
      const sameKind = (h.factsFrom ?? 'you') === (row.factsFrom ?? 'you');
      if (h.facts && (!row.facts || mineOverTheirs || (sameKind && h.facts.asOf > row.facts.asOf))) {
        row.facts = h.facts;
        row.factsFrom = h.factsFrom;
        row.name = h.name; // the name that came with the facts chosen
      }
      row.factsScoped ||= h.factsScoped;
      for (const scope of h.scopes || []) {
        if (!row.scopes?.some(s => s.key === scope.key)) {
          row.scopes?.push({ ...scope, label: `${account.name}, ${scope.label}` });
        }
      }
      row.quantity = quantitySum([row.quantity, quantityAtShare(h.quantity, account.share)]);
      for (const key of h.metadataKeys || [h.key]) if (!row.metadataKeys?.includes(key)) row.metadataKeys?.push(key);
      for (const key of h.fundKeys || h.metadataKeys || [h.key]) {
        if (!row.fundKeys?.includes(key)) row.fundKeys?.push(key);
      }
      row.value = row.value === null || value === null ? null : row.value + value;
      row.invested = row.invested === null || invested === null ? null : row.invested + invested;
      row.pnl = row.pnl === null || pnl === null ? null : row.pnl + pnl;
      row.positions += h.positions;
      if (h.atCost) row.atCost = true;
      // Whole only while every part is: one priced source beside one at its buy makes the row "includes".
      row.costOnly = (row.costOnly ?? true) && h.costOnly === true;
      if (h.costSince && (!row.costSince || h.costSince < row.costSince)) row.costSince = h.costSince;
      if (!row.sources.includes(account)) row.sources.push(account);
      for (const strategy of h.strategies || []) if (!row.strategies.includes(strategy)) row.strategies.push(strategy);
      for (const p of h.portfolios) if (!row.portfolios.includes(p)) row.portfolios.push(p);
      rows.set(h.key, row);
    }
  }
  return [...rows.values()].sort(byValue);
}

/** A holding whose value today is known. */
export const isValued = <T extends { value: number | null }>(h: T): h is T & { value: number } => h.value !== null;

/** Largest first, unknown values last. */
export const byValue = (a: { value: number | null }, b: { value: number | null }) =>
  Number(a.value === null) - Number(b.value === null) || (b.value ?? 0) - (a.value ?? 0);

/** A portfolio's own name in the reader's language: only a copied investor's and an account's come from the data. */
export function portfolioName(p: Pick<Portfolio, 'name' | 'rest' | 'copied' | 'positions'>) {
  if (p.rest) return i18n.t(p.rest === 'cash' ? 'investments:portfolios.cash' : 'investments:portfolios.unvalued');
  return !p.copied && p.positions ? i18n.t('investments:portfolios.direct') : p.name;
}

/** The same for charts and lists; with several sources, the source makes it unambiguous. */
export function portfolioLabel(p: Portfolio, multiSource: boolean) {
  const name = portfolioName(p);
  if (!multiSource) return name;
  if (!p.copied && p.positions) return p.source.name;
  return name.includes(p.source.name) ? name : `${name}, ${p.source.name}`;
}

/** Portfolios (direct, each copied investor, cash) across sources, at the share owned. */
export const combinedPortfolios = (accounts: Account[], insightsFor: Lookup, convert: Convert) =>
  portfoliosAcross(accounts, insightsFor, convert) as Portfolio[];

/** The portfolios a total of the known ones is missing, for its note. */
export const missingFromTotal = (portfolios: Portfolio[]) => missing(portfolios) as Portfolio[];

export type Realized = { name: string; pnl: number | null; trades: number; unknown: number; winRate: number };

/** Realized gains at the share owned. `unknown` counts closed trades left out of `pnl`. */
export const combinedRealized = (accounts: Account[], insightsFor: Lookup, convert: Convert) =>
  realizedAcross(accounts, insightsFor, convert) as Realized[];

/** "3 closed positions, 1 unknown gain": trades without a known gain are named, not hidden in the total. */
export function closedHint(realized: Realized[]) {
  const closed = i18n.t('counts.closedPositions', { count: realized.reduce((s, r) => s + r.trades, 0) });
  const unknown = realized.reduce((s, r) => s + r.unknown, 0);
  return unknown ? `${closed}, ${continued(i18n.t('counts.unknownGains', { count: unknown }))}` : closed;
}

export const pnlPercent = (pnl: number | null, invested: number | null) =>
  pnl === null || invested === null || invested <= 0 ? null : (pnl / invested) * 100;
