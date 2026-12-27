// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The maintenance commands, run as a person runs them, on a temporary folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createStore } from '../../../server/storage/store.mjs';

const CLI = fileURLToPath(new URL('../../../server/cli.mjs', import.meta.url));
const run = (directory, ...args) =>
  spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, DATA_DIR: directory }, encoding: 'utf8' });

async function inFolder(fn) {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-cli-'));
  try {
    await fn(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
function using(directory, fn) {
  const store = createStore(directory);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}

for (const [command, kind, keepsTwoFactor] of [
  ['sign-out-all', 'sign-out-everywhere', true],
  ['reset-2fa', 'two-factor-reset', false],
]) {
  test(`${command} ends every session, forgets every browser and is noted`, async () =>
    inFolder(async directory => {
      using(directory, store => {
        store.auth.put('epoch', { value: 4 });
        store.auth.put('totp', { secret: 'synthetic' });
        for (const id of ['session:one', 'device:one', 'devices-of:admin']) store.auth.put(id, { ids: [] });
      });
      const { status, stdout } = run(directory, command);
      assert.equal(status, 0);
      assert.match(stdout, /signed out/);
      using(directory, store => {
        assert.equal(store.auth.get('epoch').value, 5);
        for (const prefix of ['session:', 'device:', 'devices-of:']) assert.deepEqual(store.auth.list(prefix), []);
        assert.equal(Boolean(store.auth.get('totp')), keepsTwoFactor);
        assert.equal(store.activity.list()[0].kind, kind);
      });
    }));
}

test('forget-unreadable removes what can’t be read, wherever it is kept, and nothing else', async () =>
  inFolder(async directory => {
    using(directory, store => {
      store.cache.put('goals', 'from another version');
      store.cache.put('budgets', { currency: 'EUR', limits: { Food: '100.00' } });
      store.auth.put('people', 'from another version');
    });
    const { status, stdout } = run(directory, 'forget-unreadable');
    assert.equal(status, 0);
    assert.match(stdout, /goals, household/);
    const copies = async () => (await readdir(directory)).filter(name => name.startsWith('olvos-before-forget-'));
    const [copy] = await copies();
    assert.ok(stdout.includes(copy), 'the copy made first is named');
    assert.equal((await stat(join(directory, copy))).mode & 0o777, 0o600);
    const before = new DatabaseSync(join(directory, copy), { readOnly: true });
    assert.equal(before.prepare("SELECT payload FROM cache WHERE id='goals'").get().payload, '"from another version"');
    before.close();
    using(directory, store => {
      assert.equal(store.cache.get('goals'), null);
      assert.deepEqual(store.cache.get('budgets').limits, { Food: '100.00' });
      assert.equal(store.auth.get('people'), null);
    });
    assert.match(run(directory, 'forget-unreadable').stdout, /Nothing was removed/);
    assert.equal((await copies()).length, 1, 'nothing to remove, nothing copied');
  }));

test('an unknown command, or a folder without a workspace, changes nothing and says why', async () =>
  inFolder(async directory => {
    const empty = run(directory, 'sign-out-all');
    assert.equal(empty.status, 1);
    assert.match(empty.stderr, /No Olvos data in/);
    const unknown = run(directory, 'constructor');
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /Usage/);
    assert.deepEqual(await readdir(directory), []);
  }));
