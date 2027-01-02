// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth milestones: when each round amount was first reached, and the next at last year's pace (not a forecast).
import { monthsBetween, shiftMonth } from '../core/period.mjs';

const STEPS = [1, 2, 2.5, 5];

/** A round step that gives a handful of milestones up to `amount`: 1, 2, 2.5 or 5 times a power of ten. */
export function milestoneStep(amount, { most = 10 } = {}) {
  if (!(amount > 0)) return null;
  for (let power = 10 ** Math.max(0, Math.floor(Math.log10(amount)) - 2); ; power *= 10) {
    for (const base of STEPS) if (amount / (base * power) <= most) return base * power;
  }
}

/** Milestones from monthly net worth, oldest first, with an estimate for the next when last year's pace is positive. */
export function milestones(rows, { step = null } = {}) {
  const known = rows.filter(r => Number.isFinite(r.netWorth));
  if (known.length < 2) return null;
  if (step) return milestonesAt(known, step);
  // A short history crossing fewer than two steps gets steps sized to how far it moved.
  const peak = Math.max(...known.map(r => r.netWorth));
  const moved = peak - Math.min(...known.map(r => r.netWorth));
  const usual = milestoneStep(peak);
  if (!usual) return null;
  // From a debt far larger than what is owned since, the usual step would count a great many.
  const wide = Math.max(usual, milestoneStep(moved, { most: 200 }) ?? 0);
  const result = milestonesAt(known, wide);
  const fine = milestoneStep(moved, { most: 6 });
  if (result.reached.length >= 2 || !fine || fine >= wide) return result;
  const closer = milestonesAt(known, fine);
  return closer.reached.length > result.reached.length ? closer : result;
}

function milestonesAt(known, size) {
  // Only amounts crossed within the series: one already passed in the first month has no date to show.
  const start = Math.floor(known[0].netWorth / size);
  const reached = [];
  let level = start;
  for (const row of known) {
    while (row.netWorth >= (level + 1) * size) {
      level++;
      const previous = reached.at(-1)?.month ?? known[0].month;
      reached.push({ amount: level * size, month: row.month, months: monthsBetween(previous, row.month) });
    }
  }
  const last = known.at(-1);
  const yearAgo = known[Math.max(0, known.length - 13)];
  const span = monthsBetween(yearAgo.month, last.month);
  const pace = span > 0 ? (last.netWorth - yearAgo.netWorth) / span : null;
  const target = (Math.floor(Math.max(0, last.netWorth) / size) + 1) * size;
  const floor = target - size;
  const monthsLeft = pace && pace > 0 ? Math.ceil((target - last.netWorth) / pace) : null;
  return {
    step: size,
    reached,
    next: {
      amount: target,
      from: floor,
      progress: Math.max(0, Math.min(1, (last.netWorth - floor) / size)),
      remaining: target - last.netWorth,
      pace,
      // Only a near, steady estimate: beyond ten years it says more about the arithmetic than about you.
      month: monthsLeft !== null && monthsLeft <= 120 ? shiftMonth(last.month, monthsLeft) : null,
    },
  };
}
