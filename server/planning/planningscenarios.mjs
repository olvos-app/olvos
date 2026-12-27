// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named planning scenarios: Planning's numbers saved under a name, with their currency and save time, so a choice can
// be revisited without losing the plan in use. Each person keeps their own.
import { randomUUID } from 'node:crypto';

import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';
import { lineOf } from '../lib/validate.mjs';
import { validateProfile } from './planningprofile.mjs';

export const SCENARIOS_KEY = kept('planning-scenarios-v1', 'scenarios', validateScenarios);
const MAX_SCENARIOS = 30;
const CURRENCY = /^[A-Z]{3}$/;

const nameOf = value => lineOf(value, 80, 'Give the scenario a name of up to 80 characters.');

/** A stored list is well-formed (also checked when a backup is restored). */
export function validateScenarios(value) {
  if (!Array.isArray(value) || value.length > MAX_SCENARIOS) throw fail('Invalid planning scenarios.');
  for (const s of value) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[\w-]{1,64}$/.test(s.id)) {
      throw fail('Invalid planning scenarios.');
    }
    nameOf(s.name);
    if (!CURRENCY.test(s.currency ?? '')) throw fail('Invalid planning scenarios.');
    if (typeof s.savedAt !== 'string' || Number.isNaN(Date.parse(s.savedAt))) throw fail('Invalid planning scenarios.');
    // The same rules as the profile's values (age is kept as typed here: a scenario is a moment's numbers).
    if (!s.values || typeof s.values !== 'object' || Array.isArray(s.values)) throw fail('Invalid planning scenarios.');
    const { age, ...rest } = s.values;
    if (age !== undefined && !(typeof age === 'number' && age >= 0 && age <= 120)) {
      throw fail('Invalid planning scenarios.');
    }
    validateProfile({ values: rest });
  }
  return value;
}

export function createPlanningScenarios(store, { now = () => new Date() } = {}) {
  const read = () => store.cache.get(SCENARIOS_KEY) ?? [];
  const write = list => store.cache.put(SCENARIOS_KEY, validateScenarios(list));
  return {
    list() {
      return { scenarios: read() };
    },
    /** Save the numbers under a name; the same name replaces that scenario. */
    save({ name, values, currency } = {}) {
      const label = nameOf(name);
      if (!CURRENCY.test(currency ?? '')) throw fail('Choose a currency.');
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw fail('Send the planning values.');
      const list = read();
      const same = list.find(s => s.name.toLocaleLowerCase() === label.toLocaleLowerCase());
      if (!same && list.length >= MAX_SCENARIOS) throw fail(`Up to ${MAX_SCENARIOS} scenarios; remove one first.`);
      const scenario = { id: same?.id ?? randomUUID(), name: label, values, currency, savedAt: now().toISOString() };
      write(same ? list.map(s => (s.id === same.id ? scenario : s)) : [...list, scenario]);
      return { scenarios: read(), saved: scenario.id };
    },
    remove({ id } = {}) {
      write(read().filter(s => s.id !== id));
      return { scenarios: read() };
    },
  };
}
