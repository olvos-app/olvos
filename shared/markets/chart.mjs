// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Display geometry only: preserve elapsed time and gaps without inventing values.
/** @param {string[]} dates */
export function timePositions(dates) {
  const times = dates.map(date => Date.parse(`${date.slice(0, 10)}T00:00:00Z`));
  const start = Math.min(...times);
  const span = Math.max(...times) - start;
  return times.map(time => (span ? (time - start) / span : 0.5));
}

/**
 * `floor` is a bottom edge no value goes below (a balance); `roof` a top edge none goes above (a drawdown, at most 0).
 * @param {(number|null)[]} values @param {number|null} floor @param {number|null} roof
 */
export function valueScale(values, floor = null, roof = null) {
  if (roof !== null && floor === null) {
    // The same rules upside down, so the roof is labelled and nothing above it is.
    const flipped = valueScale(
      values.map(value => (typeof value === 'number' ? -value : value)),
      -roof,
    );
    if (!flipped) return null;
    const low = -flipped.high || 0;
    const high = -flipped.low || 0;
    const ticks = flipped.ticks.map(tick => -tick || 0).reverse();
    return { low, high, ticks, y: value => (high - value) / (high - low) };
  }
  const known = values.filter(value => typeof value === 'number' && Number.isFinite(value));
  if (!known.length) return null;
  // Only zeros: whole steps (0 · 1 · 2), since fractions of a unit would round to labels such as "1 · 0 · 0".
  if (known.every(value => value === 0)) {
    const [low, high] = floor === 0 ? [0, 2] : [-1, 1];
    return { low, high, ticks: [high, (high + low) / 2, low], y: value => (high - value) / (high - low) };
  }
  let low = Math.min(...known, ...(floor === null ? [] : [floor]));
  let high = Math.max(...known, ...(floor === null ? [] : [floor]));
  // A flat series gets a 6% band, with no fixed least width: a small price would flatten and tick below zero.
  const span = Math.max(high - low, Math.max(Math.abs(low), Math.abs(high)) * 0.06);
  const middle = (low + high) / 2;
  const bottom = Math.min(...known);
  low = middle - span * 0.58;
  high = middle + span * 0.58;
  // A floor (a balance that can't go below zero) is the bottom edge, so no negative tick is labelled.
  if (floor !== null && bottom >= floor && low < floor) low = floor;
  const round = roundEdges(low, high, bottom, Math.max(...known), span * 0.03, floor !== null && low === floor);
  if (round) [low, high] = round;
  return { low, high, ticks: [high, (high + low) / 2, low], y: value => (high - value) / (high - low) };
}

// Steps whose multiples read as round amounts (1.2M, 2.4M; 7.5K, 15K), times a power of ten.
const ROUND_STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10];

/**
 * The padded axis moved to round labels ("€1.2M" rather than "€1.3M"), within a fifth of the padded range so a move
 * keeps its apparent size; null when no round range fits.
 * @param {number} low @param {number} high the padded axis
 * @param {number} first @param {number} last the lowest and highest value, kept `margin` away from the edges
 * @param {number} margin
 * @param {boolean} pinned the bottom edge is a floor and stays where it is
 */
function roundEdges(low, high, first, last, margin, pinned) {
  const width = high - low;
  if (!(width > 0) || !Number.isFinite(width)) return null;
  const least = (width * 0.9) / 2;
  const power = 10 ** Math.floor(Math.log10(least));
  for (const scale of [power, power * 10]) {
    for (const mantissa of ROUND_STEPS) {
      const step = mantissa * scale;
      if (step < least) continue;
      if (2 * step > width * 1.2) return null;
      // Each label is a multiple of the step's own power of ten, so the edges are round even when the step isn't 1.
      const unit = 10 ** Math.floor(Math.log10(step) + 1e-9);
      const bottom = pinned ? low : Math.floor(((low + high) / 2 - step) / unit + 1e-9) * unit;
      const top = bottom + 2 * step;
      if ((pinned || bottom <= first - margin) && top >= last + margin) return [bottom, top];
    }
  }
  return null;
}

/** Separate paths at missing values; a missing observation is never a zero. */
export function plotSegments(values, positions, scale, width, height) {
  const segments = [];
  let segment = [];
  values.forEach((value, i) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else {
      segment.push([positions[i] * width, scale.y(value) * height]);
    }
  });
  if (segment.length) segments.push(segment);
  return segments;
}

export function nearestPoint(positions, ratio) {
  return positions.reduce(
    (best, position, index) => (Math.abs(position - ratio) < Math.abs(positions[best] - ratio) ? index : best),
    0,
  );
}

/** A candle must be reported OHLC, never synthesized from neighboring closing values. */
export function validCandle(row) {
  return (
    row &&
    ['open', 'high', 'low', 'close'].every(
      key => typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] > 0,
    ) &&
    row.low <= Math.min(row.open, row.close) &&
    row.high >= Math.max(row.open, row.close)
  );
}

/** Keep stepped paths horizontal until the next observation; never interpolate across a gap. */
export function segmentPath(segment, stepped = false) {
  return segment.map(([x, y], i) => (i === 0 ? `M${x},${y}` : stepped ? `H${x} V${y}` : `L${x},${y}`)).join(' ');
}

/**
 * A smooth line that never overshoots (monotone cubic, Fritsch–Carlson, as d3's curveMonotoneX), so it never draws a
 * high or low the data didn't have. Same gaps as segmentPath: one call per segment.
 */
export function smoothPath(segment) {
  const n = segment.length;
  if (n < 3) return segmentPath(segment);
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(segment[i + 1][0] - segment[i][0]);
    slope.push(dx[i] === 0 ? 0 : (segment[i + 1][1] - segment[i][1]) / dx[i]);
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) {
      tangent.push(0);
    } else {
      // Weighted harmonic mean of the neighbouring slopes keeps the curve monotone between points.
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangent.push((w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]));
    }
  }
  tangent.push(slope[n - 2]);
  const round = v => Math.round(v * 100) / 100;
  let d = `M${segment[0][0]},${segment[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = segment[i];
    const [x1, y1] = segment[i + 1];
    const h = dx[i] / 3;
    d += ` C${round(x0 + h)},${round(y0 + tangent[i] * h)} ${round(x1 - h)},${round(y1 - tangent[i + 1] * h)} ${x1},${y1}`;
  }
  return d;
}

/**
 * Decimals for a unit price: the currency's own, or four significant figures below one (0.00001234), at most ten.
 * @param {number} value @param {number} least the currency's decimals
 */
export function priceDecimals(value, least) {
  const size = Math.abs(value);
  if (!(size > 0) || size >= 1 || !Number.isFinite(size)) return least;
  return Math.min(10, Math.max(least, 3 - Math.floor(Math.log10(size))));
}
