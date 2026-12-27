// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth outlook: savings added, investments grown at low, base and high returns, life events taken off.
// Arithmetic on stated assumptions, never mixed with recorded values.

/**
 * @param {{ netWorth: number, invested: number, monthly: number, rates: { low: number, base: number, high: number }, months?: number, events?: { costs: number[], paused: boolean[] } | null }} input
 * @returns {{ month: number, low: number, base: number, high: number }[]}
 */
export function netWorthOutlook({ netWorth, invested, monthly, rates, months = 12, events = null }) {
  const grow = (rate, i) => Math.max(0, invested) * ((1 + rate / 100) ** (i / 12) - 1);
  // From shared/planning/lifeevents.mjs `lifeEventsByMonth`.
  let saved = 0;
  let spent = 0;
  return Array.from({ length: months }, (_, n) => {
    const i = n + 1;
    if (!events?.paused[n]) saved += monthly;
    spent += events?.costs[n] ?? 0;
    const at = rate => netWorth + saved - spent + grow(rate, i);
    return {
      month: i,
      low: at(Math.min(rates.low, rates.base)),
      base: at(rates.base),
      high: at(Math.max(rates.high, rates.base)),
    };
  });
}
