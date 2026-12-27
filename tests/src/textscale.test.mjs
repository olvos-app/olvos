// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone's system text size on the app's text-size steps, and the larger of the two settings winning.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { beyondSteps, shownStep, stepForScale } from '../../src/lib/textscale.mjs';

test('the system text size maps onto the app steps, Extra large the largest step', () => {
  // Android font scales.
  assert.equal(stepForScale(0.85), 'small');
  assert.equal(stepForScale(1), 'default');
  assert.equal(stepForScale(1.15), 'large');
  assert.equal(stepForScale(1.3), 'xlarge');
  assert.equal(stepForScale(2), 'xlarge');
  // iPhone body sizes against the default 17 pt: XS, M, XL, XXL, XXXL and the largest accessibility size.
  assert.equal(stepForScale(14 / 17), 'small');
  assert.equal(stepForScale(16 / 17), 'default');
  assert.equal(stepForScale(19 / 17), 'large');
  assert.equal(stepForScale(21 / 17), 'large');
  assert.equal(stepForScale(23 / 17), 'xlarge');
  assert.equal(stepForScale(53 / 17), 'xlarge');
  // Nothing usable from the shell: the default.
  for (const bad of [Number.NaN, 0, -1, Infinity]) assert.equal(stepForScale(bad), 'default');
});

test('the larger of the chosen and the system step is shown', () => {
  assert.equal(shownStep('default', 'xlarge'), 'xlarge');
  assert.equal(shownStep('large', 'default'), 'large');
  assert.equal(shownStep('xlarge', 'large'), 'xlarge');
  // A small phone setting doesn't shrink the app's default.
  assert.equal(shownStep('default', 'small'), 'default');
  assert.equal(shownStep('small', 'small'), 'small');
  // In a browser there is no phone setting to hold it up.
  assert.equal(shownStep('small', null), 'small');
  assert.equal(shownStep('large', null), 'large');
});

test('past Extra large the phone’s own size is followed all the way', () => {
  // Up to Extra large's 125% the steps' own sizes stand.
  for (const scale of [0.85, 1, 1.15, 1.25]) assert.equal(beyondSteps(scale), 1.25);
  // Android's largest font scale, and the iPhone's largest accessibility size (53 pt against 17 pt).
  assert.equal(beyondSteps(2), 2);
  assert.equal(beyondSteps(53 / 17), 3.118);
  for (const bad of [Number.NaN, 0, -1, Infinity]) assert.equal(beyondSteps(bad), 1.25);
});
