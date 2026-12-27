// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which preferences may be kept with the account.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { preferencesProblem, SYNCED_PREFERENCES } from '../../../shared/app/preferences.mjs';

test('only known, short preferences are kept', () => {
  assert.equal(preferencesProblem({ 'olvos-theme': 'dark', 'olvos-accent': 'teal' }), null);
  assert.equal(preferencesProblem({}), null);
  assert.match(preferencesProblem({ 'olvos-hidden': '1' }), /Unknown/, 'hidden amounts stay on the device');
  assert.match(preferencesProblem({ 'olvos-theme': 3 }), /short piece of text/);
  assert.match(preferencesProblem({ 'olvos-theme': 'x'.repeat(1001) }), /short piece of text/);
  assert.match(preferencesProblem(null), /names and values/);
  assert.match(preferencesProblem(['olvos-theme']), /names and values/);
  assert.ok(!SYNCED_PREFERENCES.includes('olvos-sidebar'));
});
