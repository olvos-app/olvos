// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which level of detail a browser starts with: simple, unless it has already arranged a page.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readDetail } from '../../src/lib/detail.mjs';
import { claim, KEPT_FOR, whose } from '../../src/lib/keptfor.mjs';

// The level is one of a person's synced choices: this page is the admin's, and so are the copies below.
const ME = whose('', 'admin');
await claim({ getItem: () => ME }, ME, { confirm: async () => true });
const storage = entries => ({ getItem: key => ({ [KEPT_FOR]: ME, ...entries })[key] ?? null });

test('a new browser starts simple', () => {
  assert.equal(readDetail(storage({})), 'simple');
  assert.equal(readDetail(undefined), 'simple');
});
test('a saved level wins', () => {
  assert.equal(readDetail(storage({ 'olvos-detail': 'advanced' })), 'advanced');
  assert.equal(readDetail(storage({ 'olvos-detail': 'simple', 'olvos-overview-preset': 'investing' })), 'simple');
  assert.equal(readDetail(storage({ 'olvos-detail': 'bogus' })), 'simple');
});
test('a browser that already arranged a page keeps the full interface', () => {
  assert.equal(readDetail(storage({ 'olvos-overview-preset': 'investing' })), 'advanced');
  assert.equal(readDetail(storage({ 'olvos-page-layouts': '{"investments":{"preset":"returns"}}' })), 'advanced');
  assert.equal(readDetail(storage({ 'olvos-page-layouts': '{}' })), 'simple');
});
test('a storage that throws means simple', () => {
  assert.equal(
    readDetail({
      getItem() {
        throw Error('blocked');
      },
    }),
    'simple',
  );
});
