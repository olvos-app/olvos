// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A preset's light colours must not reach dark: its light block outranks the base dark one (same weight, later).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const PRESETS = ['field', 'grove', 'paper', 'slate', 'stone', 'contrast'];

// Comments are left out first: a token commented out is not set.
const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const blocks = new Map();
const rules = [];
for (const [, selector, body] of css.matchAll(/(:root[^{]*?)\{([^}]*)\}/g)) {
  const names = blocks.get(selector.trim()) ?? new Set();
  const values = [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]);
  for (const [name] of values) names.add(name);
  blocks.set(selector.trim(), names);
  rules.push({ selector: selector.trim(), values });
}
// Shape, not colour: these may be the same in both themes.
const SHAPE = new Set(['--radius']);

test('the presets checked here are the ones the app offers', () => {
  const offered = readFileSync(new URL('../../src/app/preferences.tsx', import.meta.url), 'utf8').match(
    /export const PRESETS = \[([^\]]*)\]/,
  )?.[1];
  assert.deepEqual(
    offered?.match(/'(\w+)'/g)?.map(name => name.slice(1, -1)),
    PRESETS,
  );
});

test('every colour or shadow a preset sets in light, it sets again in dark', () => {
  // Paper is the base look, with no block of its own; every other preset is checked by name.
  const presets = PRESETS.filter(preset => preset !== 'paper');
  for (const preset of presets) {
    assert.ok(blocks.has(`:root[data-preset='${preset}']`), `${preset} in light`);
    const dark = blocks.get(`:root[data-theme='dark'][data-preset='${preset}']`) ?? new Set();
    const missing = [...blocks.get(`:root[data-preset='${preset}']`)].filter(
      name => !SHAPE.has(name) && !dark.has(name),
    );
    // Field keeps flat cards in dark as in light.
    const allowed = preset === 'field' ? ['--shadow'] : [];
    assert.deepEqual(
      missing.filter(name => !allowed.includes(name)),
      [],
      `${preset} in dark`,
    );
  }
});

/** The tokens as the page gets them for one theme, preset and accent; later blocks win, as the sheet is ordered. */
function tokens(theme, preset, accent) {
  const chosen = { theme, preset, accent };
  const set = new Map();
  for (const { selector, values } of rules) {
    if (/[\s,]/.test(selector)) continue;
    const parts = [...selector.matchAll(/\[data-([\w-]+)='([\w-]+)'\]/g)];
    if (parts.every(([, key, value]) => chosen[key] === value)) {
      for (const [name, value] of values) set.set(name, value);
    }
  }
  return name => {
    let value = set.get(name);
    while (value?.startsWith('var(')) value = set.get(value.slice(4, -1));
    assert.match(value ?? '', /^#[0-9a-f]{6}$/, `${name} is a plain colour`);
    return value;
  };
}
const linear = hex =>
  [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const luminance = hex => linear(hex).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};
/** How far apart two colours look (OKLab distance); under about 0.05 they read as the same line. */
function distance(a, b) {
  const [x, y] = [a, b].map(hex => {
    const [r, g, bl] = linear(hex);
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * bl);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * bl);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * bl);
    return [
      0.2105 * l + 0.7936 * m - 0.0041 * s,
      1.978 * l - 2.4286 * m + 0.4506 * s,
      0.0259 * l + 0.7828 * m - 0.8087 * s,
    ];
  });
  return Math.hypot(...x.map((v, i) => v - y[i]));
}
const ACCENTS = [undefined, ...new Set([...css.matchAll(/data-accent='(\w+)'/g)].map(([, accent]) => accent))];
const every = PRESETS.flatMap(preset =>
  ['light', 'dark'].flatMap(theme => ACCENTS.map(accent => [theme, preset, accent])),
);

test('every chart colour stands at least 3:1 from its card, in every theme, preset and accent', () => {
  const names = [1, 2, 3, 4, 5, 6, 7, 8, 'other', 'compare'].map(n => `--chart-${n}`);
  for (const look of every) {
    const value = tokens(...look);
    for (const name of names) {
      assert.ok(contrast(value(name), value('--surface')) >= 3, `${name} ${value(name)} in ${look.join(' ')}`);
    }
  }
});

test('a decision’s options never share a colour, whatever the theme and accent', () => {
  const source = readFileSync(new URL('../../src/components/planning/Decisions.tsx', import.meta.url), 'utf8');
  const names = source.match(/const COLORS = \[([^\]]*)\]/)[1].match(/--[\w-]+/g);
  assert.equal(names.length, 4);
  for (const look of every) {
    const value = tokens(...look);
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(i + 1)) {
        assert.ok(distance(value(a), value(b)) > 0.07, `${a} and ${b} in ${look.join(' ')}`);
      }
    }
  }
});
