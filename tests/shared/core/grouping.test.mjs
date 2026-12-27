// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Thousands separators: accepted where thousands go, and refused where a typo would be read as grouping.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupsValid, spacedValid } from '../../../shared/core/grouping.mjs';

test('groups of three, lakh and crore groups, and plain digits pass', () => {
  for (const whole of ['1,234', '1,234,567', '12,34,567', '1,00,000', '1234567', '']) {
    assert.equal(groupsValid(whole, ','), true, whole);
  }
  assert.equal(groupsValid('1.234.567', '.'), true);
  assert.equal(groupsValid('1234', null), true);
});

test('a separator anywhere else is refused', () => {
  for (const whole of ['1,23', '12,34,56', '1,2,3', '1,,234', ',234', '1,234,', '1234,567']) {
    assert.equal(groupsValid(whole, ','), false, whole);
  }
  assert.equal(groupsValid('1x234', '.'), false, 'the dot is the separator, not any character');
  assert.equal(groupsValid('1,234', null), false, 'no separator expected');
});

test('a space or an apostrophe stands only before three digits', () => {
  for (const text of ['1 234 567', "1'234.50", '1’234', ' 12 ', '1 234,5']) assert.equal(spacedValid(text), true, text);
  for (const text of ['12 34', '1 2345', "1'23", '1  234']) assert.equal(spacedValid(text), false, text);
});
