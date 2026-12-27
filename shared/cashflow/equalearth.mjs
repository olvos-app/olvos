// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Equal Earth map projection (Šavrič, Patterson and Jenny, 2018): every country at its true relative size, so a
// place where more was spent isn't drawn bigger for being far north. Used to draw the world map and its places.
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;
// The projection's own extent: x within ±2.7066, y within ±1.3173 (in radians of the unit sphere).
const X_MAX = Math.PI / (M * A1);
const Y_MAX = (() => {
  const theta = Math.asin(M);
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  return theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
})();
/** Width of the drawn map; its height follows. */
export const MAP_WIDTH = 1000;
const SCALE = MAP_WIDTH / (2 * X_MAX);
export const MAP_HEIGHT = Math.round(2 * Y_MAX * SCALE * 10) / 10;

/** A longitude and latitude in degrees as a point on the map, y downwards. */
export function project(lon, lat) {
  const lambda = (lon * Math.PI) / 180;
  const theta = Math.asin(M * Math.sin((lat * Math.PI) / 180));
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  const x = (lambda * Math.cos(theta)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)));
  const y = theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [MAP_WIDTH / 2 + x * SCALE, MAP_HEIGHT / 2 - y * SCALE];
}
