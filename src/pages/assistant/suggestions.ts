// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The first questions offered in an empty conversation, picked here from what the workspace holds: no question about
// holdings without any, about spending without transactions, or about goals before one is set. No model is asked.

/** What there is to ask about. */
export type Have = { holdings: boolean; spending: boolean; goals: boolean; debts: boolean };

export type SuggestionKey =
  | 'netWorthMonth'
  | 'netWorthTrend'
  | 'spendingLastMonth'
  | 'savingMore'
  | 'saveMonthly'
  | 'changedMost'
  | 'holdingsShare'
  | 'goalsOnTrack'
  | 'balancesYear'
  | 'owe';

/** The questions for a page (general: no page in view), in order, at most four for general and three otherwise. */
export function suggestionKeys(page: 'general' | 'overview' | 'planning' | 'assets', have: Have): SuggestionKey[] {
  const pick = (keys: (SuggestionKey | false)[], most: number) =>
    keys.filter((k): k is SuggestionKey => Boolean(k)).slice(0, most);
  if (page === 'overview') {
    return pick(['changedMost', have.spending && 'savingMore', 'netWorthTrend', have.holdings && 'holdingsShare'], 3);
  }
  if (page === 'planning') {
    return pick([have.goals && 'goalsOnTrack', have.spending && 'saveMonthly', 'netWorthTrend'], 3);
  }
  if (page === 'assets') return pick(['balancesYear', have.debts && 'owe', 'netWorthTrend'], 3);
  return pick(
    [
      'netWorthMonth',
      have.spending && 'spendingLastMonth',
      have.holdings && 'holdingsShare',
      have.goals ? 'goalsOnTrack' : have.spending && 'saveMonthly',
    ],
    4,
  );
}
