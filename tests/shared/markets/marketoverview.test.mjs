// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The Markets overview: every listing appears once and has a name to show in every language.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MARKET_GROUPS } from '../../../shared/markets/marketoverview.mjs';

const items = MARKET_GROUPS.flatMap(group => group.items);
const unique = values => new Set(values).size === values.length;

test('no listing or id appears twice', () => {
  assert.ok(unique(items.map(item => item.id)));
  assert.ok(unique(items.map(item => item.symbol)));
});

for (const language of ['en', 'de']) {
  test(`every group and listing has a name in ${language}, and no name is left over`, () => {
    const words = JSON.parse(
      readFileSync(new URL(`../../../src/i18n/${language}/markets.json`, import.meta.url), 'utf8'),
    );
    const { group, names } = words.overview;
    assert.deepEqual(Object.keys(group).sort(), MARKET_GROUPS.map(g => g.id).sort());
    assert.deepEqual(Object.keys(names).sort(), items.map(item => item.id).sort());
  });
}

test('only a yield is marked as a percentage, and it is shown as points', () => {
  const yields = items.filter(item => item.percent);
  assert.deepEqual(
    yields.map(item => item.id),
    ['us10y'],
  );
  assert.ok(yields.every(item => item.points));
});
