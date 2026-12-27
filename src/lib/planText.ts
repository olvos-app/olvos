// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How a plan's line reads: its weekdays, how often it buys, and amounts to the precision of a currency.
import '../i18n/text/monthly';

import type { TFunction } from 'i18next';

import { currencies } from '../../shared/core/domain.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { LAST_DAY } from '../../shared/planning/monthly.mjs';
import { type PlanEvery } from './api';

// 1 November 2026 was a Sunday, so its first seven days name the weekdays from 0 (Sunday).
const weekday = (d: number) => new Date(2026, 10, 1 + d, 12).toLocaleDateString(appLocale(), { weekday: 'long' });
/** Weekdays from Monday, as the plan's choices list them. */
export const weekdayOptions = () => [1, 2, 3, 4, 5, 6, 0].map(d => ({ value: String(d), label: weekday(d) }));
export type T = TFunction<'monthly'>;
export const ordinal = (t: T, n: number) => t('ordinal', { count: n, ordinal: true });
type Schedule = { every: PlanEvery; interval?: number; nth?: number | null; day: number };

/** How often a line can buy, as one choice: "week:3" is every three weeks; two weeks stays `fortnight`. */
export const HOW_OFTEN = [
  'day',
  'week',
  'fortnight',
  'week:3',
  'week:4',
  'month',
  'month:2',
  'month:3',
  'month:6',
  'month:12',
];
export const howOften = (line: Schedule) =>
  (line.interval ?? 1) > 1 && (line.every === 'week' || line.every === 'month')
    ? `${line.every}:${line.interval}`
    : line.every;
export const howOftenLabel = (t: T, value: string) => {
  const [every, count] = value.split(':');
  if (!count) return t(`every.${every as PlanEvery}`);
  if (every === 'month' && count === '12') return t('every.year');
  return t(every === 'week' ? 'every.weeks' : 'every.months', { count: Number(count) });
};

/** When a line buys, in a few words: "Every Monday", "Every 3 weeks on Monday", "On the first Monday of each month". */
export function cadence(t: T, line: Schedule) {
  const count = line.interval ?? 1;
  if (line.every === 'day') return t('every.day');
  if (line.every === 'month') {
    const apart = count > 1 ? 'Every' : '';
    if (line.nth !== null && line.nth !== undefined) {
      return t(`cadence.monthNth${apart}`, {
        nth: t(`nth.${line.nth}` as 'nth.1'),
        weekday: weekday(line.day),
        count,
      });
    }
    if (line.day >= LAST_DAY) return t(`cadence.monthLast${apart}`, { count });
    return t(`cadence.monthDay${apart}`, { day: ordinal(t, line.day), count });
  }
  if (line.every === 'fortnight') return t('cadence.otherWeekday', { weekday: weekday(line.day) });
  return count > 1
    ? t('cadence.weeksWeekday', { weekday: weekday(line.day), count })
    : t('cadence.weekday', { weekday: weekday(line.day) });
}

/** An amount to the precision of its currency (two places when unknown). */
export const roundIn = (n: number, code: string) => {
  const scale = 10 ** (currencies[code as keyof typeof currencies] ?? 2);
  return Math.round(n * scale) / scale;
};
