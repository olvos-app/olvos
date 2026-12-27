// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A transaction's tags together with those its rules add.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tagsOf } from '../../../shared/cashflow/tags.mjs';

test("a transaction's tags are its own and its rules', once each, its own first", () => {
  assert.deepEqual(tagsOf({ tags: ['Trip', 'work'], ruleTags: ['trip', 'Streaming'] }), ['Trip', 'work', 'Streaming']);
  assert.deepEqual(tagsOf({ ruleTags: ['Streaming'] }), ['Streaming']);
  assert.deepEqual(tagsOf({ tags: [' ', 7, null, 'Gym '] }), ['Gym']);
  assert.deepEqual(tagsOf({}), []);
  assert.deepEqual(tagsOf(null), []);
});
