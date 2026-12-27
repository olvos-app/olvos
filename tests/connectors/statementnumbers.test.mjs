// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Numbers as statement files write them (server/connectors/lib/numbers.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readNumber } from '../../server/connectors/lib/numbers.mjs';

test('the last separator starts the decimals, and thousands must be well formed', () => {
  for (const [text, value] of [
    ['1500', 1500],
    ['1.5', 1.5],
    ['1,5', 1.5],
    ['0,125', 0.125],
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1,234,567', 1234567],
    ['1.234.567,8', 1234567.8],
    ['1 234,50', 1234.5],
    ['-2,5', -2.5],
    ['.5', 0.5],
  ]) {
    assert.deepEqual(readNumber(text), { value, ambiguous: false }, text);
  }
  for (const text of ['', '1,2,3', '12,34.5', '1.2.3', 'ten', '1e5', '-', null]) {
    assert.deepEqual(readNumber(text), { value: null, ambiguous: false }, String(text));
  }
});

test('a comma before three digits is asked about, unless the file is known to group thousands so', () => {
  assert.deepEqual(readNumber('1,500'), { value: null, ambiguous: true });
  assert.equal(readNumber('1,500', { commaGroups: true }).value, 1500);
});
