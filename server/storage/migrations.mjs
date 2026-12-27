// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Ordered, one-way changes to existing databases. The database's version is SQLite's user_version.
// To change the schema: add the next entry, never edit a shipped one, and save an old file in tests/fixtures.

import { createSplitTables } from '../markets/pricehistory.mjs';
import { decimal } from './history.mjs';

/**
 * A crypto trade's leg as it should have been saved. Bybit, OKX and Coinbase give both legs of a trade the pair's price
 * and a fee in the leg's own coin: only the pair's base, quoted in dollars, has a dollar price.
 */
export function correctedLeg(record) {
  const source = /^(bybit|okx|coinbase):/.exec(record?.externalId ?? '')?.[1];
  if (!source) return record;
  const { price, fees, ...rest } = record;
  const dollars = coin => ['USD', 'USDT', 'USDC', 'FDUSD'].includes(coin);
  const pair = (/\(([\w-]+)\)$/.exec(record.description ?? '')?.[1] ?? '').replaceAll('-', '');
  const priced =
    source === 'coinbase'
      ? !dollars(record.symbol) || Math.abs(Number(price) - 1) <= 0.02
      : pair.startsWith(record.symbol) && dollars(pair.slice(record.symbol.length));
  const charged = source === 'coinbase' ? priced : dollars(record.symbol);
  return {
    ...rest,
    ...(price !== undefined && priced ? { price } : {}),
    ...(fees !== undefined && charged ? { fees } : {}),
    // Lots read plain decimals only.
    ...(/e/i.test(record.quantity ?? '') ? { quantity: decimal(record.quantity) } : {}),
  };
}

/** Corrects every saved leg, in the kept history and in each source's last read. Safe to run again. */
export function correctLegs(db) {
  const rows = db.prepare("SELECT rowid AS row,payload FROM history_records WHERE kind='activity'").all();
  const keep = db.prepare('UPDATE history_records SET payload=? WHERE rowid=?');
  for (const { row, payload } of rows) {
    const saved = JSON.parse(payload);
    const next = JSON.stringify({ ...saved, record: correctedLeg(saved.record) });
    if (next !== JSON.stringify(saved)) keep.run(next, row);
  }
  for (const { connection_id: id, payload } of db.prepare('SELECT connection_id,payload FROM source_details').all()) {
    const saved = JSON.parse(payload);
    if (!saved?.activities?.length) continue;
    db.prepare('UPDATE source_details SET payload=? WHERE connection_id=?').run(
      JSON.stringify({ ...saved, activities: saved.activities.map(correctedLeg) }),
      id,
    );
  }
}

export const MIGRATIONS = [
  {
    version: 1,
    // Move transactions out of the workspace document into their own table.
    up({ db, transactions }) {
      const doc = JSON.parse(db.prepare('SELECT payload FROM workspace WHERE id=1').get().payload);
      if (!doc.transactions?.length) return;
      transactions.insert(doc.transactions);
      db.prepare('UPDATE workspace SET payload=? WHERE id=1').run(JSON.stringify({ ...doc, transactions: [] }));
    },
  },
  {
    version: 2,
    up({ db }) {
      createSplitTables(db);
    },
  },
  {
    version: 3,
    up({ db }) {
      correctLegs(db);
    },
  },
];

export const schemaVersion = db => db.prepare('PRAGMA user_version').get().user_version;

/** Stops before anything is written: an older app can't know what a newer one changed. */
export function refuseNewer(db, migrations = MIGRATIONS) {
  const found = schemaVersion(db);
  const known = migrations.at(-1)?.version ?? 0;
  if (found > known) {
    throw Error(
      `This database was saved by a newer Olvos (schema ${found}, this version knows ${known}). Nothing was changed. Update Olvos.`,
    );
  }
}

/** Runs what's pending, each step in its own transaction, so a failure leaves the last good version. */
export function migrate(db, context, migrations = MIGRATIONS) {
  for (const { version, up } of migrations) {
    if (schemaVersion(db) >= version) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      // Another process (the CLI) may have got here first.
      if (schemaVersion(db) < version) {
        up({ db, ...context });
        db.exec(`PRAGMA user_version=${version}`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw Object.assign(
        Error(`Could not update the database to schema ${version}. Nothing from this step was saved. ${error.message}`),
        {
          cause: error,
        },
      );
    }
  }
}
