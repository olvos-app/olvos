// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named planning scenarios: saved, replaced by name, removed; checked like the planning profile; each person's own.
// Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import {
  createPlanningScenarios,
  SCENARIOS_KEY,
  validateScenarios,
} from '../../../server/planning/planningscenarios.mjs';
import { withStore } from '../../lib/store.mjs';

async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}
const now = () => new Date('2026-11-17T12:00:00Z');

test('a scenario is saved under a name, replaced by the same name, and removed', () =>
  setup(store => {
    const scenarios = createPlanningScenarios(store, { now });
    assert.deepEqual(scenarios.list(), { scenarios: [] });
    const first = scenarios.save({ name: '  Retire at 60 ', values: { retireAge: 60, rate: 6 }, currency: 'EUR' });
    assert.equal(first.scenarios.length, 1);
    assert.deepEqual(
      { ...first.scenarios[0], id: 'x' },
      {
        id: 'x',
        name: 'Retire at 60',
        values: { retireAge: 60, rate: 6 },
        currency: 'EUR',
        savedAt: '2026-11-17T12:00:00.000Z',
      },
    );
    // The same name (in any case) replaces it, keeping its place and id.
    const again = scenarios.save({ name: 'retire at 60', values: { retireAge: 60, rate: 5 }, currency: 'EUR' });
    assert.equal(again.scenarios.length, 1);
    assert.equal(again.scenarios[0].id, first.saved);
    assert.equal(again.scenarios[0].values.rate, 5);
    scenarios.save({ name: 'A house', values: { start: 20000, rate: -2 }, currency: 'EUR' });
    assert.deepEqual(
      scenarios.list().scenarios.map(s => s.name),
      ['retire at 60', 'A house'],
    );
    assert.deepEqual(
      scenarios.remove({ id: first.saved }).scenarios.map(s => s.name),
      ['A house'],
    );
  }));

test('a scenario holds plain numbers, a name and a currency; anything else is refused', () =>
  setup(store => {
    const scenarios = createPlanningScenarios(store, { now });
    assert.throws(() => scenarios.save({ name: '', values: {}, currency: 'EUR' }), /name/);
    assert.throws(() => scenarios.save({ name: 'x'.repeat(81), values: {}, currency: 'EUR' }), /name/);
    assert.throws(() => scenarios.save({ name: 'Bad', values: { rate: 'seven' }, currency: 'EUR' }), /plain number/);
    assert.throws(() => scenarios.save({ name: 'Bad', values: { 'not a key': 1 }, currency: 'EUR' }), /plain numbers/);
    assert.throws(() => scenarios.save({ name: 'Bad', values: {}, currency: 'euro' }), /currency/);
    for (let i = 0; i < 30; i++) scenarios.save({ name: `Plan ${i}`, values: {}, currency: 'EUR' });
    assert.throws(() => scenarios.save({ name: 'One too many', values: {}, currency: 'EUR' }), /Up to 30/);
    // Saving over an existing one is still fine at the limit.
    assert.equal(scenarios.save({ name: 'Plan 3', values: { rate: 4 }, currency: 'EUR' }).scenarios.length, 30);
    // A restored backup is checked the same way.
    assert.throws(() =>
      validateScenarios([{ id: 'a', name: 'x', values: { rate: 'x' }, currency: 'EUR', savedAt: 'now' }]),
    );
    for (const values of [null, undefined, [], 5, true]) {
      assert.throws(
        () => validateScenarios([{ id: 'a', name: 'x', values, currency: 'EUR', savedAt: '2026-11-17T12:00:00.000Z' }]),
        /Invalid planning scenarios/,
      );
    }
    assert.throws(() => scenarios.save({ name: 'No values', currency: 'EUR' }), /planning values/);
    assert.equal(store.cache.get(SCENARIOS_KEY).length, 30);
  }));

test('in a household each person keeps their own scenarios', () =>
  setup(store => {
    const scenarios = createPlanningScenarios(store, { now });
    scenarios.save({ name: 'The admin’s plan', values: {}, currency: 'EUR' });
    asViewer({ id: 'sam', role: 'member', mode: 'me' }, () => {
      assert.deepEqual(scenarios.list().scenarios, []);
      scenarios.save({ name: 'Sam’s plan', values: { rate: 5 }, currency: 'EUR' });
      assert.deepEqual(
        scenarios.list().scenarios.map(s => s.name),
        ['Sam’s plan'],
      );
    });
    assert.deepEqual(
      scenarios.list().scenarios.map(s => s.name),
      ['The admin’s plan'],
    );
  }));
