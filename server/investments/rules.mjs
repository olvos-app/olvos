// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Portfolio rule settings (thresholds and off switches): saved with the workspace, exported and backed up,
// validated on every write. Rules only read figures already computed from saved data.
import { normalizeRules } from '../../shared/investments/risk.mjs';
import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';

export const RULES_KEY = kept('rules-v1', 'rules', normalizeRules);

export function validateRuleSettings(value) {
  try {
    return normalizeRules(value);
  } catch (error) {
    throw fail(error.message);
  }
}

export function createRules(store) {
  const current = () => normalizeRules(store.cache.get(RULES_KEY));
  return {
    get: current,
    save(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Invalid rule settings.');
      const next = validateRuleSettings({ ...current(), ...input });
      store.cache.put(RULES_KEY, next);
      return next;
    },
  };
}
