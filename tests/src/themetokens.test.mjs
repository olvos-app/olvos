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
for (const [, selector, body] of css.matchAll(/(:root\[[^{]*?)\{([^}]*)\}/g)) {
  const names = blocks.get(selector.trim()) ?? new Set();
  for (const [, name] of body.matchAll(/(--[\w-]+)\s*:/g)) names.add(name);
  blocks.set(selector.trim(), names);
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
