// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which dates an account's saved cash movements are known to cover: imported statement periods and any window a
// connector reports as complete. Shared by analytics, limits, the monthly plan and the derived history.
import { addDays, daysBetween } from '../../shared/core/period.mjs';

const day = value => String(value).slice(0, 10);

/**
 * The unbroken stretches known to hold every cash movement, oldest first: statement periods and any window a connector
 * reports as complete, joined where they touch. A lone activity row proves nothing about the days around it, a gap
 * between two statements isn't covered, and a statement with movements left out isn't complete.
 */
export function completeCashPeriods(details) {
  const periods = (details.imports || [])
    .filter(i => i.period?.from && i.period?.to && !(i.cashPartial ?? i.partial))
    .map(i => ({ from: day(i.period.from), to: day(i.period.to) }));
  if (details.coverage?.activityFrom && details.coverage?.activityTo) {
    periods.push({ from: day(details.coverage.activityFrom), to: day(details.coverage.activityTo) });
  }
  periods.sort((a, b) => a.from.localeCompare(b.from));
  const stretches = [];
  for (const period of periods) {
    const last = stretches.at(-1);
    if (last && period.from <= addDays(last.to, 1)) last.to = [last.to, period.to].sort().at(-1);
    else stretches.push({ ...period });
  }
  return stretches;
}

/** The latest of those stretches, or null. */
export const completeCashPeriod = details => completeCashPeriods(details).at(-1) ?? null;

/** The stretch that knows most of a window's days, the latest on a tie: `{ from: null, to: null }` when none does. */
export function cashMovementCoverage(details, from, to) {
  const days = ({ from: a, to: b }) => Math.max(-1, daysBetween(a > from ? a : from, b < to ? b : to));
  const stretches = completeCashPeriods(details);
  const best = stretches.reduce((kept, one) => (!kept || days(one) >= days(kept) ? one : kept), null);
  return best ?? { from: null, to: null };
}
