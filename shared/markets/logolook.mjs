// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How to show a logo in a round frame, read from its pixels: badges fill the frame, one-colour marks go white on a
// disc of their colour, multicolour marks keep a pale plate, white marks a dark one.

/** A pixel counts as part of the logo from this alpha up, and as pale from this lightness up. */
const SOLID = 128;
const PALE = 0.85;
/** How far, on average, a mark's pixels may sit from their mean colour (0–441) and still be one colour. */
const ONE_COLOUR = 42;
/** Above this lightness a disc colour takes a dark mark, not a white one. */
const LIGHT_DISC = 0.72;

const lightness = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The mean colour of some pixels and how far they sit from it on average. */
function spread(pixels) {
  const mean = [0, 1, 2].map(channel => pixels.reduce((sum, pixel) => sum + pixel[channel], 0) / pixels.length);
  const off =
    pixels.reduce((sum, pixel) => sum + Math.hypot(pixel[0] - mean[0], pixel[1] - mean[1], pixel[2] - mean[2]), 0) /
    pixels.length;
  return { mean, off };
}
/** Black, or a grey with no colour to speak of. */
const inkLike = ([r, g, b]) => lightness(r, g, b) < 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
/** Drawn in black and nothing else: no colour anywhere, and mostly dark (smoothed edges are mid-grey). */
const greyMark = pixels =>
  pixels.every(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) < 40) &&
  pixels.filter(inkLike).length >= pixels.length * 0.6;

/** Where the drawn part sits in its square, as what it takes to centre and fill: a scale and a shift in percent. */
function centred(alpha, width, height) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha(x, y) >= SOLID) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  const span = Math.max(right - left + 1, bottom - top + 1);
  const round = n => Math.round(n * 100) / 100;
  return {
    // Never by much: a badge that is far smaller than its square is drawn that way on purpose.
    scale: round(Math.min(1.15, Math.max(width, height) / span)),
    x: round((0.5 - (left + right + 1) / 2 / width) * 100),
    y: round((0.5 - (top + bottom + 1) / 2 / height) * 100),
  };
}

/**
 * `data`: RGBA bytes (32 by 32 is enough). Returns `fit` ('fill' or 'mark'), `plate` ('light', 'dark', 'tint' with
 * `tint`, or 'none' for a round badge with `zoom`), and `ink` (null, 'white', 'dark' or 'invert').
 */
export function logoLook(data, width, height) {
  const at = (x, y) => (y * width + x) * 4;
  const alpha = (x, y) => data[at(x, y) + 3];
  const solid = [];
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] >= SOLID) solid.push([data[i], data[i + 1], data[i + 2]]);
  }
  const plain = { fit: 'mark', plate: 'light', ink: null };
  // Nothing to see, or nothing to judge by: treated as a mark on the usual pale plate.
  if (!solid.length) return plain;
  const pale = solid.filter(([r, g, b]) => lightness(r, g, b) >= PALE);
  const drawn = solid.filter(([r, g, b]) => lightness(r, g, b) < PALE);
  const right = width - 1;
  const bottom = height - 1;
  const cornerSpots = [at(0, 0), at(right, 0), at(0, bottom), at(right, bottom)];
  if (cornerSpots.every(i => data[i + 3] >= SOLID)) {
    // A filled square; only a black mark on its own white square is redrawn, pale on dark.
    const onWhite = cornerSpots.every(i => lightness(data[i], data[i + 1], data[i + 2]) >= 0.93);
    if (onWhite && drawn.length && drawn.length < solid.length * 0.6 && greyMark(drawn)) {
      return { fit: 'fill', plate: 'dark', ink: 'invert' };
    }
    return { fit: 'fill', plate: 'light', ink: null };
  }
  // The middle of each side, a little way in (a circle's very edge is half-clear from smoothing).
  const reach = Math.max(1, Math.round(Math.min(width, height) / 16));
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  const edges = [alpha(midX, reach), alpha(right - reach, midY), alpha(midX, bottom - reach), alpha(reach, midY)].map(
    a => a >= SOLID,
  );
  const sides = edges.filter(Boolean).length;
  // A filled circle covers about three quarters of its square and reaches top and bottom (a wide logo can reach three
  // sides). No plate behind it, which would show as a sliver; it is centred and enlarged instead.
  if (solid.length / (width * height) > 0.6 && sides >= 3 && edges[0] && edges[2]) {
    return { fit: 'fill', plate: 'none', ink: null, zoom: centred(alpha, width, height) };
  }
  // A mark on a clear background from here on.
  if (pale.length / solid.length > 0.6) return { fit: 'mark', plate: 'dark', ink: null };
  // One colour: white on a disc of that colour, or on the dark plate when black.
  if (drawn.length && pale.length / solid.length < 0.08) {
    const { mean, off } = spread(drawn);
    if (off <= ONE_COLOUR) {
      if (inkLike(mean)) return { fit: 'mark', plate: 'dark', ink: 'white' };
      const tint = `rgb(${mean.map(Math.round).join(', ')})`;
      return { fit: 'mark', plate: 'tint', tint, ink: lightness(...mean) > LIGHT_DISC ? 'dark' : 'white' };
    }
  }
  // A multicolour mark running edge to edge keeps full width: a margin would only shrink it.
  if (centred(alpha, width, height).scale <= 1.05) return { fit: 'fill', plate: 'light', ink: null };
  return plain;
}
