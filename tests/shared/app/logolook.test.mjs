// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How a logo is framed, judged from its pixels: badge, single-colour mark, or picture on a plate.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { logoLook } from '../../../shared/markets/logolook.mjs';

const SIZE = 32;
/** A 32 by 32 image from a rule: `paint(x, y)` gives [r, g, b, a] or null for a clear pixel. */
function image(paint) {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const colour = paint(x, y);
      if (colour) data.set(colour, (y * SIZE + x) * 4);
    }
  }
  return logoLook(data, SIZE, SIZE);
}
const ORANGE = [247, 147, 26, 255];
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const inCircle = (x, y) => (x - 15.5) ** 2 + (y - 15.5) ** 2 <= 16 ** 2;
// A wordmark: a band across the middle, clear above and below.
const band = (x, y) => y >= 13 && y <= 18 && x >= 2 && x <= 29;

const look = (fit, plate, ink = null, tint) => ({ fit, plate, ...(tint ? { tint } : {}), ink });
const key = result => ({
  fit: result.fit,
  plate: result.plate,
  ...(result.tint ? { tint: result.tint } : {}),
  ink: result.ink,
});
const RED = [150, 20, 30, 255];
const GREEN = [118, 185, 0, 255];
const YELLOW = [250, 220, 40, 255];

test('a badge fills the frame: a filled circle (a coin) or a filled square (an app icon), whatever its colours', () => {
  // A circle is its own disc: nothing behind it. A square in colour or a dark one is shown as it is, on the plate.
  assert.deepEqual(key(image((x, y) => (inCircle(x, y) ? ORANGE : null))), look('fill', 'none'));
  assert.deepEqual(key(image(x => (x < 16 ? RED : GREEN))), look('fill', 'light'));
  assert.deepEqual(key(image(() => BLACK)), look('fill', 'light'));
  assert.deepEqual(key(image((x, y) => (inCircle(x, y) ? WHITE : null))), look('fill', 'none'));
  // A coloured mark on its own white square keeps its colours.
  assert.deepEqual(
    key(image((x, y) => (Math.abs(x - 16) < 6 && Math.abs(y - 16) < 8 ? RED : WHITE))),
    look('fill', 'light'),
  );
});

test('a round badge drawn off-centre or short of its square (a coin with a shadow under it) is centred and enlarged', () => {
  // The whole square: nothing to correct.
  assert.deepEqual(image((x, y) => (inCircle(x, y) ? ORANGE : null)).zoom, { scale: 1, x: 0, y: 0 });
  // A circle 30 across in a 32 square, its top at the top edge: one pixel up from the middle, 32/30 too small.
  const coin = image((x, y) => ((x - 16) ** 2 + (y - 15) ** 2 <= 15 ** 2 ? ORANGE : null));
  assert.equal(coin.plate, 'none');
  assert.ok(coin.zoom.scale > 1.02 && coin.zoom.scale <= 1.15, String(coin.zoom.scale));
  assert.ok(coin.zoom.y > 0 && coin.zoom.y < 6, String(coin.zoom.y));
  assert.ok(Math.abs(coin.zoom.x) < 3.2, String(coin.zoom.x));
});

test('a black mark on its own white square is redrawn pale on dark, like the black marks on a clear background', () => {
  assert.deepEqual(
    key(image((x, y) => (Math.abs(x - 16) < 6 && Math.abs(y - 16) < 8 ? BLACK : WHITE))),
    look('fill', 'dark', 'invert'),
  );
  // Mostly black with a little white is a dark tile, not a mark on white: left alone.
  assert.deepEqual(
    key(image((x, y) => (Math.abs(x - 16) < 3 && Math.abs(y - 16) < 3 ? WHITE : BLACK))),
    look('fill', 'light'),
  );
});

test('a mark in one colour on a clear background is drawn in white on a disc of its colour', () => {
  assert.deepEqual(key(image((x, y) => (band(x, y) ? RED : null))), look('mark', 'tint', 'white', 'rgb(150, 20, 30)'));
  assert.deepEqual(
    key(image((x, y) => (x >= 20 && y >= 10 && y <= 21 ? GREEN : null))),
    look('mark', 'tint', 'white', 'rgb(118, 185, 0)'),
  );
  // A light colour takes a dark mark: white on yellow can't be read.
  assert.deepEqual(
    key(image((x, y) => (band(x, y) ? YELLOW : null))),
    look('mark', 'tint', 'dark', 'rgb(250, 220, 40)'),
  );
  // Black, or a grey: white on the dark plate.
  assert.deepEqual(key(image((x, y) => (band(x, y) ? BLACK : null))), look('mark', 'dark', 'white'));
  assert.deepEqual(key(image((x, y) => (band(x, y) ? [40, 44, 48, 255] : null))), look('mark', 'dark', 'white'));
  // Nearby shades of one colour still count as one.
  assert.equal(image((x, y) => (band(x, y) ? [150 - x, 20 + (x % 5), 30, 255] : null)).plate, 'tint');
});

test('a mark in several colours keeps them on the pale plate; one drawn in white keeps the dark plate', () => {
  assert.deepEqual(key(image((x, y) => (band(x, y) ? (x < 16 ? RED : GREEN) : null))), look('mark', 'light'));
  // Pale lettering with a little colour under it (most of what is drawn is white): the dark plate, colours kept.
  assert.deepEqual(
    key(image((x, y) => (band(x, y) ? WHITE : y >= 22 && y <= 23 && x > 6 && x < 26 ? ORANGE : null))),
    look('mark', 'dark'),
  );
  // A coloured mark with white parts of its own would lose them if turned to one tone: kept as it is.
  assert.deepEqual(key(image((x, y) => (band(x, y) ? (x < 22 ? RED : WHITE) : null))), look('mark', 'light'));
});

test('an image with nothing drawn is treated as a mark on the usual plate, and faint pixels are not counted', () => {
  assert.deepEqual(key(image(() => null)), look('mark', 'light'));
  assert.deepEqual(key(image(() => [255, 255, 255, 40])), look('mark', 'light'));
});

test('a wide logo (a symbol over a long bar) is no badge: it sits on the plate, at full width', () => {
  const BLUE = [20, 40, 140, 255];
  // The top half clear but for a red symbol at the left; a blue bar across the lower half, edge to edge.
  // (White lettering in the bar, as a name written on it.)
  const wide = image((x, y) =>
    y >= 12 ? (y >= 17 && y <= 24 && x >= 10 && x % 3 === 0 ? WHITE : BLUE) : x <= 9 && y >= 1 ? RED : null,
  );
  assert.deepEqual(key(wide), look('fill', 'light'));
  assert.equal(wide.zoom, undefined);
  // A filled circle still is one.
  assert.deepEqual(key(image((x, y) => (inCircle(x, y) ? [20, 40, 140, 255] : null))), look('fill', 'none'));
});
