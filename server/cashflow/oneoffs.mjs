// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Payments big enough to outweigh everything else: several months of the person's usual spending, repeating amounts
// and salary aside. Nothing changes until a person decides.
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, settled } from '../../shared/core/domain.mjs';

const MONTHS_OF_SPENDING = 3;
const SIMILAR = 0.35; // amounts this close count as the same bill
const REPEATS = 3;
/** The upper of the two middle values for an even count, not their mean; 0 for none. */
const upperMedian = list => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};
/** The first place in an ordered list where `test` holds, which it then does for every later one. */
const lowest = (list, test) => {
  let [from, to] = [0, list.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (test(list[middle])) to = middle;
    else from = middle + 1;
  }
  return from;
};
const nameOf = t => (t.counterparty || t.description || '').toLowerCase().trim();

/** Transactions unusually large for this person, largest first, in the reporting currency. */
export function findOneOffs(all, accounts, { currency = 'EUR', rates = null } = {}) {
  const transactions = all.filter(settled); // a usual month, and a payment unusual against it, are settled ones
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const value = t => {
    try {
      return Number(reportMinor(t.amount, byId.get(t.accountId), { currency, rates })) / scale;
    } catch {
      return null;
    }
  };
  const months = new Map();
  for (const t of transactions) {
    if (t.kind !== 'Expense' || t.reviewed === 'oneoff' || !byId.has(t.accountId)) continue;
    const v = value(t);
    if (v !== null) months.set(t.date.slice(0, 7), (months.get(t.date.slice(0, 7)) ?? 0) + v);
  }
  const threshold = upperMedian([...months.values()]) * MONTHS_OF_SPENDING;
  if (!(threshold > 0)) return { threshold: 0, items: [] };
  const sameBill = new Map();
  for (const t of transactions) {
    const name = nameOf(t);
    if (!sameBill.has(name)) sameBill.set(name, []);
    sameBill.get(name).push(Number(t.amount));
  }
  for (const amounts of sameBill.values()) amounts.sort((a, b) => a - b);
  const repeats = t => {
    const amount = Number(t.amount);
    const amounts = sameBill.get(nameOf(t));
    // In order of size, so those alike stand together: the third one from the first alike tells.
    const first = lowest(amounts, a => amount - a <= amount * SIMILAR);
    const last = amounts[first + REPEATS - 1];
    return last !== undefined && last - amount <= amount * SIMILAR;
  };
  const items = transactions
    .filter(
      t =>
        (t.kind === 'Income' || t.kind === 'Expense') &&
        byId.has(t.accountId) &&
        t.category !== 'Salary' &&
        !t.refundOf,
    )
    .map(t => ({ t, value: value(t) }))
    .filter(({ t, value: v }) => v !== null && v >= threshold && !repeats(t))
    .sort((a, b) => b.value - a.value);
  return { threshold, items };
}

/** Ordinary months: what `kept` and "usual" should be based on. Totals still include one-offs. */
export const withoutOneOffs = transactions => transactions.filter(t => t.reviewed !== 'oneoff');
