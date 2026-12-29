// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// node:sqlite over SQLite's own WebAssembly build: the part of DatabaseSync the server uses, in memory.
let sqlite;
export const useSqlite = ready => (sqlite = ready);

const stored = value => (value === undefined ? null : typeof value === 'boolean' ? Number(value) : value);

export class DatabaseSync {
  #db = new sqlite.oo1.DB(':memory:', 'c');

  get isTransaction() {
    return !sqlite.capi.sqlite3_get_autocommit(this.#db);
  }
  exec(sql) {
    this.#db.exec(sql);
  }
  close() {
    this.#db.close();
  }
  function(name, { deterministic }, call) {
    this.#db.createFunction(name, (_context, ...values) => call(...values), { arity: call.length, deterministic });
  }
  prepare(sql) {
    const db = this.#db;
    const statement = db.prepare(sql);
    /** Runs `read` with the values bound, and leaves the statement ready for its next use. */
    const using = (values, read) => {
      statement.reset(true);
      if (statement.parameterCount && values.length) statement.bind(values.map(stored));
      try {
        return read();
      } finally {
        statement.reset();
      }
    };
    return {
      get: (...values) => using(values, () => (statement.step() ? statement.get({}) : undefined)),
      all: (...values) =>
        using(values, () => {
          const rows = [];
          while (statement.step()) rows.push(statement.get({}));
          return rows;
        }),
      run: (...values) =>
        using(values, () => {
          const before = db.changes(true);
          statement.step();
          return { changes: db.changes(true) - before };
        }),
    };
  }
}
