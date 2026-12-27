// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the welcome screen says each kind of source provides comes from the real connector manifests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { connectors } from '../../server/connectors/index.mjs';
import { CAPABILITIES } from '../../server/connectors/sdk.mjs';
import { CAPABILITY_LABELS, kindOf, typicalCapabilities } from '../../src/lib/capabilities.mjs';

const providers = [...connectors.values()].map(c => c.manifest);

test('every connector capability has a plain name, in the manifest order', () => {
  assert.deepEqual(Object.keys(CAPABILITY_LABELS), CAPABILITIES);
});

test('banks bring balances and transactions; investments bring holdings, not cash-flow transactions', () => {
  assert.deepEqual(typicalCapabilities(providers, 'bank'), ['balances', 'transactions']);
  const invest = typicalCapabilities(providers, 'invest');
  assert.ok(invest.includes('positions'));
  assert.ok(!invest.includes('transactions'));
  for (const kind of /** @type {const} */ (['bank', 'invest', 'crypto'])) {
    const group = providers.filter(p => kindOf(p) === kind);
    // A capability is only promised when at least half of that kind provides it.
    for (const c of typicalCapabilities(providers, kind)) {
      assert.ok(group.filter(p => p.provides.includes(c)).length * 2 >= group.length, `${kind} ${c}`);
    }
  }
});

test('a rare capability is not promised for every source of its kind', () => {
  const sample = [
    { category: 'broker', provides: ['balances', 'positions', 'trades'] },
    { category: 'broker', provides: ['balances', 'positions'] },
    { category: 'broker', provides: ['positions'] },
    { category: 'aggregator', provides: ['balances', 'transactions'] },
  ];
  assert.deepEqual(typicalCapabilities(sample, 'invest'), ['balances', 'positions']);
  assert.deepEqual(typicalCapabilities(sample, 'bank'), ['balances', 'transactions']);
  assert.deepEqual(typicalCapabilities(sample, 'crypto'), []);
});
