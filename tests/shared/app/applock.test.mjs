// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone app's lock asks as the app opens and after a while away, never when it is turned off.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AWAY_MS, shouldLock } from '../../../shared/app/applock.mjs';

test('the app lock asks on opening and after a while away, and never when it is off', () => {
  assert.equal(shouldLock({ enabled: true, opening: true }), true);
  assert.equal(shouldLock({ enabled: false, opening: true }), false);
  assert.equal(shouldLock({ enabled: true, hiddenAt: 1_000, now: 1_000 + AWAY_MS - 1 }), false);
  assert.equal(shouldLock({ enabled: true, hiddenAt: 1_000, now: 1_000 + AWAY_MS }), true);
  assert.equal(shouldLock({ enabled: false, hiddenAt: 1_000, now: 1_000 + AWAY_MS * 10 }), false);
  assert.equal(shouldLock({ enabled: true, hiddenAt: 9_000, now: 5_000 }), true, 'the clock was set back');
  assert.equal(shouldLock({ enabled: true, hiddenAt: null, now: 5_000 }), false);
});
