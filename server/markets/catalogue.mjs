// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The local catalogue of assets found or listed by an exchange: public data only, kept out of backups.

/** The catalogue table; `store.catalogue`. */
export function createCatalogue(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS asset_catalogue (symbol TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
    exchange TEXT, currency TEXT, seen_at INTEGER NOT NULL)`);
  // Databases made before the isin column get it here.
  if (
    !db
      .prepare('PRAGMA table_info(asset_catalogue)')
      .all()
      .some(c => c.name === 'isin')
  ) {
    db.exec('ALTER TABLE asset_catalogue ADD COLUMN isin TEXT');
  }
  const put =
    db.prepare(`INSERT INTO asset_catalogue(symbol,name,kind,exchange,currency,seen_at,isin) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(symbol) DO UPDATE SET name=excluded.name, kind=excluded.kind, exchange=COALESCE(excluded.exchange,exchange),
    currency=COALESCE(excluded.currency,currency), isin=COALESCE(excluded.isin,isin), seen_at=excluded.seen_at`);
  // Lists name things tersely ("XTR.II EUR OV.RATE"): they add what's new and fill gaps, but keep a name already found.
  const seed =
    db.prepare(`INSERT INTO asset_catalogue(symbol,name,kind,exchange,currency,seen_at,isin) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(symbol) DO UPDATE SET isin=COALESCE(isin,excluded.isin), currency=COALESCE(currency,excluded.currency),
    exchange=COALESCE(exchange,excluded.exchange)`);
  const row = r => ({
    symbol: r.symbol,
    name: r.name,
    kind: r.kind,
    exchange: r.exchange,
    currency: r.currency,
    isin: r.isin ?? null,
  });
  const many = (statement, assets, at) => {
    db.exec('BEGIN');
    try {
      for (const a of assets) {
        statement.run(a.symbol, a.name, a.kind, a.exchange ?? null, a.currency ?? null, at, a.isin ?? null);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  return {
    put: (assets, at) => many(put, assets, at),
    seed: (assets, at) => many(seed, assets, at),
    get: symbol => {
      const r = db.prepare('SELECT * FROM asset_catalogue WHERE symbol=?').get(symbol);
      return r ? row(r) : null;
    },
    /** Symbols that start with the text first, then names containing it. */
    find(text, limit) {
      const like = `%${text.replace(/[\\%_]/g, c => `\\${c}`)}%`;
      return db
        .prepare(
          `SELECT * FROM asset_catalogue WHERE symbol LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR isin=upper(?)
           ORDER BY (isin=upper(?) OR symbol=upper(?)) DESC, (symbol LIKE ? ESCAPE '\\') DESC, length(symbol), symbol LIMIT ?`,
        )
        .all(like, like, text, text, text, `${text.replace(/[\\%_]/g, c => `\\${c}`)}%`, limit)
        .map(row);
    },
    count: () => db.prepare('SELECT count(*) AS n FROM asset_catalogue').get().n,
  };
}
