// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The region format is a valid language tag, or the browser's own.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appLocale, setLocale } from '../../../shared/core/locale.mjs';

test('the region format is a canonical tag, or the browser’s when empty or invalid', () => {
  setLocale('de-de');
  assert.equal(appLocale(), 'de-DE');
  assert.equal((1234.5).toLocaleString(appLocale(), { minimumFractionDigits: 2 }), '1.234,50');
  setLocale('not a locale!');
  assert.equal(appLocale(), undefined);
  setLocale('');
  assert.equal(appLocale(), undefined);
});
