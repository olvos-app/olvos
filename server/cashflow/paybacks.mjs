// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money you expect back (a shared dinner, a work expense, a return): what was expected, what came back, what is left.
import { currencies, dateValid, minor, settled, toAmount } from '../../shared/core/domain.mjs';
import { fail } from '../lib/errors.mjs';

/** A purchase's expected pay-back as sent from its details: null clears it; amounts are the purchase's currency. */
export function cleanExpectBack(input, purchase, currency) {
  if (input === null) return null;
  if (purchase.kind !== 'Expense') throw fail('Only money that went out can be expected back.');
  // A pending row is replaced by its booked one at the next sync, which would lose the expectation.
  if (purchase.pending) throw fail('Mark it once the purchase has booked.');
  const places = currencies[currency] ?? 2;
  let amount;
  try {
    amount = minor(String(input?.amount ?? ''), places);
  } catch {
    throw fail('Enter the amount you expect back.');
  }
  if (amount <= 0n) throw fail('Enter the amount you expect back.');
  if (amount > minor(purchase.amount, places)) throw fail('You can expect back at most what the purchase cost.');
  const by = String(input?.by ?? '');
  if (by && !dateValid(by)) throw fail('Choose a valid date to expect it by.');
  if (by && by < purchase.date) throw fail('Expect it back on or after the purchase.');
  return { amount: toAmount(amount, places), ...(by ? { by } : {}) };
}

/**
 * Every purchase expected back that isn't back in full yet, in the accounts given: booked money paid back counts,
 * pending money in is shown beside it. A purchase whose day has passed is late. Totals are per currency, never
 * converted. `paidBack` holds the rows that pay purchases back, also from accounts the viewer doesn't see, so money
 * back into someone else's account still settles a purchase (only the sums are shown).
 */
export function owedBack(transactions, accounts, today, paidBack = transactions) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const back = new Map();
  for (const t of paidBack) {
    if (!t.refundOf) continue;
    const entry = back.get(t.refundOf) ?? { booked: [], pending: [] };
    (settled(t) ? entry.booked : entry.pending).push(t);
    back.set(t.refundOf, entry);
  }
  const items = [];
  const totals = new Map();
  for (const t of transactions) {
    const account = byId.get(t.accountId);
    // Only purchases: one later matched as a transfer or moved to investing is no longer owed.
    if (!t.expectBack || !account || t.kind !== 'Expense') continue;
    const places = currencies[account.currency] ?? 2;
    const sum = rows => rows.reduce((total, row) => total + minor(row.amount, places), 0n);
    const expected = minor(t.expectBack.amount, places);
    const received = sum(back.get(t.id)?.booked ?? []);
    const left = expected - received;
    if (left <= 0n) continue;
    const pending = sum(back.get(t.id)?.pending ?? []);
    items.push({
      id: t.id,
      date: t.date,
      description: t.description,
      account: account.name,
      currency: account.currency,
      expected: toAmount(expected, places),
      received: toAmount(received, places),
      pending: toAmount(pending, places),
      left: toAmount(left, places),
      by: t.expectBack.by ?? null,
      late: Boolean(t.expectBack.by && t.expectBack.by < today),
    });
    totals.set(account.currency, (totals.get(account.currency) ?? 0n) + left);
  }
  items.sort(
    (a, b) =>
      Number(b.late) - Number(a.late) || (a.by ?? '9999').localeCompare(b.by ?? '9999') || b.date.localeCompare(a.date),
  );
  return {
    items,
    totals: [...totals].map(([currency, left]) => ({ currency, left: toAmount(left, currencies[currency] ?? 2) })),
  };
}
