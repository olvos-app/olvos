// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Squarified treemap layout (Bruls, Huizing and van Wijk, 2000): areas proportional to values, kept near square.

/**
 * @param {{ key: string, value: number }[]} items positive values; zero or negative ones are left out
 * @param {number} width
 * @param {number} height
 * @returns {{ key: string, x: number, y: number, w: number, h: number }[]} in the items' order
 */
export function treemapLayout(items, width, height) {
  const rows = items.filter(item => item.value > 0);
  const total = rows.reduce((sum, item) => sum + item.value, 0);
  if (!rows.length || !(total > 0) || !(width > 0) || !(height > 0)) return [];
  const scale = (width * height) / total;
  const sorted = [...rows].sort((a, b) => b.value - a.value).map(item => ({ key: item.key, area: item.value * scale }));
  const placed = new Map();
  let x = 0,
    y = 0,
    w = width,
    h = height;
  let row = [];
  const worst = (list, side) => {
    const sum = list.reduce((s, item) => s + item.area, 0);
    const max = Math.max(...list.map(item => item.area));
    const min = Math.min(...list.map(item => item.area));
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };
  const lay = list => {
    const sum = list.reduce((s, item) => s + item.area, 0);
    const horizontal = w >= h; // the row runs along the shorter side
    if (horizontal) {
      const rowWidth = sum / h;
      let offset = y;
      for (const item of list) {
        const itemHeight = item.area / rowWidth;
        placed.set(item.key, { key: item.key, x, y: offset, w: rowWidth, h: itemHeight });
        offset += itemHeight;
      }
      x += rowWidth;
      w -= rowWidth;
    } else {
      const rowHeight = sum / w;
      let offset = x;
      for (const item of list) {
        const itemWidth = item.area / rowHeight;
        placed.set(item.key, { key: item.key, x: offset, y, w: itemWidth, h: rowHeight });
        offset += itemWidth;
      }
      y += rowHeight;
      h -= rowHeight;
    }
  };
  for (const item of sorted) {
    const side = Math.min(w, h);
    if (row.length && worst([...row, item], side) > worst(row, side)) {
      lay(row);
      row = [];
    }
    row.push(item);
  }
  if (row.length) lay(row);
  return rows.map(item => placed.get(item.key));
}
