// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The numbers typed into Planning, kept so every device plans alike; only what was entered, with age stored as a birth
// year so it stays right as years pass.
import { fail } from '../lib/errors.mjs';
import { isObject, kept } from '../lib/kept.mjs';
export const PLANNING_KEY = kept('planning-profile-v1', 'planning', v => isObject(v) && isObject(v.values));

const MAX_VALUES = 120;
// A simple name, or a name for one account (`lockedRate:<account id>`; account ids are any text up to 120 characters).
const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const validKey = key => {
  const at = key.indexOf(':');
  if (at === -1) return NAME.test(key);
  const scope = key.slice(at + 1);
  return (
    NAME.test(key.slice(0, at)) &&
    scope.length >= 1 &&
    scope.length <= 120 &&
    ![...scope].some(c => c.charCodeAt(0) < 32)
  );
};
const LIMIT = 1e13;

/** A stored profile is well-formed: plain finite numbers under simple names, a plausible birth year. */
export function validateProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Invalid planning profile.');
  const values = value.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw fail('Invalid planning profile.');
  const entries = Object.entries(values);
  if (entries.length > MAX_VALUES) throw fail('Too many planning values.');
  for (const [key, n] of entries) {
    if (!validKey(key) || key === 'age') throw fail('Planning values must be plain numbers.');
    // The value that can't be kept is named, so one wrong field doesn't fail every save without saying which.
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > LIMIT) {
      throw fail(`The planning value "${key.split(':')[0]}" must be a plain number of at most 10 trillion.`);
    }
  }
  if (
    value.birthYear !== undefined &&
    !(Number.isInteger(value.birthYear) && value.birthYear >= 1880 && value.birthYear <= 2100)
  ) {
    throw fail('Invalid birth year.');
  }
  return value;
}

/** From what the page sends (`age` included) to what is stored (a birth year instead of an age). */
export function profileFrom(input, thisYear) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Send the planning values.');
  const { age, ...values } = input;
  let birthYear;
  if (age !== undefined) {
    if (typeof age !== 'number' || !Number.isFinite(age) || age < 0 || age > 120) {
      throw fail('Enter an age from 0 to 120.');
    }
    birthYear = thisYear - Math.round(age);
  }
  return validateProfile({ values, ...(birthYear !== undefined ? { birthYear } : {}) });
}

/** What the page works with: the stored values, with this year's age. */
export function valuesOf(profile, thisYear) {
  if (!profile) return {};
  return { ...profile.values, ...(profile.birthYear !== undefined ? { age: thisYear - profile.birthYear } : {}) };
}

export function createPlanningProfile(store, { now = () => new Date() } = {}) {
  const year = () => now().getFullYear();
  return {
    get() {
      const profile = store.cache.get(PLANNING_KEY) ?? null;
      return {
        saved: profile !== null,
        values: valuesOf(profile, year()),
        updatedAt: profile?.updatedAt ?? null,
        data: store.dataId(),
      };
    },
    /** `data` names the data the page read its numbers from: a whole set from before an erase is refused. */
    save({ values, data } = {}) {
      store.sameData(data);
      const profile = { ...profileFrom(values, year()), updatedAt: now().toISOString() };
      store.cache.put(PLANNING_KEY, profile);
      return { saved: true, values: valuesOf(profile, year()), updatedAt: profile.updatedAt };
    },
  };
}
