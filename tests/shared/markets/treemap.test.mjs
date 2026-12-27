// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Treemap areas match their values, and nothing is drawn for nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { treemapLayout } from '../../../shared/markets/treemap.mjs';

const area = rect => rect.w * rect.h;

test('areas are proportional to values and tile the whole space without overlap', () => {
  const items = [
    { key: 'a', value: 6 },
    { key: 'b', value: 6 },
    { key: 'c', value: 4 },
    { key: 'd', value: 3 },
    { key: 'e', value: 2 },
    { key: 'f', value: 2 },
    { key: 'g', value: 1 },
  ];
  const rects = treemapLayout(items, 600, 400);
  assert.equal(rects.length, items.length);
  const total = items.reduce((s, i) => s + i.value, 0);
  rects.forEach((rect, i) => assert.ok(Math.abs(area(rect) - (items[i].value / total) * 240000) < 1e-6, items[i].key));
  assert.ok(Math.abs(rects.reduce((s, r) => s + area(r), 0) - 240000) < 1e-6);
  for (const rect of rects) {
    assert.ok(rect.x >= -1e-9 && rect.y >= -1e-9 && rect.x + rect.w <= 600 + 1e-9 && rect.y + rect.h <= 400 + 1e-9);
    for (const other of rects) {
      if (other === rect) continue;
      const overlap =
        Math.max(0, Math.min(rect.x + rect.w, other.x + other.w) - Math.max(rect.x, other.x)) *
        Math.max(0, Math.min(rect.y + rect.h, other.y + other.h) - Math.max(rect.y, other.y));
      assert.ok(overlap < 1e-6, `${rect.key} overlaps ${other.key}`);
    }
  }
});

test('rectangles stay close to square: the largest item never becomes a thin strip', () => {
  const rects = treemapLayout(
    Array.from({ length: 8 }, (_, i) => ({ key: String(i), value: 8 - i })),
    400,
    300,
  );
  const ratio = rect => Math.max(rect.w / rect.h, rect.h / rect.w);
  assert.ok(ratio(rects[0]) < 2.5, `largest aspect ${ratio(rects[0])}`);
  assert.ok(
    rects.every(rect => ratio(rect) < 4),
    'no sliver',
  );
});

test('zero, negative and empty inputs draw nothing rather than something wrong', () => {
  assert.deepEqual(treemapLayout([], 100, 100), []);
  assert.deepEqual(treemapLayout([{ key: 'a', value: 0 }], 100, 100), []);
  const rects = treemapLayout(
    [
      { key: 'a', value: 5 },
      { key: 'b', value: -5 },
    ],
    100,
    100,
  );
  assert.equal(rects.length, 1);
  assert.deepEqual(rects[0], { key: 'a', x: 0, y: 0, w: 100, h: 100 });
  assert.deepEqual(treemapLayout([{ key: 'a', value: 1 }], 0, 100), []);
});
