// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Savings rate by month and its trend, and the usual month, from usual income and spending so one-offs don't swing it.

/**
 * Each month's kept amount and savings rate (null without income), oldest first, from the first month with money. A
 * month whose figures are unknown (a payment no rate converts) stays in, with its figures null.
 * @param {{ month: string, usualIncome: number | null, usualSpending: number | null }[]} months
 * @returns {{ month: string, income: number | null, spending: number | null, kept: number | null, rate: number | null }[]}
 */
export function savingsMonths(months) {
  // An unknown month (null) had payments, so the chart starts there and shows it as a gap.
  const first = months.findIndex(m => m.usualIncome !== 0 || m.usualSpending !== 0);
  return (first < 0 ? [] : months.slice(first)).map(m => {
    if (m.usualIncome === null || m.usualSpending === null) {
      return { month: m.month, income: null, spending: null, kept: null, rate: null };
    }
    const kept = m.usualIncome - m.usualSpending;
    return {
      month: m.month,
      income: m.usualIncome,
      spending: m.usualSpending,
      kept,
      rate: m.usualIncome > 0 ? (kept / m.usualIncome) * 100 : null,
    };
  });
}

/**
 * Averages and direction over the last months: the rate of the totals, months saved, the current streak, the trend.
 * Unknown months are left out of the sums, and a streak ends at one, since it can't be said they saved.
 */
export function savingsSummary(rows, window = 12) {
  const recent = rows.slice(-window).filter(r => r.kept !== null);
  const income = recent.reduce((s, r) => s + r.income, 0);
  const kept = recent.reduce((s, r) => s + r.kept, 0);
  let streak = 0;
  for (let i = rows.length - 1; i >= 0 && (rows[i].kept ?? 0) > 0; i--) streak++;
  const rateOf = all => {
    const list = all.filter(r => r.kept !== null);
    const total = list.reduce((s, r) => s + r.income, 0);
    return total > 0 ? (list.reduce((s, r) => s + r.kept, 0) / total) * 100 : null;
  };
  const last = rateOf(rows.slice(-3));
  const before = rows.length >= 6 ? rateOf(rows.slice(-6, -3)) : null;
  return {
    months: recent.length,
    rate: income > 0 ? (kept / income) * 100 : null,
    saved: recent.filter(r => r.kept > 0).length,
    streak,
    // Change in percentage points between the last three months and the three before.
    trend: last !== null && before !== null ? last - before : null,
  };
}

/**
 * What comes in, is kept and is spent in a usual month: finished months with figures, else the current one for kept and
 * spent.
 * @param {{ month: string, usualIncome: number | null, usualSpending: number | null }[]} months
 * @param {string} thisMonth
 * @returns {{ income: number | null, kept: number | null, spent: number | null }}
 */
export function usualMonth(months, thisMonth) {
  const used = months.filter(
    m => m.usualIncome !== null && m.usualSpending !== null && (m.usualIncome || m.usualSpending),
  );
  const mean = (rows, pick) => rows.reduce((s, m) => s + pick(m), 0) / rows.length;
  const over = used.filter(m => m.month < thisMonth);
  const income = over.length ? mean(over, m => m.usualIncome) : 0;
  // The month under way would pull every average down early in the month: it counts only when it is all there is.
  // Earlier months that are unknown are not nothing, so then the usual month is unknown too.
  const unknownBefore = months.some(m => m.month < thisMonth && (m.usualIncome === null || m.usualSpending === null));
  if (!used.length || (!over.length && unknownBefore)) return { income: null, kept: null, spent: null };
  const whole = over.length ? over : used;
  return {
    income: income > 0 ? income : null,
    kept: Math.max(
      0,
      mean(whole, m => m.usualIncome - m.usualSpending),
    ),
    spent: mean(whole, m => m.usualSpending),
  };
}
