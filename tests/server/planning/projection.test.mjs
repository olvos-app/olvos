// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saving a growth plan to compare with later.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createProjection, validateProjection } from '../../../server/planning/projection.mjs';
import { withStore } from '../../lib/store.mjs';

test('a growth plan is saved as of today, replaced by the next, checked, and cleared', async () => {
  await withStore(store => {
    const projection = createProjection(store, { today: () => '2026-11-11' });
    assert.deepEqual(projection.get(), { projection: null });
    const plan = { currency: 'EUR', start: 20000, monthly: 600, rate: 6, raise: 2, years: 25, savedOn: '1999-01-01' };
    assert.deepEqual(projection.save(plan).projection, { ...plan, savedOn: '2026-11-11' }, 'saved as of today');
    projection.save({ ...plan, monthly: 800 });
    assert.equal(projection.get().projection.monthly, 800, 'one plan at a time');
    assert.throws(() => projection.save({ ...plan, currency: 'XYZ' }), /known currency/);
    assert.throws(() => projection.save({ ...plan, years: 0 }), /years is out of range/);
    assert.equal(
      projection.save({ ...plan, years: 100, rate: 120, monthly: 2e9 }).projection.years,
      100,
      'as Growth takes',
    );
    assert.throws(() => projection.save({ ...plan, years: 101 }), /years is out of range/);
    assert.throws(() => projection.save({ ...plan, start: -1 }), /start is out of range/);
    assert.equal(validateProjection({ ...plan }).savedOn, '1999-01-01', 'a restore keeps the day it was saved');
    assert.throws(() => validateProjection({ ...plan, savedOn: 'soon' }), /day it was saved/);
    assert.deepEqual(projection.clear(), { projection: null });
    assert.deepEqual(projection.get(), { projection: null });
  });
});
