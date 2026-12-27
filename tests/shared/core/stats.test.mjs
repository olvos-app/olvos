// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The median the other calculations share.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { median } from '../../../shared/core/stats.mjs';

test('the median is the middle value, or the mean of the middle two, whatever the order', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([10, 2, 9, 1]), 5.5);
  assert.equal(median([7]), 7);
  assert.equal(median([]), NaN);
});

test('values are compared as numbers, and the list given stays as it was', () => {
  const values = [100, 9, 20];
  assert.equal(median(values), 20);
  assert.deepEqual(values, [100, 9, 20]);
});
