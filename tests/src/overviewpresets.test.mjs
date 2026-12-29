// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview's layouts: no gaps, no figure twice, and a saved layout that survives bad storage.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  loadHeights,
  moveWidget,
  normalizeLayout,
  packLayout,
  presetLayout,
  PRESETS,
  readingOrder,
  saveHeights,
  SHOWN_ABOVE,
} from '../../src/pages/overview/layout.mjs';

// Widget heights follow their content and the grid packs upwards, so a card can only fill the space under the cards
// above when it sits on the same columns. A row on other column edges leaves holes, unless a full-width row parts them.
test('every overview preset keeps its columns from row to row, so no card leaves a hole', () => {
  const edges = row => {
    let x = 0;
    return row.map(([, w]) => (x += w)).slice(0, -1);
  };
  for (const preset of PRESETS) {
    let columns = null;
    for (const row of preset.rows) {
      const width = row.reduce((s, [, w]) => s + w, 0);
      assert.ok(width <= 12, `${preset.id}: a row wider than the grid`);
      if (row.length === 1 && width === 12) {
        columns = null; // a full-width row starts afresh
        continue;
      }
      const these = edges(row);
      // A row narrower than the rest (a single card) only needs its own edge to be one of the columns.
      if (columns && these.length) {
        assert.deepEqual(these, columns, `${preset.id}: ${row.map(([i]) => i).join(', ')} is on other columns`);
      }
      if (these.length) columns = these;
    }
  }
});

test('Everything fills two columns evenly by measured height, keeping order and widths', async () => {
  const items = [
    { i: 'a', x: 0, y: 0, w: 6, h: 1 },
    { i: 'b', x: 6, y: 0, w: 6, h: 1 },
    { i: 'c', x: 0, y: 1, w: 6, h: 1 },
    { i: 'd', x: 6, y: 1, w: 6, h: 1 },
    { i: 'e', x: 0, y: 2, w: 6, h: 1 },
    { i: 'f', x: 0, y: 3, w: 12, h: 1 },
  ];
  // Left grows tall early: later cards go right until the columns even out.
  const heights = { a: 500, b: 100, c: 100, d: 100, e: 100, f: 50 };
  const placed = Object.fromEntries(packLayout(items, heights).map(p => [p.i, p]));
  assert.deepEqual([placed.a.x, placed.b.x, placed.c.x, placed.d.x, placed.e.x], [0, 6, 6, 6, 6]);
  assert.deepEqual([placed.b.y, placed.c.y, placed.d.y, placed.e.y], [0, 100, 200, 300]);
  // A full-width card starts below both columns, never over one.
  assert.equal(placed.f.x, 0);
  assert.equal(placed.f.y, 500);
  // Mixed widths (7 and 5) never overlap.
  const mixed = packLayout(
    [
      { i: 'p', x: 0, y: 0, w: 7, h: 1 },
      { i: 'q', x: 7, y: 0, w: 5, h: 1 },
      { i: 'r', x: 0, y: 1, w: 6, h: 1 },
    ],
    { p: 300, q: 100, r: 50 },
  );
  const r = mixed.find(m => m.i === 'r');
  // Both sides reach under the 7-wide card (columns 0 to 6), so both start at 300: a tie goes left.
  assert.equal(r.x, 0);
  assert.equal(r.y, 300, 'never overlapping the 7-wide card');
});

test('every preset names only widgets that exist, and every widget has a file in the registry', () => {
  const root = new URL('../../src/', import.meta.url);
  const named = Object.keys(JSON.parse(readFileSync(new URL('i18n/en/overview.json', root), 'utf8')).widgets);
  const registry = readFileSync(new URL('pages/overview/widgets/index.ts', root), 'utf8');
  for (const preset of PRESETS) {
    for (const row of preset.rows) {
      for (const [id] of row) assert.ok(named.includes(id), `${preset.id}: no widget called "${id}"`);
    }
  }
  // Each name in the language file is a widget the registry lists (its definition carries the id).
  const files = [...registry.matchAll(/from '\.\/(\w+)';/g)].map(m => m[1]).filter(f => f !== 'shared');
  const ids = files.map(
    f => readFileSync(new URL(`pages/overview/widgets/${f}.tsx`, root), 'utf8').match(/id: '([\w-]+)'/)[1],
  );
  assert.deepEqual([...ids].sort(), [...named].sort());
});

// Each breakdown once: a view never shows a figure twice, from two cards or from a card and the hero above them.
test('no preset shows a figure twice: the runway beside Key numbers, or the hero’s money in and out again', () => {
  for (const preset of PRESETS) {
    const ids = new Set(preset.rows.flat().map(([id]) => id));
    assert.ok(!(ids.has('keys') && ids.has('runway')), `${preset.id}: Key numbers already carry the runway`);
    assert.ok(!ids.has('cashflow'), `${preset.id}: the hero already shows this period's money in, out and kept`);
  }
});

test('Everything leaves out the cards the page above already shows, and only those', () => {
  const widgets = ['keys', 'runway', 'cashflow', 'allocation', 'holdings'].map(id => ({ id, w: 6, h: 4 }));
  const ids = presetLayout('all', widgets).map(item => item.i);
  assert.deepEqual(ids, ['keys', 'holdings']);
  // The hero shows money in and out on every view, so no preset repeats it; every other card has a view made for it.
  const nowhere = [...SHOWN_ABOVE].filter(id => !PRESETS.some(p => p.rows.flat().some(([i]) => i === id)));
  assert.deepEqual(nowhere, ['cashflow']);
});
test('overview layouts recover from corrupt storage and keep widgets unique and in bounds', async () => {
  const { defaultLayout, normalizeLayout, addWidget, readingOrder, loadLayout } =
    await import('../../src/pages/overview/layout.mjs');
  const widgets = [
    { id: 'a', w: 7, h: 10 },
    { id: 'b', w: 5, h: 10 },
    { id: 'c', w: 6, h: 8 },
  ];
  const base = defaultLayout(widgets);
  assert.deepEqual(
    base.map(i => [i.i, i.x, i.y]),
    [
      ['a', 0, 0],
      ['b', 7, 0],
      ['c', 0, 10],
    ],
  );
  const repaired = normalizeLayout(
    [{ i: 'a', x: 50, y: -3, w: 99, h: 0 }, { i: 'a' }, { i: 'gone', x: 0, y: 0, w: 4, h: 6 }],
    widgets,
  );
  assert.deepEqual(repaired, [{ i: 'a', w: 12, h: 10, x: 0, y: 0 }]);
  assert.deepEqual(normalizeLayout('nonsense', widgets), base);
  const added = addWidget(repaired, widgets[2]);
  assert.deepEqual(added.at(-1), { i: 'c', x: 0, y: 10, w: 6, h: 8 });
  assert.equal(addWidget(added, widgets[2]), added);
  // A new card goes under the shorter column: the right one here, ending at 4 beside the left's 10 (the grid pulls it
  // up from the bottom); drawn heights, where known, decide over saved ones.
  const twoColumns = [
    { i: 'a', x: 0, y: 0, w: 6, h: 10 },
    { i: 'b', x: 6, y: 0, w: 6, h: 4 },
  ];
  assert.deepEqual(addWidget(twoColumns, { id: 'd', w: 6, h: 5 }).at(-1), { i: 'd', x: 6, y: 10, w: 6, h: 5 });
  assert.deepEqual(addWidget(twoColumns, { id: 'e', w: 12, h: 5 }).at(-1), { i: 'e', x: 0, y: 10, w: 12, h: 5 });
  assert.equal(addWidget(twoColumns, { id: 'f', w: 6, h: 5 }, { a: 100, b: 300 }).at(-1).x, 0);
  // A narrow right column takes a new card at its own width.
  const wideAndNarrow = [
    { i: 'a', x: 0, y: 0, w: 8, h: 10 },
    { i: 'b', x: 8, y: 0, w: 4, h: 4 },
  ];
  assert.deepEqual(addWidget(wideAndNarrow, { id: 'g', w: 6, h: 5 }).at(-1), { i: 'g', x: 8, y: 10, w: 4, h: 5 });
  assert.deepEqual(
    readingOrder([
      { i: 'z', x: 6, y: 0 },
      { i: 'y', x: 0, y: 0 },
      { i: 'x', x: 0, y: 4 },
    ]),
    ['y', 'z', 'x'],
  );
  assert.deepEqual(loadLayout(widgets, { getItem: () => '{broken' }), base);
});

test('a phone moves a widget a place up or down by trading places, sizes kept', async () => {
  const layout = [
    { i: 'a', x: 0, y: 0, w: 6, h: 4 },
    { i: 'b', x: 6, y: 0, w: 6, h: 3 },
    { i: 'c', x: 0, y: 4, w: 12, h: 5 },
  ];
  assert.deepEqual(readingOrder(moveWidget(layout, 'c', -1)), ['a', 'c', 'b']);
  // Places that can't hold the two widths are laid out again: every widget stays on the grid, at its own size.
  const places = moved => moved.map(({ i, x, y, w }) => [i, x, y, w]);
  assert.deepEqual(places(moveWidget(layout, 'c', -1)), [
    ['a', 0, 0, 6],
    ['b', 0, 9, 6],
    ['c', 0, 4, 12],
  ]);
  const uneven = [
    { i: 'flow', x: 0, y: 0, w: 7, h: 10, o: { rows: '3' } },
    { i: 'spending', x: 7, y: 0, w: 5, h: 10 },
    { i: 'goals', x: 0, y: 10, w: 7, h: 6 },
  ];
  const down = moveWidget(uneven, 'flow', 1);
  assert.deepEqual(places(down), [
    ['flow', 5, 0, 7],
    ['spending', 0, 0, 5],
    ['goals', 0, 10, 7],
  ]);
  assert.deepEqual(down[0].o, { rows: '3' });
  assert.deepEqual(places(moveWidget(down, 'flow', -1)), places(uneven));
  assert.deepEqual(readingOrder(moveWidget(layout, 'a', 1)), ['b', 'a', 'c']);
  // At either end, and for a widget not there, nothing moves.
  assert.equal(moveWidget(layout, 'a', -1), layout);
  assert.equal(moveWidget(layout, 'c', 1), layout);
  assert.equal(moveWidget(layout, 'zz', 1), layout);
});

test('remembered widget heights are validated, bounded and survive broken storage', async () => {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  saveHeights({ keys: 120, change: 480 }, storage);
  assert.deepEqual(loadHeights(storage), { keys: 120, change: 480 });
  storage.setItem(
    'olvos-widget-heights-v1',
    JSON.stringify({ ok: 300, tiny: 2, huge: 9999, odd: 1.5, 'bad id!': 100, list: [1] }),
  );
  assert.deepEqual(loadHeights(storage), { ok: 300 });
  assert.deepEqual(loadHeights({ getItem: () => '{broken' }), {});
  assert.deepEqual(loadHeights({ getItem: () => '[1,2]' }), {});
  assert.deepEqual(loadHeights(undefined), {});
  saveHeights(
    { a: 1 },
    {
      getItem: () => null,
      setItem: () => {
        throw Error('full');
      },
    },
  );
});

test('widget options survive a reload; unknown keys and values are dropped', async () => {
  const widgets = [{ id: 'list', w: 6, h: 10, options: [{ key: 'rows', default: '6', choices: ['6', '12'] }] }];
  assert.deepEqual(
    normalizeLayout([{ i: 'list', x: 0, y: 0, w: 6, h: 10, o: { rows: '12', evil: 'x' } }], widgets)[0].o,
    { rows: '12' },
  );
  assert.equal(normalizeLayout([{ i: 'list', x: 0, y: 0, w: 6, h: 10, o: { rows: '999' } }], widgets)[0].o, undefined);
});
