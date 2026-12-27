// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where cash is heading: a starting balance, dated income and bills, and a steady daily amount for everything else.
// A projection, not a promise, so it keeps its inputs visible and says what it left out.
import { addDays } from '../core/period.mjs';

/** End-of-day balances from `today` for `days` days. Anything already overdue lands on today. */
export function projectCash({ start, today, days, events = [], dailySpending = 0 }) {
  const byDate = new Map();
  for (const e of events) {
    const date = e.date < today ? today : e.date;
    byDate.set(date, (byDate.get(date) ?? 0) + e.amount);
  }
  const points = [];
  let balance = start;
  for (let i = 0; i <= days; i++) {
    const date = addDays(today, i);
    balance += (byDate.get(date) ?? 0) - (i ? dailySpending : 0);
    points.push({ date, balance });
  }
  const lowest = points.reduce((low, p) => (p.balance < low.balance ? p : low), points[0]);
  return {
    points,
    lowest,
    end: points.at(-1),
    firstNegative: points.find(p => p.balance < 0) ?? null,
  };
}
