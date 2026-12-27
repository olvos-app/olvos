// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a usual month brings in and spends, the one rule Cash flow and Overview both compare a month with.
import { localDate } from '../../shared/core/period.mjs';
import { type CashflowMonth, getCashflowMonths, peek } from '../lib/api';
import { useData } from './data';
import { usePreferences } from './preferences';
import { useRead } from './useRead';

/**
 * For a finished month, the average of the three before it; null for a running month or any other period, which has
 * nothing fair to compare with.
 */
export function useUsualMonth(period: { start: string; end: string }, accountId?: string) {
  const { currency } = usePreferences();
  const { workspace, revision } = useData();
  const month = period.start.slice(0, 7);
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0);
  const lastDay = `${month}-${String(last.getDate()).padStart(2, '0')}`;
  const today = localDate();
  const whole = period.start === `${month}-01` && period.end === lastDay && lastDay < today;
  const query = { accountId, currency, months: 36 };
  const usualOf = (rows: CashflowMonth[]) => {
    // A month whose figures are unknown (a payment no rate converts) is left out, never read as smaller.
    const before = rows
      .flatMap(r =>
        r.month < month && r.income !== null && r.spending !== null && (r.income || r.spending)
          ? [{ month: r.month, income: r.income, spending: r.spending }]
          : [],
      )
      .slice(-3);
    if (!before.length) return null;
    return {
      income: before.reduce((s, r) => s + r.income, 0) / before.length,
      spending: before.reduce((s, r) => s + r.spending, 0) / before.length,
      // The months averaged, so explaining a figure can say what each account usually is.
      months: before.map(r => r.month),
    };
  };
  return useRead(
    () => (whole ? getCashflowMonths(query).then(usualOf) : Promise.resolve(null)),
    [whole, month, accountId, currency],
    () => {
      const kept = whole ? peek<CashflowMonth[]>('cashflow/months', query) : undefined;
      return kept ? usualOf(kept) : null;
    },
    [Boolean(workspace), revision],
  ).data;
}
