// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saving named target mixes and using one as the targets.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAllocation } from '../../../server/investments/allocation.mjs';
import { createStrategies, validateStrategies } from '../../../server/investments/strategies.mjs';
import { withStore } from '../../lib/store.mjs';

test('strategies are saved by name, replaced by the same name, used as the targets, and removed', async () => {
  await withStore(store => {
    const today = () => '2026-11-11';
    const allocation = createAllocation(store, { today });
    const strategies = createStrategies(store, allocation, { today });
    const growth = strategies.save({ name: 'Growth', targets: { Stock: 80, Bond: 20 } }).strategy;
    strategies.save({
      name: 'Calmer',
      targets: { Stock: 50, Bond: 50 },
      glide: { until: '2040-12-31', targets: { Stock: 30, Bond: 70 } },
    });
    strategies.save({ name: 'growth', targets: { Stock: 90, Bond: 10 } });
    const saved = strategies.get().strategies;
    assert.deepEqual(
      saved.map(s => [s.name, s.targets.Stock]),
      [
        ['growth', 90],
        ['Calmer', 50],
      ],
      'the same name replaces, keeping its place',
    );
    assert.equal(saved[0].id, growth.id);
    assert.deepEqual(strategies.get({ dimension: 'holding' }).strategies, [], 'each dimension has its own');
    // Using one makes it the targets; a mix it moves to starts today.
    const calmer = saved[1];
    strategies.use({ id: calmer.id });
    assert.deepEqual(allocation.get().targets, { Stock: 50, Bond: 50 });
    assert.deepEqual(allocation.get().glide, {
      from: '2026-11-11',
      until: '2040-12-31',
      targets: { Stock: 30, Bond: 70 },
    });
    assert.throws(() => strategies.save({ name: '', targets: { Stock: 100 } }), /name/);
    assert.throws(() => strategies.save({ name: 'Empty', targets: {} }), /Set targets/);
    assert.throws(() => strategies.save({ name: 'Bad', targets: { Stock: 60 } }), /100%/);
    strategies.remove({ id: growth.id });
    assert.equal(strategies.get().strategies.length, 1);
    assert.throws(() => strategies.use({ id: growth.id }), /gone/);
    assert.doesNotThrow(() => validateStrategies(store.cache.get('allocation-strategies-v1')));
  });
});

test('a malformed strategy list is refused', () => {
  const ok = { id: 'a', name: 'Growth', dimension: 'assetClass', targets: { Stock: 100 } };
  for (const bad of [
    null,
    { strategies: [{ ...ok, name: '' }] },
    { strategies: [{ ...ok, dimension: 'a b' }] },
    { strategies: [{ ...ok, targets: { Stock: 120 } }] },
    { strategies: [ok, { ...ok }] },
  ]) {
    assert.throws(() => validateStrategies(bad), /Invalid/);
  }
});
