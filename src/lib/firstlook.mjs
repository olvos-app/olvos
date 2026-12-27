// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a person's first source can already show: whether there is only one, and the latest month it explains.
import { daysInMonth } from '../../shared/core/period.mjs';

/**
 * Whether every account came from one place: a single connection, or a single account of its own (typed or from a file).
 * @param {{ id: string, source?: { connectionId: string } }[]} accounts
 */
export function singleSource(accounts) {
  return new Set(accounts.map(account => account.source?.connectionId ?? account.id)).size === 1;
}

/**
 * The latest month with money in or out whose figures are all known, with what was kept in it. A month with an amount
 * that has no exchange rate is passed over: its totals would leave that amount out.
 * @param {{ month: string, income: number | null, spending: number | null, unconverted?: number }[]} months
 */
export function firstFlow(months) {
  const found = months
    .filter(m => m.income !== null && m.spending !== null && !m.unconverted && (m.income || m.spending))
    .sort((a, b) => b.month.localeCompare(a.month))[0];
  if (!found) return null;
  const income = Number(found.income);
  const spending = Number(found.spending);
  return {
    income,
    spending,
    kept: income - spending,
    period: { start: `${found.month}-01`, end: `${found.month}-${daysInMonth(found.month)}` },
  };
}
