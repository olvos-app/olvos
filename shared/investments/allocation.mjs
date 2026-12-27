// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets: pure calculations for how far a portfolio is from its target mix and what would fix it.
// Values are in one currency; targets are percentages that add up to 100.

import { daysInMonth, shiftMonth } from '../core/period.mjs';

/** Drift of more than this many percentage points counts as off target. */
export const DRIFT_TOLERANCE = 5;

/** Each group's share against its target, with the amount to buy (positive) or sell (negative) to get there. */
export function allocationRows(values, targets) {
  const total = Object.values(values).reduce((s, v) => s + v, 0);
  return [...new Set([...Object.keys(targets), ...Object.keys(values)])]
    .map(key => {
      const value = values[key] ?? 0;
      const target = targets[key] ?? 0;
      const percent = total ? (value / total) * 100 : 0;
      const drift = percent - target;
      return {
        key,
        value,
        percent,
        target,
        drift,
        trade: (target / 100) * total - value,
        off: Math.abs(drift) > DRIFT_TOLERANCE,
      };
    })
    .sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift));
}

/** Splits new money across underweight groups only, getting as close to the targets as it can without selling. */
export function investPlan(values, targets, amount) {
  const total = Object.values(values).reduce((s, v) => s + v, 0) + amount;
  const gaps = Object.keys(targets).map(key => [key, Math.max(0, (targets[key] / 100) * total - (values[key] ?? 0))]);
  const sum = gaps.reduce((s, [, gap]) => s + gap, 0);
  return Object.fromEntries(gaps.filter(([, gap]) => gap > 0).map(([key, gap]) => [key, (gap / sum) * amount]));
}

/** How many calendar months a monthly plan is followed when asking where it takes the mix (this one included). */
export const PLAN_HORIZON = 120;

/**
 * The dates a plan path compares on: today first, then the last day of each calendar month from `month` (this one,
 * whatever is left of it, then the next ones), `horizon` of them. Glide targets are read on these same dates.
 */
export function planDates(month, today, horizon = PLAN_HORIZON) {
  const ends = Array.from({ length: horizon }, (_, i) => {
    const m = shiftMonth(month, i);
    return `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
  });
  return [today, ...ends];
}

/**
 * Where a steady monthly plan takes the mix with no price moves or sales: within tolerance now, the first month that
 * changes, and the shares at the horizon. `targets` may be a function of months from now; `flows`, when given, is what
 * the schedule invests each month.
 * @param {Record<string, number>[] | null} [flows]
 */
export function planPath(values, targets, monthly, horizon = PLAN_HORIZON, flows = null) {
  const perMonth = Object.values(monthly).reduce((s, v) => s + v, 0);
  if (!(perMonth > 0)) return null;
  const targetsAt = typeof targets === 'function' ? targets : () => targets;
  const span = flows ? flows.length : horizon;
  // What each group holds at the end of month n: today's values plus what the plan has put in by then.
  const held = [values];
  for (let n = 1; n <= span; n++) {
    const before = held[n - 1];
    const added = flows ? flows[n - 1] : monthly;
    const keys = [...new Set([...Object.keys(before), ...Object.keys(added)])];
    held.push(Object.fromEntries(keys.map(key => [key, (before[key] ?? 0) + (added[key] ?? 0)])));
  }
  const within = months => {
    const goal = targetsAt(months);
    const keys = [...new Set([...Object.keys(goal), ...Object.keys(held[months])])];
    return allocationRows(Object.fromEntries(keys.map(key => [key, held[months][key] ?? 0])), goal).every(
      row => !row.off,
    );
  };
  const last = targetsAt(span);
  const split = [...new Set([...Object.keys(last), ...Object.keys(monthly)])]
    .filter(key => (monthly[key] ?? 0) > 0 || (last[key] ?? 0) > 0)
    .map(key => ({ key, share: ((monthly[key] ?? 0) / perMonth) * 100, target: last[key] ?? 0 }))
    .sort((a, b) => Math.abs(b.share - b.target) - Math.abs(a.share - a.target));
  const now = within(0);
  let months = null;
  for (let n = 1; n <= span && months === null; n++) if (within(n) !== now) months = n;
  return {
    now,
    months,
    perMonth,
    split,
    steady: split.every(row => Math.abs(row.share - row.target) <= DRIFT_TOLERANCE),
  };
}

/** Whole-number percentages of the current mix that add up to exactly 100 (largest remainders get the extra). */
export function currentMix(values) {
  const total = Object.values(values).reduce((s, v) => s + v, 0);
  if (!total) return {};
  const shares = Object.entries(values).map(([key, value]) => ({ key, exact: (value / total) * 100 }));
  const mix = Object.fromEntries(shares.map(s => [s.key, Math.floor(s.exact)]));
  const missing = 100 - Object.values(mix).reduce((s, v) => s + v, 0);
  [...shares]
    .sort((a, b) => (b.exact % 1) - (a.exact % 1))
    .slice(0, missing)
    .forEach(s => (mix[s.key] += 1));
  return Object.fromEntries(Object.entries(mix).filter(([, v]) => v > 0));
}

/**
 * Targets on `today` along a glide: a straight line from `targets` (on `glide.from`) to `glide.targets` (on
 * `glide.until`), to one decimal, adding up to 100. Without a glide, the targets as saved.
 */
export function targetsOn(saved, today) {
  const start = saved?.targets ?? {};
  const glide = saved?.glide;
  if (!glide) return start;
  const span = Date.parse(glide.until) - Date.parse(glide.from);
  const fraction = span > 0 ? Math.min(1, Math.max(0, (Date.parse(today) - Date.parse(glide.from)) / span)) : 1;
  const keys = [...new Set([...Object.keys(start), ...Object.keys(glide.targets)])];
  // Largest remainders take what rounding loses, so the mix adds up to exactly 100.
  const exact = keys.map(key => ({
    key,
    tenths: ((start[key] ?? 0) + ((glide.targets[key] ?? 0) - (start[key] ?? 0)) * fraction) * 10,
  }));
  const mix = Object.fromEntries(exact.map(e => [e.key, Math.floor(e.tenths + 1e-9)]));
  let missing = 1000 - Object.values(mix).reduce((s, v) => s + v, 0);
  for (const e of [...exact].sort((a, b) => (b.tenths % 1) - (a.tenths % 1))) {
    if (missing <= 0) break;
    mix[e.key] += 1;
    missing -= 1;
  }
  return Object.fromEntries(
    Object.entries(mix)
      .filter(([, tenths]) => tenths > 0)
      .map(([key, tenths]) => [key, tenths / 10]),
  );
}

/** How far along a glide is on `today`, from 0 (just set) to 1 (arrived), or null without one. */
export function glideProgress(saved, today) {
  const glide = saved?.glide;
  if (!glide) return null;
  const span = Date.parse(glide.until) - Date.parse(glide.from);
  return span > 0 ? Math.min(1, Math.max(0, (Date.parse(today) - Date.parse(glide.from)) / span)) : 1;
}
