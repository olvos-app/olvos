// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How far a month followed the investment plan, counted in the plan's own checks. Unknown checks are said, never
// guessed; buying more than planned counts apart from buying less.
import { shiftMonth } from '../core/period.mjs';

/**
 * `period`: one month from shared/planning/planactual.mjs. A check counts once something was due; returns counts on plan,
 * behind, ahead and unknown.
 */
export function planFollowed(period) {
  // A check whose due amount is unknown (no rate) still counts, as unknown; one with nothing due doesn't.
  const due = measure => measure?.due === null || Number(measure?.due) > 0;
  const checks = [...(period?.rows ?? []).filter(due), ...(due(period?.deposits) ? [period.deposits] : [])];
  const count = status => checks.filter(check => check.status === status).length;
  const followed = count('on-plan');
  const behind = count('behind');
  const ahead = count('ahead');
  return { checks: checks.length, followed, behind, ahead, unknown: checks.length - followed - behind - ahead };
}

/** The months before and including `month` (YYYY-MM), oldest first, `count` of them. */
export function monthsBack(month, count) {
  return Array.from({ length: count }, (_, i) => shiftMonth(month, i + 1 - count));
}
