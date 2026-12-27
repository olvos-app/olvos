// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which way a synced row runs: some banks sign a card's purchases as money in, so a card marked that way reads them
// reversed. The bank's signed amount stays in each row's evidence, so changing the mark re-reads past rows.
import { TRANSFER_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { UNNAMED } from '../connectors/enablebanking/index.mjs';

/** Whether this account's synced rows run the other way round. */
export const runsReversed = account => account?.kind === 'Debt' && account.purchasesAsCredits === true;

/** A source's signed amount on this account: whether it is money out, and its size. */
export function direction(signed, account) {
  const negative = String(signed).startsWith('-');
  return { out: negative !== runsReversed(account), amount: negative ? String(signed).slice(1) : String(signed) };
}

/** The kind a synced row has on this account: money out is spending, money into a card or loan is a repayment. */
export const kindFor = (out, account) => (out ? 'Expense' : account.kind === 'Debt' ? 'Transfer' : 'Income');

/** What a card's row is called when its bank sends no name: what it is, from which way it runs. */
export const CARD_NAMES = { Expense: 'Card purchase', Transfer: 'Card repayment' };
/** A name that only says the bank sent none (its own placeholder, or one of the card names above). */
export const unnamed = description => description === UNNAMED || Object.values(CARD_NAMES).includes(description);
/** A synced row's name on this account: on a card or loan, a row with no name from its bank is named by its kind. */
export const cardName = (description, kind, account) =>
  account?.kind === 'Debt' && unnamed(description) ? (CARD_NAMES[kind] ?? UNNAMED) : description;

/** The category a synced row starts from when its source sends none. */
export const startingCategory = kind => (kind === 'Transfer' ? 'Card repayment' : 'Uncategorized');

/**
 * The account's synced rows re-read with its current mark; only rows whose direction changes are returned. Statement
 * rows are left alone. Hand-chosen and source categories stay; others restart from the new kind.
 */
export function reorient(rows, account) {
  const changed = [];
  for (const t of rows) {
    if (
      t.accountId !== account.id ||
      typeof t.sourceEvidence?.amount !== 'string' ||
      t.sourceEvidence.origin === 'file'
    ) {
      continue;
    }
    const kind = kindFor(direction(t.sourceEvidence.amount, account).out, account);
    const base = t.originalKind ?? t.kind;
    if (base === kind) continue;
    // A category the source sent is about the purchase, whichever way it runs; the starting one only followed the kind.
    const sent = t.sourceCategory && t.sourceCategory !== startingCategory(base) ? t.sourceCategory : null;
    const next = {
      ...t,
      kind,
      description: cardName(t.description, kind, account),
      category: sent ?? startingCategory(kind),
    };
    delete next.originalKind;
    if (sent) next.sourceCategory = sent;
    else delete next.sourceCategory;
    if (t.categoryManual) {
      next.category = t.category;
      if (TRANSFER_CATEGORIES.has(t.category) && kind !== 'Transfer') {
        next.kind = t.category === 'Investing' && kind === 'Expense' ? 'Contribution' : 'Transfer';
        next.originalKind = kind;
      }
    }
    // A split shares out spending: a row that is now a transfer has none to share.
    if (next.kind !== 'Expense') delete next.splits;
    changed.push(next);
  }
  return changed;
}
