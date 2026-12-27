// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The notices cover every package the Docker image ships, and only licences that go with the AGPL.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { allowed, collect, shippedPaths } from '../../scripts/third-party-notices.mjs';

test('what the image installs is every package but the development ones, optional peers among them', () => {
  const lock = {
    packages: {
      '': { name: 'own' },
      'node_modules/used': {},
      'node_modules/peer': { devOptional: true },
      'node_modules/used/node_modules/inner': { optional: true },
      'node_modules/tool': { dev: true },
      'node_modules/linked': { link: true },
    },
  };
  assert.deepEqual(shippedPaths(lock), [
    'node_modules/used',
    'node_modules/peer',
    'node_modules/used/node_modules/inner',
  ]);
});

test('the notices name each shipped package that is installed here', () => {
  const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
  const listed = new Set(collect().map(({ name, version }) => `${name}@${version}`));
  const missing = shippedPaths(lock)
    .filter(path => !lock.packages[path].optional)
    .map(path => `${path.split('node_modules/').at(-1)}@${lock.packages[path].version}`)
    .filter(entry => !listed.has(entry));
  assert.deepEqual(missing, []);
});

test('a licence is allowed when one side of an OR is, and every side of an AND', () => {
  assert.equal(allowed('(MIT OR GPL-2.0-only)'), true);
  assert.equal(allowed('MIT AND SSPL-1.0'), false);
  assert.equal(allowed('(MIT OR Apache-2.0) AND SSPL-1.0'), false);
  assert.equal(allowed('MIT AND (Apache-2.0 OR SSPL-1.0)'), true);
  assert.equal(allowed('SSPL-1.0 AND ISC OR MIT'), true);
  for (const malformed of ['', '(MIT', 'MIT)', 'MIT OR', 'MIT Apache-2.0', 'MIT AND OR ISC']) {
    assert.equal(allowed(malformed), false, malformed);
  }
});
