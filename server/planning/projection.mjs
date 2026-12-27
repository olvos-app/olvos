// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A saved growth plan: the numbers in Planning → Growth on the day they were saved, so what happened since can be put
// beside what was expected (shared/planning `projectedAfter`). One plan at a time; saving again replaces it.
import { currencies, dateValid } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept } from '../lib/kept.mjs';

export const PROJECTION_KEY = kept('planning-projection-v1', 'planning', isObject);
// The same ranges as Planning's fields, so every plan Growth draws can be saved.
const RANGES = {
  start: [0, 1e12],
  monthly: [0, 1e12],
  rate: [-99, 999],
  raise: [-99, 999],
  years: [1, 100],
};

/** A saved plan is well-formed: a date, a known currency, and each number in its range. */
export function validateProjection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Send the plan to save.');
  if (!dateValid(value.savedOn)) throw fail('The plan needs the day it was saved.');
  if (typeof value.currency !== 'string' || !Object.hasOwn(currencies, value.currency)) {
    throw fail('Choose a known currency.');
  }
  const out = { savedOn: value.savedOn, currency: value.currency };
  for (const [key, [low, high]] of Object.entries(RANGES)) {
    const n = Number(value[key] ?? (key === 'raise' ? 0 : NaN));
    if (!Number.isFinite(n) || n < low || n > high) throw fail(`The plan's ${key} is out of range.`);
    out[key] = n;
  }
  return out;
}

export function createProjection(store, { today = () => localDate() } = {}) {
  return {
    get: () => ({ projection: store.cache.get(PROJECTION_KEY) ?? null }),
    /** Save the plan as of today; it replaces any plan saved before. */
    save(input) {
      const clean = validateProjection({ ...input, savedOn: today() });
      store.cache.put(PROJECTION_KEY, clean);
      return { projection: clean };
    },
    clear() {
      store.cache.remove(PROJECTION_KEY);
      return { projection: null };
    },
  };
}
