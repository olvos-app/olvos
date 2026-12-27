// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What people saved and this version can't read (server/lib/kept.mjs): said to be there, never saved over, and got back.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createSnapshots } from '../../../server/accounts/snapshots.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { aboutKept, ROUTES } from '../../../server/http/routes.mjs';
import { keptAs, keptKeys } from '../../../server/lib/kept.mjs';
import { pricesAllowed } from '../../../server/markets/prices.mjs';
import { createProviders } from '../../../server/markets/providers.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { localClient } from '../../lib/http.mjs';
import { withFolder } from '../../lib/store.mjs';

const LOST = '"saved by another version"';
const account = {
  id: 'a',
  name: 'Savings',
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '42.10',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
};
const cached = keptKeys().filter(key => !keptAs(key).apart && !keptAs(key).prefix);

/** `damage(key, payload)` writes a row as another version, or a damaged file, would leave it; `row(key)` reads it. */
const withDamage = run =>
  withFolder(async folder => {
    const logged = [];
    const store = createStore(folder, { log: (event, fields) => logged.push({ event, ...fields }) });
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const db = new DatabaseSync(join(folder, 'olvos.sqlite'));
    const table = key => (keptAs(key.split('@')[0])?.apart ? 'auth' : 'cache');
    try {
      await run({
        store,
        logged,
        folder,
        damage(key, payload = LOST) {
          db.prepare(`DELETE FROM ${table(key)} WHERE id=?`).run(key);
          db.prepare(`INSERT INTO ${table(key)} (id,payload) VALUES(?,?)`).run(key, payload);
        },
        row: key => db.prepare(`SELECT payload FROM ${table(key)} WHERE id=?`).get(key)?.payload,
      });
    } finally {
      db.close();
      store.close();
    }
  });
const refused = { status: 409, data: { reason: 'unreadable' } };
const serve = (store, folder) =>
  localClient(createHandler(store, null, undefined, undefined, loadConfig({ DATA_DIR: folder, OLVOS_PRICES: 'off' })));

/** What is fetched or worked out again when missing: nobody's own words or choices, so it needs no kind. */
const AGAIN = [
  'fx-latest',
  'fx-history',
  'isin-name:',
  'listing-signals-v3',
  'market-chart:',
  'market-details:',
  'market-lists:v1',
  'market-spark:',
  'market-years:v1',
  'news-tones-v1',
  'price-history-renamed-v1',
  'provider-facts-v1',
  'update-check-v1',
];
/** Writes whose key is worked out, by file: caches, and targets and copies of values named elsewhere. */
const WORKED_OUT = new Set([
  'server/investments/allocation.mjs keyFor(dimension)',
  'server/investments/holdingkeys.mjs id',
  'server/lib/due.mjs key',
  'server/lib/kept.mjs id',
  'server/markets/marketfacts.mjs key',
  'server/markets/markets.mjs item.key',
  'server/markets/markets.mjs key',
  'server/markets/news.mjs key',
  'server/markets/prices.mjs key',
  'server/markets/treasuries.mjs key',
]);

test('every key the server saves under has a kind, or can be fetched again', () => {
  const root = new URL('../../../', import.meta.url);
  const sources = ['server', 'shared'].flatMap(folder =>
    readdirSync(new URL(folder, root), { recursive: true })
      .filter(file => file.endsWith('.mjs'))
      .map(file => ({ name: `${folder}/${file}`, text: readFileSync(new URL(`${folder}/${file}`, root), 'utf8') })),
  );
  const literal = (text, name) => text.match(new RegExp(`const ${name} =\\s*(?:kept\\(\\s*)?'([^']+)'`))?.[1];
  let looked = 0;
  for (const { name, text } of sources) {
    for (const [, written] of text.matchAll(/(?:cache\.put\(|putQuietly\()\s*(?:store,\s*)?([^,]+?),/g)) {
      const said = written.match(/^['`]([^'`$]+)/)?.[1];
      const key = said ?? literal(text, written) ?? sources.map(s => literal(s.text, written)).find(Boolean);
      looked++;
      if (!key) assert.ok(WORKED_OUT.has(`${name} ${written}`), `${name} saves under ${written}: name its kind`);
      else assert.ok(keptAs(key) || AGAIN.some(start => key.startsWith(start)), `${key} (${name}) has no kind`);
    }
  }
  assert.ok(looked > 80);
});

for (const key of keptKeys()) {
  test(`${key}: an unreadable value is never saved over, and the log has its kind alone`, () =>
    withDamage(({ store, logged, damage, row }) => {
      const { kind, apart } = keptAs(key);
      const place = apart ? store.auth : store.cache;
      for (const payload of [LOST, '{"cut off":']) {
        damage(key, payload);
        assert.equal(place.get(key), null);
        const wanted = { status: 409, data: { reason: apart ? 'unreadable-apart' : 'unreadable' } };
        assert.throws(() => place.put(key, { new: 1 }), wanted);
        assert.throws(() => place.mustRead(key), wanted);
        assert.equal(row(key), payload);
      }
      assert.ok(logged.length);
      for (const line of logged) assert.deepEqual(Object.keys(line).sort(), ['event', 'kind']);
      assert.deepEqual([...new Set(logged.map(line => line.kind))], [kind]);
    }));
}

test('every page and change about a saved value says it can’t be read, and leaves it', () =>
  withDamage(async ({ store, folder, damage, row }) => {
    const call = serve(store, folder);
    let asked = 0;
    for (const [path, { methods }] of Object.entries(ROUTES)) {
      const key = aboutKept(path);
      if (!key) continue;
      assert.ok(keptAs(key), `${path} is about a named value`);
      damage(key);
      for (const method of methods) {
        const { status, json } = await call(path.slice('/api/'.length), method === 'POST' ? {} : undefined);
        assert.equal(status, 409, `${method} ${path}`);
        assert.match(json.data.reason, /^unreadable/);
        assert.equal(row(key), LOST);
        asked++;
      }
      store.cache.remove(key);
      store.auth.delete(key);
    }
    assert.ok(asked > 80);
  }));

test('targets of any kind, and beneficiaries, say so too', () =>
  withDamage(async ({ store, folder, damage }) => {
    const call = serve(store, folder);
    damage('allocation');
    damage('allocation-holding', '{"targets":[]}');
    damage('beneficiaries');
    assert.equal((await call('allocation')).status, 409);
    assert.equal((await call('allocation?dimension=holding')).status, 409);
    assert.equal((await call('allocation/save', { targets: { Stock: 100 } })).status, 409);
    assert.equal((await call('beneficiaries')).status, 409);
  }));

test('a member’s own copy is theirs alone: unreadable for them, untouched for the household', () =>
  withDamage(({ store, damage, row }) => {
    store.cache.put('goals', { goals: [], ordered: true });
    damage('goals@member');
    asViewer({ id: 'member', role: 'member', mode: 'me' }, () => {
      assert.equal(store.cache.unreadable('goals'), true);
      assert.throws(() => store.cache.put('goals', { goals: [] }), refused);
    });
    assert.equal(store.cache.unreadable('goals'), false);
    assert.deepEqual(
      store.cache.copies('goals').map(copy => copy.person),
      [null],
    );
    assert.equal(row('goals@member'), LOST);
  }));

test('work in the background goes on without an unreadable value, and leaves it', () =>
  withDamage(async ({ store, folder, damage, row }) => {
    const call = serve(store, folder);
    const rule = { text: 'Harbour', category: 'Transport' };
    store.save({
      version: 1,
      demo: false,
      accounts: [account],
      transactions: [
        {
          id: 't',
          date: '2026-10-02',
          description: 'Harbour cafe',
          amount: '4.00',
          kind: 'Expense',
          category: 'Uncategorized',
          accountId: 'a',
        },
      ],
    });
    assert.equal((await call('categories/rules', { rules: [rule] })).status, 200);
    assert.equal(store.transactions.get('t').category, 'Transport');
    for (const key of ['categoryRules', 'snapshots', 'changes-v1', 'market-providers-v1', 'settings']) damage(key);
    // Without the rules a re-sort would take their categories away.
    assert.equal((await call('transactions/category/reset', { id: 't' })).status, 200);
    assert.equal(store.transactions.get('t').category, 'Transport');
    const listed = await call('categories');
    assert.equal(listed.json.unreadable, true);
    assert.ok(listed.json.categories.length);
    createSnapshots(store, () => ({})).capture('2026-10-31');
    // What was turned off isn't known: nothing is asked outside.
    assert.equal(pricesAllowed({ prices: true }, store), false);
    const providers = createProviders(store);
    assert.deepEqual(providers.active(), []);
    providers.record('yahoo', true);
    for (const key of ['categoryRules', 'snapshots', 'changes-v1', 'market-providers-v1', 'settings']) {
      assert.equal(row(key), LOST, key);
    }
  }));

test('restoring a backup from before brings each value back, and it can be saved again', () =>
  withDamage(async ({ store, folder, damage }) => {
    const call = serve(store, folder);
    const password = 'synthetic-backup-password';
    assert.equal((await call('markets/watchlist', { add: { symbol: 'SYNTH', name: 'Synthetic' } })).status, 200);
    const before = (await call('backups/export', { password })).json;
    damage('watchlist-v1');
    assert.equal((await call('markets/watchlist')).status, 409);
    const restore = async backup => {
      const { fingerprint, expectedRevision } = (await call('backups/inspect', { backup, password })).json;
      return call('backups/restore', { backup, password, fingerprint, expectedRevision, confirm: 'RESTORE' });
    };
    assert.equal((await restore(before)).status, 200);
    assert.deepEqual(
      (await call('markets/watchlist')).json.items.map(item => item.symbol),
      ['SYNTH'],
    );
    assert.equal((await call('markets/watchlist', { add: { symbol: 'OTHER' } })).status, 200);

    // With no backup from before, one made now holds everything else: restoring it starts only the lost list again.
    damage('watchlist-v1', '{"cut off":');
    const now = (await call('backups/export', { password })).json;
    assert.deepEqual(now.unread, [{ kind: 'watchlist', member: false }]);
    assert.equal((await restore(now)).status, 200);
    assert.deepEqual((await call('markets/watchlist')).json.items, []);
    assert.equal((await call('markets/watchlist', { add: { symbol: 'SYNTH' } })).status, 200);
    assert.equal(store.accounts().accounts.length, 1);
  }));

test('every kind but sign-in’s is restored from a backup, or left out of one, so it can be saved again', () =>
  withDamage(async ({ store, folder, damage }) => {
    const call = serve(store, folder);
    const password = 'synthetic-backup-password';
    for (const key of cached) damage(key);
    const backup = (await call('backups/export', { password })).json;
    const { fingerprint, expectedRevision } = (await call('backups/inspect', { backup, password })).json;
    await call('backups/restore', { backup, password, fingerprint, expectedRevision, confirm: 'RESTORE' });
    for (const key of cached) assert.equal(store.cache.unreadable(key), false, key);
  }));
