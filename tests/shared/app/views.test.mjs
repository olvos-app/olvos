// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved layouts accept bounded, versioned preference data.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { normalizeViews, sectionView } from '../../../shared/app/views.mjs';
test('missing and malformed view preferences recover without replacing old layouts', () => {
  for (const input of [null, [], 'broken', undefined]) assert.deepEqual(normalizeViews(input), {});
  const data = {
    overview: [
      { id: 'one', name: ' Daily ', data: [] },
      { id: 'one', name: 'Duplicate', data: [] },
      { id: 'bad', name: '', data: [] },
    ],
    foreign: [{ id: 'two', name: 'Ignored', data: [] }],
  };
  assert.deepEqual(normalizeViews(data), { overview: [{ id: 'one', name: 'Daily', data: [] }] });
});
test('named views stay within backup limits and section snapshots drop invalid ids', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    id: `view-${i}`,
    name: `View ${i}`,
    data: { order: ['holdings'], hidden: [] },
  }));
  assert.equal(normalizeViews({ investments: entries }).investments.length, 12);
  assert.deepEqual(normalizeViews({ overview: [{ id: 'big', name: 'Big', data: ['x'.repeat(10001)] }] }), {
    overview: [],
  });
  assert.equal(sectionView([]), null);
  assert.deepEqual(sectionView({ order: ['holdings', 'holdings', 9], hidden: [null, 'chart'] }), {
    order: ['holdings'],
    hidden: ['chart'],
  });
});

test('named views keep a clean chart-style snapshot', () => {
  const view = {
    id: 'a',
    name: 'Bars',
    data: {},
    chartStyles: { 'Net worth': 'bars', bad: 5, ['k'.repeat(241)]: 'line', long: 'x'.repeat(17) },
  };
  assert.deepEqual(normalizeViews({ overview: [view] }).overview[0].chartStyles, { 'Net worth': 'bars' });
  assert.equal('chartStyles' in normalizeViews({ overview: [{ id: 'b', name: 'Old', data: {} }] }).overview[0], false);
  assert.equal(
    'chartStyles' in
      normalizeViews({ overview: [{ id: 'c', name: 'Arr', data: {}, chartStyles: ['bars'] }] }).overview[0],
    false,
  );
});
