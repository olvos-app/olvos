// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds src/assets/world.json, the outline of each country for the spending map, from Natural Earth's 1:110m
// countries (public domain): https://github.com/nvkelso/natural-earth-vector, file
// geojson/ne_110m_admin_0_countries.geojson at tag v5.1.2. Run: node scripts/world-map.mjs <that file>
import { readFileSync, writeFileSync } from 'node:fs';

import { MAP_HEIGHT, MAP_WIDTH, project } from '../shared/cashflow/equalearth.mjs';

const source = process.argv[2];
if (!source) throw Error('Give the path of ne_110m_admin_0_countries.geojson.');
const { features } = JSON.parse(readFileSync(source, 'utf8'));
const round = value => Math.round(value * 10) / 10;
const area = points =>
  Math.abs(
    points.reduce((sum, [x, y], i) => {
      const [nx, ny] = points[(i + 1) % points.length];
      return sum + x * ny - nx * y;
    }, 0),
  ) / 2;
const ring = points => {
  const out = [];
  for (const [lon, lat] of points) {
    const [x, y] = project(lon, lat).map(round);
    const last = out.at(-1);
    if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
  }
  return out.length >= 3 ? `M${out.map(([x, y]) => `${x} ${y}`).join('L')}Z` : '';
};
const countries = features
  .map(feature => {
    const p = feature.properties;
    // ISO_A2_EH fills the codes ISO_A2 leaves as -99 (France, Norway).
    const id = [p.ISO_A2_EH, p.ISO_A2].find(code => /^[A-Z]{2}$/.test(code ?? '')) ?? null;
    const polygons =
      feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const d = polygons.flatMap(polygon => polygon.map(ring)).join('');
    // The box of its largest part, to zoom to: France's is France, not its overseas regions too.
    const largest = polygons
      .map(polygon => polygon[0].map(([lon, lat]) => project(lon, lat)))
      .sort((left, right) => area(right) - area(left))[0];
    const xs = largest.map(([x]) => x);
    const ys = largest.map(([, y]) => y);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(round);
    return { id, name: p.NAME_EN || p.NAME, box, d };
  })
  // No one spends in Antarctica; leaving it out lets the map use its height for the rest.
  .filter(country => country.d && country.id !== 'AQ')
  .sort((left, right) => String(left.id).localeCompare(String(right.id)));
writeFileSync(
  new URL('../src/assets/world.json', import.meta.url),
  // Drawn from 84° north to 58° south: everything inhabited.
  `${JSON.stringify({
    width: MAP_WIDTH,
    top: round(project(0, 84)[1]),
    bottom: round(Math.min(MAP_HEIGHT, project(0, -58)[1])),
    countries,
  })}\n`,
);
console.log(`${countries.length} countries`);
