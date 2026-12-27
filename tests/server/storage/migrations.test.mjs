// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Databases of every earlier schema open, upgrade and restore. The older shapes here and in other tests (called old or
// legacy there) come from versions before 0.1.0, whose installs must keep opening.
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import { logActivities } from '../../../server/connectors/bybit/index.mjs';
import { walletActivities } from '../../../server/connectors/coinbase/index.mjs';
import { billActivities } from '../../../server/connectors/okx/index.mjs';
import { recordIdentity } from '../../../server/storage/history.mjs';
import { MIGRATIONS, schemaVersion } from '../../../server/storage/migrations.mjs';
import { createStore } from '../../../server/storage/store.mjs';

const latest = MIGRATIONS.at(-1).version;
const fixtures = new URL('../../fixtures/', import.meta.url);

async function withDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
function database(dir, run) {
  const db = new DatabaseSync(join(dir, 'olvos.sqlite'));
  try {
    return run(db);
  } finally {
    db.close();
  }
}

test('migrations are numbered in order, with none skipped', () => {
  assert.deepEqual(
    MIGRATIONS.map(m => m.version),
    MIGRATIONS.map((_, index) => index + 1),
  );
});

test('a new database starts at the latest version', () =>
  withDir(dir => {
    createStore(dir).close();
    assert.equal(
      database(dir, db => schemaVersion(db)),
      latest,
    );
  }));

for (const file of (await readdir(fixtures)).filter(name => /^schema-v\d+\.sql$/.test(name))) {
  test(`${file} upgrades, keeps its data and stays stable on the next start`, () =>
    withDir(async dir => {
      const sql = await readFile(new URL(file, fixtures), 'utf8');
      database(dir, db => db.exec(sql));
      for (let start = 0; start < 2; start++) {
        const store = createStore(dir);
        const workspace = store.get();
        assert.deepEqual(
          workspace.accounts.map(a => a.id),
          ['old-account'],
        );
        assert.deepEqual(
          workspace.transactions.map(t => t.id),
          ['old-transaction'],
        );
        assert.deepEqual(store.cache.get('settings'), { syncEvery: 'daily' });
        assert.equal(store.prices.splitHistory('SAMPLE'), null);
        if (file === 'schema-v1.sql') {
          assert.equal(store.prices.range('SAMPLE', '2026-01-01', '2026-01-03')[0].close, '25');
        }
        store.close();
      }
      assert.equal(
        database(dir, db => schemaVersion(db)),
        latest,
      );
    }));
}

test('crypto legs saved with their pair’s price lose it, in the kept history and the last read', () =>
  withDir(async dir => {
    const sql = await readFile(new URL('schema-v2.sql', fixtures), 'utf8');
    database(dir, db => db.exec(sql));
    const right = [
      ['bybit:l2', '0.1', '60000', undefined],
      ['bybit:l2b', '6000', undefined, '1.5'],
      ['coinbase:t1', '6000', undefined, undefined],
      ['coinbase:t2', '0.0000001', '60000', '6.00'],
      ['okx:3', '2', undefined, undefined],
      ['okx:4', '12000', undefined, undefined],
    ];
    const shape = rows => rows.map(r => [r.externalId, r.quantity, r.price, r.fees]).sort();
    const store = createStore(dir);
    assert.deepEqual(shape(store.history.records('legs', 'activity').map(r => r.record)), right);
    // Reading the same trade again finds the saved one: nothing is kept twice, and nothing disagrees.
    const again = {
      ...store.history.records('legs', 'activity').find(r => r.record.externalId === 'bybit:l2b').record,
    };
    assert.equal(store.history.put('legs', 'activity', again), 'duplicate');
    assert.equal(store.history.put('legs', 'activity', { ...again, quantity: '6e3' }), 'duplicate');
    store.close();
    const details = database(dir, db => JSON.parse(db.prepare('SELECT payload FROM source_details').get().payload));
    assert.deepEqual(shape(details.activities), right);
  }));

test('a database from a newer version is refused and left untouched', () =>
  withDir(async dir => {
    createStore(dir).close();
    database(dir, db => db.exec(`PRAGMA user_version=${latest + 1}`));
    assert.throws(() => createStore(dir), /newer Olvos.*Nothing was changed/);
    assert.equal(
      database(dir, db => schemaVersion(db)),
      latest + 1,
    );
    createStore(dir, { migrations: [...MIGRATIONS, { version: latest + 1, up() {} }] }).close();
  }));

test('a failed step is undone, and the steps before it are kept', () =>
  withDir(dir => {
    createStore(dir).close();
    const steps = [
      ...MIGRATIONS,
      { version: latest + 1, up: ({ db }) => db.exec('CREATE TABLE step_one (id TEXT)') },
      {
        version: latest + 2,
        up({ db }) {
          db.exec('CREATE TABLE step_two (id TEXT)');
          throw Error('synthetic failure');
        },
      },
    ];
    assert.throws(() => createStore(dir, { migrations: steps }), new RegExp(`schema ${latest + 2}.*synthetic failure`));
    database(dir, db => {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE name IN ('step_one','step_two')").all();
      assert.deepEqual(
        tables.map(t => t.name),
        ['step_one'],
      );
      assert.equal(schemaVersion(db), latest + 1);
    });
    const fixed = steps.with(-1, { version: latest + 2, up() {} });
    createStore(dir, { migrations: fixed }).close();
    assert.equal(
      database(dir, db => schemaVersion(db)),
      latest + 2,
    );
  }));

// One trade per pair as each exchange lists it, both legs with the pair's price and a fee in the leg's own coin:
// quoted in dollars, in euro and in another coin.
const at = '2026-10-26T12:00:00.000Z';
const ms = String(Date.parse(at));
const PAIRS = [
  ['BTC', 'USDT', '60000', 0.1, 6000],
  ['BTC', 'EUR', '55000', 0.1, 5500],
  ['ETH', 'BTC', '0.05', 0.0000002, 0.00000001],
];
const LEGS = PAIRS.flatMap(([base, quote, price, got, paid], n) => [
  { id: `${n}a`, coin: base, change: got, fee: '0.00000001', base, quote, price },
  { id: `${n}b`, coin: quote, change: -paid, fee: '1.5', base, quote, price },
]);
const TRADED = {
  bybit: legs =>
    logActivities(
      legs.map(l => ({
        id: l.id,
        currency: l.coin,
        type: 'TRADE',
        transactionTime: ms,
        qty: String(l.change),
        change: String(l.change),
        symbol: l.base + l.quote,
        tradePrice: l.price,
        fee: l.fee,
      })),
    ),
  okx: legs =>
    billActivities(
      legs.map(l => ({
        billId: l.id,
        ccy: l.coin,
        type: '2',
        ts: ms,
        balChg: String(l.change),
        instId: `${l.base}-${l.quote}`,
        px: l.price,
        fee: `-${l.fee}`,
      })),
    ),
  coinbase: legs =>
    legs.flatMap(l =>
      walletActivities(l.coin, [
        {
          id: l.id,
          type: 'advanced_trade_fill',
          status: 'completed',
          created_at: at,
          amount: { amount: String(l.change), currency: l.coin },
          advanced_trade_fill: { fill_price: l.price, product_id: `${l.base}-${l.quote}`, commission: l.fee },
        },
      ]),
    ),
};
/** The same rows as version 2 saved them: the pair's price and the fee on every leg, quantities as JavaScript prints. */
const asSaved = (id, rows, legs) =>
  rows.map((row, i) => {
    const { price: _price, fees: _fees, ...rest } = row;
    // Coinbase left out the price and fee of a pair not quoted in dollars.
    const kept = id !== 'coinbase' || legs[i].quote === 'USDT';
    const said = kept ? { price: legs[i].price, fees: Number(legs[i].fee).toFixed(id === 'coinbase' ? 2 : 8) } : {};
    return { ...rest, quantity: String(Number(row.quantity)), ...said };
  });
const priced = rows => rows.map(r => [r.externalId.split(':')[1], r.price]).sort();
const RIGHT = LEGS.map(l => [l.id, l.id === '0a' ? '60000' : undefined]);

for (const id of ['bybit', 'okx', 'coinbase']) {
  test(`${id}: corrected legs meet the next sync without a conflict or a second copy`, () =>
    withDir(async dir => {
      const sql = await readFile(new URL('schema-v2.sql', fixtures), 'utf8');
      const now = TRADED[id](LEGS);
      assert.deepEqual(priced(now), RIGHT, 'only the coin priced in dollars has a price');
      const saved = asSaved(id, now, LEGS);
      database(dir, db => {
        db.exec(sql);
        db.exec('DELETE FROM history_records');
        const add = db.prepare("INSERT INTO history_records VALUES('legs','activity',?,?)");
        for (const record of saved) {
          add.run(recordIdentity('activity', record), JSON.stringify({ record, origins: [{ type: 'api' }] }));
        }
      });
      const store = createStore(dir);
      const kept = () => store.history.records('legs', 'activity').map(r => r.record);
      assert.deepEqual(priced(kept()), RIGHT);
      assert.equal(store.history.ingest('legs', { activities: now }), 0, 'no conflict');
      assert.deepEqual(priced(kept()), RIGHT);
      store.close();
    }));

  test(`${id}: a backup from before the correction is corrected as it is restored`, () =>
    withDir(async dir => {
      const now = TRADED[id](LEGS);
      const saved = asSaved(id, now, LEGS);
      const store = createStore(dir);
      const copy = store.backup.snapshot();
      const archive = { id: 'legs', providerId: id, externalAccountId: `${id}:main:USD`, label: id, createdAt: at };
      store.backup.replace({
        ...copy,
        archives: [archive],
        records: saved.map(record => ({
          archiveId: 'legs',
          kind: 'activity',
          identity: recordIdentity('activity', record),
          record,
          origins: [{ type: 'api' }],
        })),
        details: [{ connectionId: 'c', value: { version: 1, activities: saved } }],
      });
      const kept = () => store.history.records('legs', 'activity').map(r => r.record);
      assert.deepEqual(priced(kept()), RIGHT);
      assert.deepEqual(priced(store.backup.snapshot().details[0].value.activities), RIGHT);
      assert.equal(store.history.ingest('legs', { activities: now }), 0);
      assert.equal(kept().length, LEGS.length);
      store.close();
    }));
}
