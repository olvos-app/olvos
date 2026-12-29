// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved overview layout per browser: which widgets, in what order and width (12-column grid). Invalid entries are
// dropped rather than breaking the page.
// Bump the key to drop saved layouts after a change to their shape.
const LAYOUT_KEY = 'olvos-overview-layout-v4';

export function defaultLayout(widgets) {
  const layout = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const w of widgets) {
    if (x + w.w > 12) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    layout.push({ i: w.id, x, y, w: w.w, h: w.h });
    x += w.w;
    rowHeight = Math.max(rowHeight, w.h);
  }
  return layout;
}

export function normalizeLayout(input, widgets) {
  if (!Array.isArray(input)) return defaultLayout(widgets);
  const known = new Map(widgets.map(w => [w.id, w]));
  const seen = new Set();
  const clamp = (n, min, max, fallback) =>
    Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  const result = [];
  for (const item of input) {
    const widget = known.get(item?.i);
    if (!widget || seen.has(item.i)) continue;
    seen.add(item.i);
    const w = clamp(item.w, 3, 12, widget.w);
    // Per-widget options: only the widget's own keys and allowed values survive.
    /** @type {Record<string, string>} */
    const o = {};
    for (const option of widget.options || []) {
      if (option.choices.includes(item.o?.[option.key])) o[option.key] = item.o[option.key];
    }
    result.push({
      i: item.i,
      w,
      h: widget.h,
      x: clamp(item.x, 0, 12 - w, 0),
      y: clamp(item.y, 0, 100000, 0),
      ...(Object.keys(o).length ? { o } : {}),
    });
  }
  return result;
}

export function loadLayout(widgets, storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(LAYOUT_KEY);
    return raw ? normalizeLayout(JSON.parse(raw), widgets) : defaultLayout(widgets);
  } catch {
    return defaultLayout(widgets);
  }
}

const HEIGHTS_KEY = 'olvos-widget-heights-v1';
/** Measured widget heights from the last visit (id → px), so a reload paints the grid where it will end up. */
export function loadHeights(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(HEIGHTS_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([id, h]) => /^[\w-]{1,40}$/.test(id) && Number.isInteger(h) && h >= 40 && h <= 4000)
        .slice(0, 64),
    );
  } catch {
    return {};
  }
}
export function saveHeights(heights, storage = globalThis.localStorage) {
  try {
    storage?.setItem(HEIGHTS_KEY, JSON.stringify(heights));
  } catch {
    // Storage may be full or blocked: the next visit measures again.
  }
}

export function saveLayout(layout, storage = globalThis.localStorage) {
  try {
    storage?.setItem(
      LAYOUT_KEY,
      JSON.stringify(layout.map(({ i, x, y, w, h, o }) => ({ i, x, y, w, h, ...(o ? { o } : {}) }))),
    );
  } catch {
    // Storage unavailable: the layout lasts for this session only.
  }
}

/** Add a widget under the side whose cards end highest. `heights` are the drawn heights, where known. */
export function addWidget(layout, widget, heights = {}, cols = 12) {
  if (layout.some(item => item.i === widget.id)) return layout;
  const w = Math.min(cols, Math.max(1, widget.w));
  const tops = Array(cols).fill(0);
  for (const item of [...layout].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const span = tops.slice(item.x, item.x + item.w);
    const top = span.length ? Math.max(...span) : 0;
    for (let c = item.x; c < Math.min(cols, item.x + item.w); c++) tops[c] = top + (heights[item.i] ?? item.h);
  }
  // Its own width at either edge, or the width of a column already there (a narrow right column takes it narrow); a
  // full-width card stays full width.
  const places = [
    [0, w],
    [cols - w, w],
    ...(w < cols ? layout.filter(item => item.w < cols).map(item => [item.x, Math.min(item.w, cols - item.x)]) : []),
  ];
  const endOf = ([x, width]) => Math.max(...tops.slice(x, x + width));
  const [x, width] = places.sort(
    (a, b) => endOf(a) - endOf(b) || Math.abs(a[1] - w) - Math.abs(b[1] - w) || a[0] - b[0],
  )[0];
  // Placed at the bottom of the layout's own rows, so the grid pulls it up under that column and nowhere else.
  const bottom = layout.reduce((max, item) => Math.max(max, item.y + item.h), 0);
  return [...layout, { i: widget.id, x, y: bottom, w: width, h: widget.h }];
}

/**
 * Moves a widget one place up (-1) or down (1) in reading order by trading places with its neighbour, so a phone,
 * which shows one column, can reorder without dragging. The two keep their own sizes; when their places can't hold
 * them, every widget is laid out again, row by row, in the new order.
 */
export function moveWidget(layout, id, step) {
  const order = readingOrder(layout);
  const at = order.indexOf(id);
  const other = order[at + step];
  if (at === -1 || !other) return layout;
  const a = layout.find(item => item.i === id);
  const b = layout.find(item => item.i === other);
  const traded = layout.map(item =>
    item.i === id ? { ...item, x: b.x, y: b.y } : item.i === other ? { ...item, x: a.x, y: a.y } : item,
  );
  if (a.w === b.w) return traded;
  order[at] = other;
  order[at + step] = id;
  const items = new Map(layout.map(item => [item.i, item]));
  const places = new Map(defaultLayout(order.map(i => ({ ...items.get(i), id: i }))).map(place => [place.i, place]));
  return layout.map(item => ({ ...item, x: places.get(item.i).x, y: places.get(item.i).y }));
}

/** Reading order for single-column (mobile) rendering. */
export function readingOrder(layout) {
  return [...layout].sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.i);
}

// Ready-made views. Each row is [widget, width] pairs on the 12-column grid.
export const PRESETS = [
  {
    // The hero carries net worth, what was kept, the next step and where it sits; these cards show the months behind it,
    // where spending went, the latest payments, what is due, what moved investments, budgets and goals.
    // Everything else is one tap away in Customize and on its own page.
    id: 'essentials',
    rows: [
      [
        ['moneyFlow', 7],
        ['spending', 5],
      ],
      [
        ['payments', 7, { rows: '3' }],
        ['upcoming', 5, { rows: '3' }],
      ],
      [
        ['change', 7],
        ['budgets', 5],
      ],
      [['goals', 7]],
      [['keys', 12]],
    ],
  },
  {
    id: 'investing',
    rows: [
      [
        ['change', 7],
        ['allocation', 5],
      ],
      [
        ['holdings', 7],
        ['performers', 5],
      ],
      [['monthly', 12]],
      [
        ['crypto', 6],
        ['plan', 6],
      ],
    ],
  },
  {
    // The hero already gives this period's money in, out and kept: the months behind them come first, not those
    // figures again.
    id: 'spending',
    rows: [
      [
        ['moneyFlow', 7],
        ['budgets', 5],
      ],
      [
        ['upcoming', 7],
        ['runway', 5],
      ],
      [
        ['accounts', 7],
        ['debts', 5],
      ],
    ],
  },
  {
    id: 'planning',
    rows: [
      [['keys', 12]],
      [
        ['fire', 6],
        ['goals', 6],
      ],
      // Key numbers already carry the runway: the year ahead sits beside the plan instead.
      [
        ['plan', 6],
        ['outlook', 6],
      ],
      [['monthly', 12]],
      [['debts', 12]],
    ],
  },
];
/** The fixed Simple layout: the short Essentials answer, without Customize, other views or the ratios of Key numbers. */
export const SIMPLE_PRESET = 'simple';
const TECHNICAL = new Set(['keys']);
const SIMPLE_ROWS = PRESETS[0].rows.filter(row => !row.every(([id]) => TECHNICAL.has(id)));

/** The heading slot where the Dashboard puts its view picker, next to Customize. */
export const VIEW_SLOT = 'overview-view-slot';

const PRESET_KEY = 'olvos-overview-preset';
export const DEFAULT_PRESET = PRESETS[0].id;

/**
 * Places each widget, in order, on the side whose cards end highest, so two columns fill evenly without holes.
 * `heights` maps an id to its height in grid rows; order and widths are kept.
 * @param {{ i: string, x: number, y: number, w: number, h: number }[]} items
 * @param {Record<string, number>} heights
 */
export function packLayout(items, heights, cols = 12) {
  const tops = Array(cols).fill(0);
  const ordered = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  return ordered.map(item => {
    const w = Math.min(cols, Math.max(1, item.w));
    const h = heights[item.i] ?? item.h;
    const candidates = [...new Set([0, cols - w])];
    let best = candidates[0];
    let bestTop = Infinity;
    for (const x of candidates) {
      const top = Math.max(...tops.slice(x, x + w));
      if (top < bestTop) {
        best = x;
        bestTop = top;
      }
    }
    for (let c = best; c < best + w; c++) tops[c] = bestTop + h;
    return { ...item, x: best, y: bestTop, w };
  });
}

/**
 * Cards Everything leaves out because the page above it already shows them: this period's money in, out and kept
 * (the first look's kept line), a second split of what you own beside Where it sits, and the runway Key numbers carry. Each
 * stays in Customize and in the views made for it.
 */
export const SHOWN_ABOVE = new Set(['cashflow', 'allocation', 'runway']);

/** A preset as a layout, or every other widget for "all". */
export function presetLayout(id, widgets) {
  const preset = id === SIMPLE_PRESET ? { rows: SIMPLE_ROWS } : PRESETS.find(p => p.id === id);
  if (!preset) return defaultLayout(widgets.filter(w => !SHOWN_ABOVE.has(w.id)));
  const known = new Map(widgets.map(w => [w.id, w]));
  return preset.rows.flatMap((row, y) => {
    let x = 0;
    return row.flatMap(([i, w, o]) => {
      const widget = known.get(i);
      if (!widget) return [];
      const item = { i, x, y: y * 1000, w, h: widget.h, ...(o ? { o } : {}) };
      x += w;
      return [item];
    });
  });
}

/** The chosen view: a preset id, 'all', or 'custom' for a saved layout. People with a saved layout keep it. */
export function loadPreset(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(PRESET_KEY) ?? (storage?.getItem(LAYOUT_KEY) ? 'custom' : DEFAULT_PRESET);
  } catch {
    return DEFAULT_PRESET;
  }
}

export function savePreset(id, storage = globalThis.localStorage) {
  try {
    storage?.setItem(PRESET_KEY, id);
  } catch {
    // Storage unavailable: the view lasts for this session only.
  }
}

export function hasCustomLayout(storage = globalThis.localStorage) {
  try {
    return Boolean(storage?.getItem(LAYOUT_KEY));
  } catch {
    return false;
  }
}
