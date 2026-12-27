// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a person drew on a listing's price chart, kept on the server per person (not in the browser, where the names
// of the listings looked at would stay behind): it follows them to every device and goes into backups.

/** Where a person's chart drawings are kept (store.cache, one row per person). */
export const CHART_DRAWINGS_KEY = 'chart-drawings-v1';
/** The price chart's drawing tools, by the chart library's own names. */
export const DRAWING_TOOLS = [
  'segment',
  'rayLine',
  'horizontalRayLine',
  'horizontalStraightLine',
  'verticalStraightLine',
  'parallelStraightLine',
  'priceChannelLine',
  'fibonacciLine',
  'priceLine',
  'brush',
];
export const MAX_DRAWINGS = 60; // on one listing
const MAX_POINTS = 1000; // in one drawing (a pen stroke has many)
const MAX_LISTINGS = 300; // the least recently drawn on go first
const MAX_BYTES = 48_000; // one listing's drawings, as kept (well inside what a last send on leaving may carry)
const SYMBOL = /^[A-Za-z0-9.^=:_\-/]{1,40}$/;
const BUILT_IN = new Set(['__proto__', 'constructor', 'prototype']);

const finite = value => value === undefined || (typeof value === 'number' && Number.isFinite(value));

/** A listing's symbol as kept, or null when it isn't one. */
export function drawingSymbol(value) {
  // An object's own built-in names are never a listing's: kept by them, they would change the object itself.
  return typeof value === 'string' && SYMBOL.test(value) && !BUILT_IN.has(value) ? value : null;
}

/** Drawings as kept: known tools with numeric points only; null when they can't be kept at all. */
export function cleanDrawings(value) {
  if (!Array.isArray(value) || value.length > MAX_DRAWINGS) return null;
  const out = [];
  for (const drawing of value) {
    if (!drawing || typeof drawing !== 'object' || !DRAWING_TOOLS.includes(drawing.name)) return null;
    const points = drawing.points;
    if (!Array.isArray(points) || points.length > MAX_POINTS) return null;
    const kept = [];
    for (const point of points) {
      if (!point || typeof point !== 'object' || !finite(point.timestamp) || !finite(point.value)) return null;
      kept.push({
        ...(point.timestamp === undefined ? {} : { timestamp: point.timestamp }),
        ...(point.value === undefined ? {} : { value: point.value }),
      });
    }
    out.push({ name: drawing.name, points: kept });
  }
  return JSON.stringify(out).length > MAX_BYTES ? null : out;
}

/** A saved row (from the database or a backup) as kept, or a message saying why it can't be. */
export function chartDrawingsProblem(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Chart drawings are a list by listing.';
  const listings = value.listings;
  if (!listings || typeof listings !== 'object' || Array.isArray(listings)) {
    return 'Chart drawings are a list by listing.';
  }
  if (Object.keys(listings).length > MAX_LISTINGS) return 'Too many listings with drawings.';
  for (const [symbol, entry] of Object.entries(listings)) {
    if (!drawingSymbol(symbol)) return 'A listing with drawings has no usable symbol.';
    if (!entry || typeof entry.at !== 'string' || !cleanDrawings(entry.drawings)) {
      return 'A listing’s drawings can’t be read.';
    }
  }
  return null;
}

/** The row with one listing's drawings put in (none removes it), keeping only the most recently drawn listings. */
export function withDrawings(saved, symbol, drawings, at) {
  const listings = { ...(saved?.listings ?? {}) };
  delete listings[symbol];
  if (drawings.length) listings[symbol] = { at, drawings };
  const kept = Object.entries(listings)
    .sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, MAX_LISTINGS);
  return { listings: Object.fromEntries(kept) };
}

/**
 * A drawing's identity: its tool and points, in the order they are kept. Short, so a save can name the drawings it
 * started from without sending them again (a last send on leaving has little room).
 */
export function drawingId(drawing) {
  const text = JSON.stringify([
    drawing?.name,
    (drawing?.points ?? []).map(p => [p?.timestamp ?? null, p?.value ?? null]),
  ]);
  // cyrb53: 53 bits are plenty for at most 60 drawings on a listing.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * What stays kept when the listing changed elsewhere since `from`: the drawings kept now, less those this save removed,
 * plus those it added. Nothing is trimmed here.
 */
export function mergedDrawings(kept, from, drawings) {
  const started = new Set(from);
  const now = new Set(drawings.map(drawingId));
  const taken = new Set([...started].filter(id => !now.has(id)));
  const out = kept.filter(d => !taken.has(drawingId(d)));
  const have = new Set(out.map(drawingId));
  for (const drawing of drawings) {
    const id = drawingId(drawing);
    if (!started.has(id) && !have.has(id)) {
      out.push(drawing);
      have.add(id);
    }
  }
  // Untrimmed: when it is more than can be kept, the caller says so rather than dropping someone's drawing.
  return out;
}
