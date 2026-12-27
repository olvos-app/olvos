// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every connector meets the shared contract, and an incomplete definition is refused.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { connectors } from '../../server/connectors/index.mjs';
import { defineConnector } from '../../server/connectors/sdk.mjs';
import { checkConnector } from '../../server/connectors/testing.mjs';

// Every registered connector must ship a fixture in tests/connectors/<id>.fixture.mjs and pass conformance.
for (const [id, connector] of connectors) {
  test(`connector conformance: ${id}`, async () => {
    const path = new URL(`./${id}.fixture.mjs`, import.meta.url);
    assert.ok(existsSync(path), `Add tests/connectors/${id}.fixture.mjs (see docs/connectors.md)`);
    await checkConnector(connector, await import(path));
  });
}

test('defineConnector rejects incomplete definitions with a clear message', () => {
  const base = {
    id: 'x-bank',
    version: 1,
    name: 'X',
    category: 'bank',
    description: 'X',
    provides: ['balances'],
    auth: { type: 'api-keys', fields: [] },
    read: async () => ({}),
  };
  assert.doesNotThrow(() => defineConnector(base));
  assert.throws(() => defineConnector({ ...base, id: 'Bad Id' }), /id must be/);
  assert.throws(() => defineConnector({ ...base, category: 'shop' }), /category/);
  assert.throws(() => defineConnector({ ...base, auth: { type: 'redirect' } }), /authorize\(\) and complete\(\)/);
  assert.throws(() => defineConnector({ ...base, provides: ['positions'] }), /details\(\)/);
  assert.throws(() => defineConnector({ ...base, auth: { type: 'none' }, read: undefined }), /importer/);
  // What a person vouches for reaches the import form with the rest of the importer, but not its code.
  const importer = { id: 'x', label: 'Statement', accepts: ['.csv'], confirm: 'Its amounts are in USD.', parse() {} };
  const { parse: _parse, ...told } = importer;
  assert.deepEqual(defineConnector({ ...base, importers: [importer] }).manifest.importers, [told]);
  assert.throws(() => defineConnector({ ...base, importers: [{ ...importer, confirm: true }] }), /confirm/);
});

test('a connector says how far back it reads only as whole numbers, one way at a time', () => {
  const base = {
    id: 'x-bank',
    version: 1,
    name: 'X',
    category: 'bank',
    description: 'X',
    provides: ['balances', 'transactions'],
    auth: { type: 'api-keys', fields: [] },
    read: async () => ({}),
  };
  assert.equal(defineConnector(base).manifest.reach, null);
  assert.deepEqual(defineConnector({ ...base, reach: { days: 90, perDay: 4 } }).manifest.reach, {
    days: 90,
    perDay: 4,
  });
  assert.throws(() => defineConnector({ ...base, reach: { days: 0 } }), /positive whole numbers/);
  assert.throws(() => defineConnector({ ...base, reach: { perSync: 1.5 } }), /positive whole numbers/);
  assert.throws(() => defineConnector({ ...base, reach: { days: 90, all: true } }), /one of days, all or perSync/);
  // What each registered connector states keeps to the same shape.
  for (const [, connector] of connectors) {
    const reach = connector.manifest.reach;
    if (reach) {
      assert.ok(Object.keys(reach).every(key => ['days', 'all', 'perSync', 'max', 'perDay', 'daily'].includes(key)));
    }
  }
});
