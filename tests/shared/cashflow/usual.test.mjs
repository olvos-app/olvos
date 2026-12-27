// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A figure against its usual: which way, by how much, and whether that is good.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { againstUsual } from '../../../shared/cashflow/usual.mjs';

test('a figure against usual: direction, size in percent, and whether that is good news', () => {
  assert.deepEqual(againstUsual(1_150, 1_000, { higherIsGood: false }), {
    text: '+15% vs usual',
    direction: 'up',
    good: false,
  });
  assert.deepEqual(againstUsual(900, 1_000, { higherIsGood: true }), {
    text: '−10% vs usual',
    direction: 'down',
    good: false,
  });
  assert.deepEqual(againstUsual(1_020, 1_000, { higherIsGood: true }), { text: 'About usual', direction: 'flat' });
  assert.equal(againstUsual(100, null, { higherIsGood: true }), null);
  assert.equal(againstUsual(100, 0, { higherIsGood: true }), null, 'no usual to compare with');
  assert.deepEqual(againstUsual(-200, -100, { higherIsGood: true, label: 'last month' }), {
    text: '−100% vs last month',
    direction: 'down',
    good: false,
  });
});
