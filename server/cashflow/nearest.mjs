// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Looks payments up by what they must agree on and by day, so a long history of equal amounts isn't gone through again
// for every payment.
import { addDays } from '../../shared/core/period.mjs';

/**
 * Payments by day within each group. `nearest(date, groups, within)` takes the one closest in date out of those groups,
 * the first listed among equals, or returns null. `back` looks only at that day and earlier ones.
 * @template T
 */
export function byDay(/** @type {((item: T) => string[])} */ groupsOf, /** @type {T[]} */ items) {
  /** @type {Map<string, number[]>} */
  const places = new Map();
  const taken = new Set();
  items.forEach((item, place) => {
    for (const group of groupsOf(item)) {
      const key = `${item.date}|${group}`;
      if (!places.has(key)) places.set(key, []);
      places.get(key).push(place);
    }
  });
  for (const list of places.values()) list.reverse(); // the first listed is at the end, where taking it is free
  const first = (date, group) => {
    const list = places.get(`${date}|${group}`);
    while (list?.length && taken.has(list.at(-1))) list.pop();
    return list?.at(-1);
  };
  return {
    nearest(date, groups, within, { back = false } = {}) {
      for (let gap = 0; gap <= within; gap++) {
        const days = gap === 0 || back ? [addDays(date, -gap)] : [addDays(date, -gap), addDays(date, gap)];
        let best;
        for (const day of days) {
          for (const group of groups) {
            const place = first(day, group);
            if (place !== undefined && (best === undefined || place < best)) best = place;
          }
        }
        if (best === undefined) continue;
        taken.add(best);
        return items[best];
      }
      return null;
    },
    /** Whether there is one within so many days, without taking it. */
    some: (date, group, within) => {
      for (let gap = -within; gap <= within; gap++) if (first(addDays(date, gap), group) !== undefined) return true;
      return false;
    },
  };
}
