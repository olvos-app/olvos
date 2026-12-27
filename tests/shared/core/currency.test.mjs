// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Amounts fitted to the decimals their currency has.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fitted } from '../../../shared/core/currency.mjs';

test('extra decimals are rounded to the currency, halves away from zero, never refused', () => {
  assert.equal(fitted('12.3456', 'USD'), '12.35');
  assert.equal(fitted('-0.125', 'EUR'), '-0.13');
  assert.equal(fitted('-0.004', 'EUR'), '0.00');
  assert.equal(fitted('100.0', 'JPY'), '100');
  assert.equal(fitted('0.12345678', 'USD'), '0.12');
  assert.equal(fitted(String(0.1 + 0.2), 'EUR'), '0.30');
  assert.equal(fitted('1e-7', 'EUR'), '0.00');
  assert.equal(fitted('10.00', 'EUR'), '10.00');
  assert.equal(fitted('x', 'EUR'), 'x');
});
