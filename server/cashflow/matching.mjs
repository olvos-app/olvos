// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Suggested transfers and refunds, strict on purpose because a wrong match hides real money (a friend paying back
// isn't a refund). Nothing changes until a person confirms it.
import { refundText } from '../../shared/cashflow/categories.mjs';
import { currencies, minor } from '../../shared/core/domain.mjs';
import { daysBetween } from '../../shared/core/period.mjs';
import { merchantWords } from './merchants.mjs';

const TRANSFER_DAYS = 3;
const textOf = t => `${t.counterparty ?? ''} ${t.description ?? ''}`;
const REFUND_DAYS = 60;
const days = (a, b) => Math.abs(daysBetween(a, b));
const words = t => new Set(merchantWords(t.counterparty || t.description).filter(w => w.length >= 3));
export const matchKey = (type, a, b) => `${type}:${a}:${b}`;

/**
 * Money leaving one account and the same amount reaching another within a few days, each used once. A repayment's bank
 * side with no category pairs too, or it would count as spending on top of the purchases it pays for; a purchase with
 * a category never does.
 */
export function findTransfers(transactions, accounts) {
  const currency = new Map(accounts.map(a => [a.id, a.currency]));
  const debt = new Set(accounts.filter(a => a.kind === 'Debt').map(a => a.id));
  const key = t => {
    const code = currency.get(t.accountId);
    try {
      return `${minor(t.amount, currencies[code])}:${code}`;
    } catch {
      return null;
    }
  };
  const bankTransfers = transactions.filter(t => t.kind === 'Transfer' && !debt.has(t.accountId) && !t.pending);
  const answered = t => bankTransfers.some(b => key(b) === key(t) && days(b.date, t.date) <= TRANSFER_DAYS);
  const incoming = new Map();
  for (const t of transactions) {
    // Money back onto a card from a shop says so; that's a refund, not a repayment.
    const repaid = t.kind === 'Transfer' && debt.has(t.accountId) && !t.linkedTo && !refundText(textOf(t));
    if ((t.kind !== 'Income' && !repaid) || t.categoryManual || t.pending) continue;
    if (repaid && answered(t)) continue;
    const k = key(t);
    if (k) incoming.set(k, [...(incoming.get(k) ?? []), t]);
  }
  const used = new Set();
  const pairs = [];
  for (const out of transactions) {
    if (out.kind !== 'Expense' || out.categoryManual || out.pending) continue;
    const bankSide = !debt.has(out.accountId) && (!out.category || out.category === 'Uncategorized');
    const match = (incoming.get(key(out)) ?? [])
      .filter(t => t.accountId !== out.accountId && !used.has(t.id) && days(t.date, out.date) <= TRANSFER_DAYS)
      .filter(t => t.kind === 'Income' || bankSide)
      .sort((a, b) => days(a.date, out.date) - days(b.date, out.date))[0];
    if (!match) continue;
    used.add(match.id);
    pairs.push({ type: 'transfer', out, in: match });
  }
  return pairs;
}

/**
 * Money back into the same account, for the same amount, from the same merchant, soon after a purchase. `repaid` holds
 * the purchases money already came back for, in full or in part: they answer for no other.
 */
export function findRefunds(transactions, repaid = new Set()) {
  const pairs = [];
  const purchases = transactions.filter(t => t.kind === 'Expense' && !t.pending && t.category !== 'Payments to people');
  // By account and amount first, so a long history isn't gone through again for every payment that came in.
  const wordsOf = new Map();
  const named = t => {
    if (!wordsOf.has(t)) wordsOf.set(t, words(t));
    return wordsOf.get(t);
  };
  // '40' and '40.00' are the same money.
  const keyOf = t => `${t.accountId}\n${minor(t.amount, 12)}`;
  const byAmount = Map.groupBy(purchases, keyOf);
  const used = new Set(repaid);
  for (const back of transactions) {
    if (back.kind !== 'Income' || back.refundOf || back.categoryManual || back.pending || back.category === 'Salary') {
      continue;
    }
    const candidates = byAmount.get(keyOf(back));
    if (!candidates) continue;
    const names = named(back);
    const match = candidates
      .filter(o => !used.has(o.id) && o.date <= back.date && days(o.date, back.date) <= REFUND_DAYS)
      .filter(o => [...named(o)].some(w => names.has(w)))
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!match) continue;
    used.add(match.id);
    pairs.push({ type: 'refund', out: match, in: back });
  }
  return pairs;
}
