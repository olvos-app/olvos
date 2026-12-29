// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website's live demo (demo/): its database adapter over the real engine, and the workflow that publishes it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import init from '@sqlite.org/sqlite-wasm';

import { DatabaseSync, useSqlite } from '../../demo/node/sqlite.mjs';

test('the demo’s database lets go of every statement, also after a failure', async () => {
  const sqlite = await init();
  let open = 0;
  const { prepare } = sqlite.oo1.DB.prototype;
  sqlite.oo1.DB.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    const finalize = statement.finalize.bind(statement);
    open++;
    statement.finalize = () => {
      open--;
      return finalize();
    };
    return statement;
  };
  useSqlite(sqlite);
  const db = new DatabaseSync();
  db.exec('CREATE TABLE kept (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO kept VALUES(?,?)');
  for (let id = 0; id < 50; id++) assert.equal(insert.run(id, `row ${id}`).changes, 1);
  assert.throws(() => insert.run(1, 'taken'));
  assert.throws(() => insert.run(99, null));
  const one = db.prepare('SELECT name FROM kept WHERE id=?');
  assert.deepEqual({ ...one.get(7) }, { name: 'row 7' });
  assert.equal(one.get(70), undefined);
  assert.equal(db.prepare('SELECT id FROM kept').all().length, 50);
  assert.equal(open, 0);
  db.close();
});

test('a change to anything the demo is built from tries and publishes the website', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/docs.yml', import.meta.url), 'utf8');
  const paths = /paths: &paths\n((?: +- '.*'\n)+)/.exec(workflow)[1];
  for (const input of [
    '.nvmrc',
    'demo/**',
    'docs/**',
    'index.html',
    'package-lock.json',
    'package.json',
    'playwright.demo.config.ts',
    'postcss.config.js',
    'public/**',
    'server/**',
    'shared/**',
    'src/**',
    'tests/demo/**',
    'vite.config.ts',
  ]) {
    assert.ok(paths.includes(`'${input}'`), input);
  }
});
