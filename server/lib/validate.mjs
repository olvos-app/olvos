// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Checks and clean-ups of typed input that several modules share, each accepting exactly the same everywhere.
import { dateValid } from '../../shared/core/domain.mjs';
import { fail } from './errors.mjs';

/** Text of at most `max` characters; empty counts. */
export const shortText = (value, max = 200) => typeof value === 'string' && value.length <= max;

/** One line a person wrote, its spaces tidied; `message` refuses one that is too long, or missing unless `optional`. */
export function lineOf(value, max, message, { optional = false } = {}) {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if ((!clean && !optional) || clean.length > max) throw fail(message);
  return clean;
}

/** A calendar day a person chose, from 1970 to 2100; anything else is refused with `message`. */
export function dayOf(value, message) {
  if (!dateValid(value) || value < '1970-01-01' || value > '2100-12-31') throw fail(message);
  return value;
}
