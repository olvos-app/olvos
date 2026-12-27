// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The figures a person plans with: kept as plain numbers, on the server, for any device.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  createPlanningProfile,
  PLANNING_KEY,
  profileFrom,
  validateProfile,
  valuesOf,
} from '../../../server/planning/planningprofile.mjs';
import { createStore } from '../../../server/storage/store.mjs';

test('age is kept as a birth year, so a later year plans with the right age', () => {
  const stored = profileFrom({ age: 41, retireAge: 60, rate: 6.5 }, 2026);
  assert.deepEqual(stored, { values: { retireAge: 60, rate: 6.5 }, birthYear: 1985 });
  assert.deepEqual(valuesOf(stored, 2026), { retireAge: 60, rate: 6.5, age: 41 });
  assert.equal(valuesOf(stored, 2030).age, 45);
  // Without an age, none is made up.
  assert.equal('age' in valuesOf(profileFrom({ rate: 5 }, 2026), 2026), false);
  assert.deepEqual(valuesOf(null, 2026), {});
});

test('per-account values (a locked account’s own return) are kept like any other', () => {
  // Planning writes these as lockedRate:<account id>; an account id is any text.
  const stored = profileFrom({ age: 40, 'lockedRate:pension-1': 3.5, 'lockedRate:Δ fund 2': 2 }, 2026);
  assert.equal(stored.values['lockedRate:pension-1'], 3.5);
  assert.equal(valuesOf(stored, 2026)['lockedRate:Δ fund 2'], 2);
  for (const bad of ['lockedRate:', ':x', `lockedRate:${'x'.repeat(121)}`, 'lockedRate:a\nb', '1x:y']) {
    assert.throws(() => profileFrom({ [bad]: 1 }, 2026), /./, bad);
  }
});

test('only plain numbers under simple names are kept', () => {
  for (const bad of [
    { rate: '7' },
    { rate: Number.NaN },
    { rate: Infinity },
    { 'a.b': 1 },
    { __proto__x: 1, ['x'.repeat(41)]: 1 },
    { age: 200 },
    { age: -1 },
  ]) {
    assert.throws(() => profileFrom(bad, 2026), /./, JSON.stringify(bad));
  }
  assert.throws(() => profileFrom(null, 2026));
  // A value too large names its field, so the page can say which one keeps the profile from saving.
  assert.throws(() => profileFrom({ savings: 2e13 }, 2026), /"savings"/);
  assert.throws(() => profileFrom(Object.fromEntries(Array.from({ length: 121 }, (_, i) => [`k${i}`, i])), 2026));
  assert.throws(() => validateProfile({ values: {}, birthYear: 1500 }));
  assert.throws(() => validateProfile({ values: { age: 30 } }), 'age is never stored as such');
});

test('saved on the server and read back by any device', () => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-planning-'));
  const store = createStore(dir);
  try {
    const profile = createPlanningProfile(store, { now: () => new Date('2026-11-09T10:00:00Z') });
    assert.deepEqual(profile.get(), { saved: false, values: {}, updatedAt: null, data: store.dataId() });
    const saved = profile.save({ values: { age: 38, spend: 2500 } });
    assert.deepEqual(saved.values, { spend: 2500, age: 38 });
    assert.equal(store.cache.get(PLANNING_KEY).birthYear, 1988);
    const later = createPlanningProfile(store, { now: () => new Date('2028-02-01T10:00:00Z') });
    assert.equal(later.get().values.age, 40);
    assert.equal(later.get().saved, true);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a save from a page that read what was erased or restored since is refused, over a restart too', () => {
  const dir = mkdtempSync(join(tmpdir(), 'olvos-planning-'));
  let store = createStore(dir);
  try {
    const before = createPlanningProfile(store).get().data;
    createPlanningProfile(store).save({ values: { rate: 5 }, data: before });
    store.close();
    // The same data after a restart: the page still open may save.
    store = createStore(dir);
    const profile = createPlanningProfile(store);
    assert.equal(profile.get().data, before);
    profile.save({ values: { rate: 6 }, data: before });
    const copy = store.backup.snapshot();
    assert.ok(!JSON.stringify(copy).includes(before), 'no backup carries the name');

    store.erase();
    const refused = error => error.status === 409 && error.data.reason === 'replaced';
    assert.throws(() => profile.save({ values: { rate: 7 }, data: before }), refused);
    assert.deepEqual(profile.get().values, {});
    const erased = profile.get().data;
    store.transaction(() => store.backup.replace(copy));
    assert.throws(() => profile.save({ values: { rate: 7 }, data: erased }), refused);
    assert.throws(() => profile.save({ values: { rate: 7 }, data: before }), refused);
    assert.deepEqual(profile.get().values, { rate: 6 });
    profile.save({ values: { rate: 8 }, data: profile.get().data });
    assert.deepEqual(profile.get().values, { rate: 8 });
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
