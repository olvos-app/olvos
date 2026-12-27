// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Month names in the region's format, from a YYYY-MM month, and the days left until a date.
import { appLocale } from '../../shared/core/locale.mjs';
import { DAY } from '../../shared/core/period.mjs';

/** A span of days, both included, YYYY-MM-DD; empty bounds are all time. */
export type Period = { start: string; end: string };

/** Written from the middle of the month, so no time zone moves it into the one beside it. */
const written = (month: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(appLocale(), options);

/** "October" */
export const monthLong = (month: string) => written(month, { month: 'long' });
/** "Oct" */
export const monthShort = (month: string) => written(month, { month: 'short' });
/** "October 2026" */
export const monthYear = (month: string) => written(month, { month: 'long', year: 'numeric' });
/** "Oct 2026" */
export const monthShortYear = (month: string) => written(month, { month: 'short', year: 'numeric' });

/** Whole days from now until a date, a part of a day counting as one; null without a date. */
export const daysUntil = (iso?: string | null) => (iso ? Math.ceil((Date.parse(iso) - Date.now()) / DAY) : null);

/** The month a number of months from now, such as "Mar 2031". */
export const monthsAhead = (months: number) =>
  new Date(new Date().getFullYear(), new Date().getMonth() + months, 1).toLocaleDateString(appLocale(), {
    month: 'short',
    year: 'numeric',
  });
