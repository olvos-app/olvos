// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Workspace types shared by the app (the server validates the same shapes in shared/core/domain.mjs).
export type Account = {
  id: string;
  name: string;
  institution: string;
  kind: string;
  currency: string;
  amount: string;
  fx: string;
  asOf: string;
  fxDate: string;
  fxProvider?: string;
  /** What its source says it is, when it says: a bank tells a card from a loan (both are owed). */
  type?: 'checking' | 'savings' | 'credit_card' | 'brokerage' | 'crypto' | 'loan' | 'overdraft';
  costBasisMethod?: 'fifo' | 'lifo' | 'hifo' | 'average';
  loan?: {
    annualRate?: number;
    termMonths?: number;
    endDate?: string;
    startDate?: string;
    originalPrincipal?: string;
    frequency?: 'monthly' | 'weekly' | 'fortnightly' | 'quarterly' | 'annually';
    linkedAssetId?: string;
  };
  /** Year this money can first be reached, e.g. a pension: kept out of what's spendable until then. */
  lockedUntil?: number;
  /** The exact day it can be reached, when known (a term deposit's last day); always within `lockedUntil`'s year. */
  availableOn?: string;
  /** The account a credit card is repaid from, which wins over the one learned from past repayments. */
  paidFrom?: string;
  /** A card whose bank sends purchases as money arriving on it: its synced rows are read the other way round. */
  purchasesAsCredits?: true;
  /** What to keep on a cash account, in its currency: the cash forecast warns when it would hold less. */
  reserve?: string;
  /** A credit card's repayment day of the month, which wins over the day learned from past repayments. */
  repaymentDay?: number;
  /** A card's credit limit in its currency: credit that could be used, never money held. */
  creditLimit?: string;
  /** On an overdraft: the account it is on, which it is owned, hidden and closed with. */
  overdraftOf?: string;
  /** The category this account gives its spending that arrives from the bank with no merchant at all. */
  unnamedCategory?: string;
  /** Your percentage when you own part of this; totals count only that. In a household the server sets it from
   * `owners` for the viewer. */
  share?: number;
  /** In a household: who owns it, as person id → percent (shared/core/ownership.mjs). Absent: the admin's, at `share`. */
  owners?: Record<string, number>;
  /** Hidden: kept, but out of totals, lists and history. Archived: closed on `archivedOn`, in history before it. */
  status?: 'hidden' | 'archived';
  archivedOn?: string;
  /** Hand-valued assets: what it was worth on past dates, oldest first. */
  valuations?: { date: string; amount: string }[];
  /** No statement has said its balance (only movements, or one it can't hold): the amount is a placeholder of zero,
   * shown as unknown and left out of totals, which then say they are incomplete. */
  balanceUnknown?: true;
  /** Each day its balance became unknown, oldest first; each lasts until a later known value. */
  unknownFrom?: string[];
  /** The institution's logo (https image URL), when the source knows it. */
  logo?: string;
  /**
   * Statement-based sources: `atCost` when some holdings have no market price (valued at what was paid);
   * `pricedAt` is the date of the oldest market price used.
   */
  source?: {
    providerId: string;
    connectionId: string;
    externalAccountId: string;
    asOf: string;
    syncedAt?: string;
    atCost?: boolean;
    pricedAt?: string;
    /** What a value rebuilt from history rests on, by date: oldest market price, typed price, buy at cost. */
    quotedAt?: string;
    typedAt?: string;
    costSince?: string;
  };
};
// Transactions live server-side (paged via /api/transactions); the workspace carries a count.
export type Workspace = { version: 1; demo: boolean; accounts: Account[]; transactionCount?: number };

/** Set by Vite from package.json. */
declare global {
  const APP_VERSION: string;
  /** The repository's web address, without a trailing slash. */
  const APP_REPOSITORY: string;
}
