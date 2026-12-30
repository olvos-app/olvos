// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website's live demo (demo/): its database adapter over the real engine, and the workflow that publishes it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import init from '@sqlite.org/sqlite-wasm';

import { DatabaseSync, useSqlite } from '../../demo/node/sqlite.mjs';
import { packRates } from '../../demo/rates.mjs';
import { PORTFOLIOS } from '../../shared/app/seed.mjs';
import { DAY, utcDay } from '../../shared/core/period.mjs';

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

test('only rates the server would convert with are built into the demo', () => {
  const now = new Date('2026-06-30T12:00:00Z');
  const row = (daysAgo, quote = 'USD') => ({
    date: utcDay(new Date(now.getTime() - daysAgo * DAY)),
    base: 'EUR',
    quote,
    rate: 1.1,
  });
  const since = utcDay(new Date(now.getTime() - 300 * DAY));
  const days = (quote, from, count) => Array.from({ length: count }, (_, i) => row(from + i, quote));
  const pack = (latest, rows) => packRates(latest, rows, ['USD', 'GBP'], since, now);
  const today = [row(1), row(1, 'GBP')];
  const year = [...days('USD', 1, 300), ...days('GBP', 1, 300)];

  const packed = pack(today, [...year, row(301)]);
  assert.equal(packed.expires, Date.parse('2026-07-06'));
  assert.equal(packed.days.length, 300);
  assert.equal(packed.days[0], since);
  assert.equal(packed.past.GBP.at(-1), 1.1);
  // A currency no longer published today needs no past.
  assert.equal(
    pack([row(1)], days('USD', 1, 300)).past.GBP.every(rate => rate === null),
    true,
  );

  assert.throws(() => pack([row(8), row(8, 'GBP')], year), /out of date/);
  assert.throws(() => pack(today, days('USD', 1, 300)), /of GBP are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 400, 300), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 20, 281), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 1, 260), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  // Enough days, from the start until now, with three weeks missing between them.
  const gap = [...days('USD', 1, 100), ...days('USD', 121, 180)];
  assert.throws(() => pack(today, [...gap, ...days('GBP', 1, 300)]), /of USD are incomplete/);
  const longer = utcDay(new Date(now.getTime() - 400 * DAY));
  const weekdays = quote => days(quote, 1, 400).filter(each => ![0, 6].includes(new Date(each.date).getUTCDay()));
  packRates(today, [...weekdays('USD'), ...weekdays('GBP')], ['USD', 'GBP'], longer, now);
  assert.throws(() => pack(today, []), /incomplete/);
  assert.throws(() => pack(today, null));
  for (const nothing of [null, []]) assert.throws(() => pack(nothing, year));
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

test('every security in the sample has its logo in the demo', () => {
  for (const { positions, trades } of Object.values(PORTFOLIOS)) {
    for (const [symbol] of [...positions, ...trades]) {
      const file = new URL(`../../demo/logos/${symbol.toLowerCase()}.webp`, import.meta.url);
      assert.ok(existsSync(file), `${symbol}: npm run screenshots -- logos`);
    }
  }
});
