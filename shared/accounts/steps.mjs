// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A value typed in by hand holds until the next one: drawn as steps, never as a guessed slope between them.
import { addDays } from '../core/period.mjs';

/** The day before an ISO date, so a step's old value holds until the day the new one starts. */
const dayBefore = iso => addDays(iso, -1);

/** Each change becomes a step, and the last value runs on to `today`. Values are sorted by date, oldest first. */
export function valueSteps(values, today) {
  const points = [];
  values.forEach((entry, i) => {
    if (i > 0) points.push({ date: dayBefore(entry.date), value: values[i - 1].value });
    points.push(entry);
  });
  const last = values.at(-1);
  if (last && last.date < today) points.push({ date: today, value: last.value });
  return points;
}
