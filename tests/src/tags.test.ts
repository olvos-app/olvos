// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Tags typed in one field: any keyboard's comma parts them, and a saved tag is never cut in two.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tagsIn } from '../../src/lib/tags.ts';

test('every keyboard’s comma parts tags', () => {
  assert.deepEqual(tagsIn('income, growth，long term、watch، '), ['income', 'growth', 'long term', 'watch']);
});

test('a tag saved with such a comma stays one tag, and new ones beside it are still parted', () => {
  const saved = ['收入，增长', 'income'];
  assert.deepEqual(tagsIn(saved.join(', '), saved), saved);
  assert.deepEqual(tagsIn(`${saved.join(', ')}, a，b`, saved), [...saved, 'a', 'b']);
});
