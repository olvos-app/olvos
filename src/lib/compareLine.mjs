// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Another listing's closes set beside a chart's bars, and the key that says when the drawn line must be drawn again.
import { DAY } from '../../shared/core/period.mjs';

/**
 * Each bar takes the other listing's last close within its own period, never a later one. A period ends at the next
 * bar or its calendar end, whichever is first, so weekend prices don't fall into Friday and the last bar takes
 * nothing after it. `base` is the first bar that has both, so the two lines' percentages cover the same stretch.
 * @param {{ timestamp: number }[]} bars
 * @param {{ at: number, close: number }[]} others sorted by `at`
 * @param {'day' | 'week' | 'month'} every
 * @param {boolean} daily the bars are whole days
 * @returns {{ closes: (number | undefined)[], base: number }}
 */
export function besideBars(bars, others, every, daily) {
  const step = bars.length > 1 ? bars[1].timestamp - bars[0].timestamp : DAY;
  const endOf = (bar, i) => {
    const at = new Date(bar.timestamp);
    const next = bars[i + 1]?.timestamp;
    const calendar =
      every === 'month'
        ? Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)
        : every === 'week'
          ? bar.timestamp - ((at.getUTCDay() + 6) % 7) * DAY + 7 * DAY
          : daily
            ? bar.timestamp + DAY
            : (next ?? bar.timestamp + step);
    return next === undefined ? calendar : Math.min(next, calendar);
  };
  let at = 0;
  const closes = bars.map((bar, i) => {
    const end = endOf(bar, i);
    let found;
    while (at < others.length && others[at].at < end) {
      if (others[at].at >= bar.timestamp) found = others[at].close;
      at++;
    }
    return found;
  });
  return { closes, base: closes.findIndex(close => close !== undefined) };
}

/**
 * What the drawn line is made of: the listing, the grouping and every value it takes at each bar (the bars' own
 * times are the chart's signature). Any change to any of them, a correction mid-history included, draws it again.
 * @param {string} name
 * @param {string} every
 * @param {(number | undefined)[]} closes
 */
export const besideKey = (name, every, closes) => `${name}:${every}:${closes.map(c => c ?? '').join(',')}`;
