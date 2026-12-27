// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Erasing needs its word, empties every table a person filled, and leaves nothing on disk.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const MARK = 'SYNTHETICMARKERVALUE';

const caller = store => localClient(createHandler(store));

function seed(store) {
  store.save({
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'a',
        name: MARK,
        institution: 'Manual',
        kind: 'Cash',
        currency: 'EUR',
        amount: '42.10',
        fx: '1',
        asOf: '2026-10-01',
        fxDate: '2026-10-01',
      },
    ],
    transactions: [],
  });
  store.cache.put('settings', { note: MARK });
  store.auth.put('totp', { confirmed: true });
  store.rates.put([['2026-10-01', 'USD', '1.1']]);
}

test('erase needs the confirmation word and changes nothing without it', async () => {
  await withStore(async store => {
    seed(store);
    const refused = await caller(store)('erase', { confirm: 'erase' });
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /Nothing was deleted/);
    assert.equal(store.accounts().accounts.length, 1);
  });
});

test('erase removes every user table, keeps sign-in and exchange rates, and leaves no trace on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const store = createStore(dir);
  try {
    seed(store);
    store.activity.record('source-added', { source: MARK });
    const before = store.generation();
    const erased = await caller(store)('erase', { confirm: 'ERASE' });
    assert.equal(erased.status, 200);
    assert.deepEqual(erased.json, { erased: true });
    assert.deepEqual(store.get(), { version: 1, demo: false, accounts: [], transactions: [] });
    assert.ok(store.generation() > before, 'a read already under way must not write back');
    assert.deepEqual(store.auth.get('totp'), { confirmed: true });
    assert.equal(store.rates.of('USD').length, 1);
    store.close();

    const db = new DatabaseSync(join(dir, 'olvos.sqlite'));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const kept = new Set(['workspace', 'auth', 'fx_history', 'activity']);
    assert.deepEqual(
      db
        .prepare('SELECT kind FROM activity')
        .all()
        .map(r => r.kind),
      ['erased'],
    );
    for (const { name } of tables) {
      if (!kept.has(name)) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${name}`).get().n, 0, name);
    }
    db.close();
    for (const file of await readdir(dir)) {
      assert.ok(!(await readFile(join(dir, file))).includes(MARK), `${file} still holds erased data`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
