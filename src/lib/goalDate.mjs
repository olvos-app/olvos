// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The day a savings goal is due: today on this device's calendar, moved by whole years.
import { addMonthsClamped, localDate } from '../../shared/core/period.mjs';

/**
 * YYYY-MM-DD, `years` (rounded) after today; 29 February becomes the 28th in a year without one.
 * @param {number} years
 */
export const goalDate = (years, now = new Date()) => addMonthsClamped(localDate(now), Math.round(years) * 12);
