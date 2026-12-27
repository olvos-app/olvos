// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved allocation strategies: named sets of targets (with any mix they move to) to switch between, such as "Growth"
// and "Closer to retirement". Using one makes it the active targets, checked like targets typed by hand.
import { randomUUID } from 'node:crypto';

import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';
import { validateAllocation } from './allocation.mjs';
import { CLASSIFICATIONS_KEY } from './classifications.mjs';

export const STRATEGIES_KEY = kept('allocation-strategies-v1', 'strategies', holds('strategies'));
const MAX_PER_DIMENSION = 20;
const DIMENSION = /^[\w-]{1,80}$/;

/** The stored list is well-formed (backups): names, a dimension, targets of percentages; groups are checked on use. */
export function validateStrategies(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.strategies)) throw fail('Invalid strategies.');
  const ids = new Set();
  for (const s of value.strategies) {
    if (!s || typeof s.id !== 'string' || !s.id || s.id.length > 64 || ids.has(s.id)) throw fail('Invalid strategies.');
    ids.add(s.id);
    if (typeof s.name !== 'string' || !s.name.trim() || s.name.length > 60) throw fail('Invalid strategies.');
    if (typeof s.dimension !== 'string' || !DIMENSION.test(s.dimension)) throw fail('Invalid strategies.');
    const percents = [s.targets, s.glide?.targets].filter(Boolean);
    if (!s.targets || typeof s.targets !== 'object' || Array.isArray(s.targets)) throw fail('Invalid strategies.');
    for (const targets of percents) {
      for (const n of Object.values(targets)) {
        if (typeof n !== 'number' || !(n >= 0 && n <= 100)) throw fail('Invalid strategies.');
      }
    }
  }
  return value;
}

export function createStrategies(store, allocation, { today = () => localDate() } = {}) {
  const list = () => store.cache.get(STRATEGIES_KEY)?.strategies ?? [];
  const write = strategies => store.cache.put(STRATEGIES_KEY, { strategies });
  const classifications = () => store.cache.get(CLASSIFICATIONS_KEY)?.classifications || [];
  return {
    get: ({ dimension = 'assetClass' } = {}) => ({ strategies: list().filter(s => s.dimension === dimension) }),
    /** Save targets under a name; the same name in the same dimension is replaced. */
    save({ name, dimension = 'assetClass', targets, glide = null } = {}) {
      const label = typeof name === 'string' ? name.trim() : '';
      if (!label || label.length > 60) throw fail('Give the strategy a name of up to 60 characters.');
      const clean = validateAllocation({ targets, dimension, glide }, classifications(), { today: today() });
      if (!Object.keys(clean.targets).length) throw fail('Set targets before saving them as a strategy.');
      const all = list();
      const same = all.find(s => s.dimension === dimension && s.name.toLowerCase() === label.toLowerCase());
      if (!same && all.filter(s => s.dimension === dimension).length >= MAX_PER_DIMENSION) {
        throw fail(`Keep at most ${MAX_PER_DIMENSION} strategies here.`);
      }
      const strategy = {
        id: same?.id ?? randomUUID(),
        name: label,
        dimension,
        targets: clean.targets,
        ...(clean.glide ? { glide: { until: clean.glide.until, targets: clean.glide.targets } } : {}),
        savedOn: today(),
      };
      write(same ? all.map(s => (s.id === same.id ? strategy : s)) : [...all, strategy]);
      return { strategy };
    },
    remove({ id } = {}) {
      const all = list();
      if (!all.some(s => s.id === id)) throw fail('That strategy is gone.', 404);
      write(all.filter(s => s.id !== id));
      return { removed: true };
    },
    /** Make a strategy the active targets of its dimension; a mix it moves to starts again today. */
    use({ id } = {}) {
      const strategy = list().find(s => s.id === id);
      if (!strategy) throw fail('That strategy is gone.', 404);
      return allocation.save({
        targets: strategy.targets,
        dimension: strategy.dimension,
        glide: strategy.glide ?? null,
      });
    },
  };
}
