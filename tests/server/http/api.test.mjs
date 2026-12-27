// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The HTTP API end to end: saving and restoring a workspace, refusing other origins, and compressed static files.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';

import { createHandler } from '../../../server/http/handler.mjs';
import { compressed } from '../../../server/http/static.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { syntheticFetch } from '../../fixtures/providers.mjs';
import { localClient } from '../../lib/http.mjs';

// Exchange rates from the synthetic fixture: no test reaches the network.
const handler = store => createHandler(store, null, undefined, createFX(store, { fetchImpl: syntheticFetch }));

test('API handler persistence, transactional import, restore validation and origin protection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  let store = createStore(dir);
  const call = (path, body, headers) => localClient(handler(store))(path, body, headers);
  try {
    assert.equal((await call('workspace')).json.demo, true);
    const empty = {
      version: 1,
      demo: false,
      accounts: [
        {
          id: 'a',
          name: 'Savings',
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
    };
    assert.equal((await call('workspace/replace', { confirm: 'REPLACE', workspace: empty })).status, 200);
    const csv = 'date,description,amount,type,category,external_id\n2026-10-01,Coffee,2.10,Expense,Food,1';
    assert.equal((await call('import/commit', { name: 'list.csv', text: csv, accountId: 'a' })).json.added, 1);
    assert.equal((await call('import/commit', { name: 'list.csv', text: csv, accountId: 'a' })).json.skipped, 1);
    const [was] = empty.accounts;
    const change = now => call('workspace/change', { demo: false, change: [{ was, now }] });
    assert.equal((await change({ ...was, fx: '0' })).status, 400);
    assert.equal((await call('workspace')).json.transactionCount, 1);
    const page = (await call('transactions', { accountId: 'a', query: 'coff' })).json;
    assert.equal(page.total, 1);
    assert.equal(page.rows[0].description, 'Coffee');
    const flow = (await call('cashflow', { from: '2026-10-01', to: '2026-10-31', currency: 'EUR' })).json;
    assert.equal(flow.spending, 2.1);
    assert.equal(flow.count, 1);
    assert.equal((await change(was)).json.transactionCount, 1, 'saving accounts keeps transactions');
    const elsewhere = { origin: 'https://untrusted.example' };
    assert.equal((await call('workspace/replace', { confirm: 'REPLACE', workspace: empty }, elsewhere)).status, 403);
    store.close();
    store = createStore(dir);
    const restored = (await call('workspace')).json;
    assert.equal(restored.transactionCount, 1);
    assert.equal(restored.accounts[0].amount, '42.10');
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('category lists are readable with GET (the editor, rules and sorting dialogs read them that way)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const store = createStore(dir);
  const get = localClient(handler(store));
  try {
    const list = await get('categories');
    assert.equal(list.status, 200);
    assert.ok(list.json.categories.includes('Groceries'));
    const groups = await get('categories/groups');
    assert.equal(groups.status, 200);
    assert.ok(Array.isArray(groups.json.groups));
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
});

test('static text files are served compressed, once, and only to browsers that accept it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  const file = join(dir, 'app.js');
  await writeFile(file, 'const repeated = "text";\n'.repeat(500));
  const response = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; } }); // prettier-ignore
  try {
    const br = response();
    const small = compressed(file, { headers: { 'accept-encoding': 'gzip, br' } }, br);
    assert.equal(br.headers['Content-Encoding'], 'br');
    assert.ok(small.length < 200);
    assert.equal(brotliDecompressSync(small).length, 12500);
    assert.equal(
      compressed(file, { headers: { 'accept-encoding': 'gzip, br' } }, response()),
      small,
      'kept, not compressed again',
    );
    const plain = response();
    assert.equal(compressed(file, { headers: {} }, plain).length, 12500);
    assert.equal(plain.headers['Content-Encoding'], undefined);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
