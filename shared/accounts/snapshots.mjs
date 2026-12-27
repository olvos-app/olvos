// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly net worth, savings and growth (the change less what was saved, so a pay rise isn't read as return).

/**
 * `months`: oldest first, { month, netWorth, saved, comparable }; `saved` is null without transactions, and
 * `comparable` false when an account's balance basis changed since the month before: either leaves growth unknown.
 */
export function monthlyRows(months) {
  let index = 100;
  let peak = 100;
  return months.map((row, i) => {
    const before = months[i - 1];
    if (!before) return { ...row, change: null, growth: null, percent: null, index, drawdown: 0 };
    const change = row.netWorth - before.netWorth;
    if (row.saved === null || row.comparable === false) {
      return { ...row, change, growth: null, percent: null, index, drawdown: (index / peak - 1) * 100 };
    }
    const growth = change - row.saved;
    // A return needs something to return on.
    const percent = before.netWorth > 0 ? (growth / before.netWorth) * 100 : null;
    if (percent !== null) index *= 1 + percent / 100;
    peak = Math.max(peak, index);
    return { ...row, change, growth, percent, index, drawdown: (index / peak - 1) * 100 };
  });
}
