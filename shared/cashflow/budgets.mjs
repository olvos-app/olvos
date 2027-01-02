// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exact budget carry chains, gated by complete monthly spending coverage.
import { counts } from '../accounts/accountstatus.mjs';
import { reportParts, spendingParts } from '../core/domain.mjs';
import { addDays, periodRange, shiftMonth } from '../core/period.mjs';

const MAX_MONTHS = 600;

/** Carry in integer minor units. Absent and null months are unknown, not zero spending. */
export function budgetCarry(base, spending, month, rolloverFrom) {
  if (month <= rolloverFrom) return 0n;
  const first = [...spending.keys()]
    .sort()
    .find(date => date >= rolloverFrom && date <= month && spending.get(date) !== null);
  if (!first) return null;
  let carry = 0n;
  for (let date = first; date < month; date = shiftMonth(date, 1)) {
    const spent = spending.get(date);
    if (spent === null || spent === undefined) return null;
    carry += base - spent;
  }
  return carry;
}

/** Complete monthly spending, in the budget currency, including refunds and excluding flexible-mode bills. */
export function rolloverSpending(
  transactions,
  accounts,
  { currency, rates, category, billIds = new Set(), coverage, from, month, today },
) {
  const relevant = accounts.filter(
    account =>
      ['Cash', 'Debt'].includes(account.kind) ||
      transactions.some(row => row.accountId === account.id && (row.kind === 'Expense' || row.refundOf)),
  );
  const byId = new Map(accounts.map(account => [account.id, account]));
  const spending = new Map();
  // A month not over yet isn't complete, nor is any after it; and no carry goes back further than this.
  const now = today.slice(0, 7);
  const first = [from, shiftMonth(now, -MAX_MONTHS)].sort().at(-1);
  for (let date = first; date <= month && date <= now; date = shiftMonth(date, 1)) {
    const { start, end } = periodRange('month', `${date}-01`);
    // Every account counting that month must be complete (a closed one up to the day before closing).
    const open = relevant.filter(account => counts(account, start));
    const complete =
      open.length > 0 &&
      end < today &&
      open.every(account => {
        const until =
          account.status === 'archived' && account.archivedOn <= end ? addDays(account.archivedOn, -1) : end;
        const periods = [...(coverage?.get(account.id) ?? [])].sort((a, b) => a.from.localeCompare(b.from));
        let through = start;
        for (const period of periods) {
          if (period.from > through) break;
          if (period.to >= until) return true;
          if (period.to >= through) {
            through = addDays(period.to, 1);
          }
        }
        return false;
      });
    if (date < month || complete) spending.set(date, complete ? 0n : null);
  }
  for (const row of transactions) {
    const date = row.date.slice(0, 7);
    if (
      !spending.has(date) ||
      spending.get(date) === null ||
      (row.kind !== 'Expense' && !row.refundOf) ||
      billIds.has(row.id)
    ) {
      continue;
    }
    if (category && !spendingParts(row).some(part => part.category === category)) continue;
    try {
      const account = byId.get(row.accountId);
      if (!account || row.pending) throw Error('Incomplete spending');
      for (const part of reportParts(row, account, { currency, rates })) {
        if (category && part.category !== category) continue;
        spending.set(date, spending.get(date) + (row.refundOf ? -part.value : part.value));
      }
    } catch {
      spending.set(date, null);
    }
  }
  return spending;
}
