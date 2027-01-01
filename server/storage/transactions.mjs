// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Transactions in their own indexed table. Duplicates are rejected by (account, signature): the provider's external
// ID when there is one, otherwise the transaction's content.
import { createHash } from 'node:crypto';

import { CATEGORIES } from '../../shared/cashflow/categories.mjs';

/**
 * The filter for a list of transactions as Cash flow shows it, so its export holds the same rows: without an account
 * chosen, a hidden account's transactions stay out ('' matches none); a category counts only when it is one.
 */
export function listFilter(input, accounts) {
  const shown = accounts.some(account => account.status === 'hidden')
    ? accounts.filter(account => account.status !== 'hidden').map(account => account.id)
    : null;
  return {
    from: input.from || undefined,
    to: input.to || undefined,
    accountIds: input.accountId ? [input.accountId] : shown && (shown.length ? shown : ['']),
    query: input.query || undefined,
    category: CATEGORIES.includes(input.category) ? input.category : undefined,
  };
}

export function signature(t) {
  if (t.externalId) return `id|${t.externalId}`;
  return `content|${createHash('sha256')
    .update(JSON.stringify([t.date, t.description, t.amount, t.kind, t.category]))
    .digest('hex')}`;
}

/** Freezes a parsed row and everything in it. */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** Lower case for searching: a Greek final sigma (ς) is folded to σ, since a word cut short ends in the middle form. */
const searchable = text => text.toLowerCase().replace(/ς/g, 'σ');

export function createTransactions(db) {
  // SQLite's lower() knows only ASCII: searching "électricité" or a Greek name must find its capitals too.
  db.function('unicode_lower', { deterministic: true }, text => (text === null ? null : searchable(String(text))));
  db.exec(`
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      date TEXT NOT NULL,
      signature TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS transactions_by_signature ON transactions(account_id, signature);
    CREATE INDEX IF NOT EXISTS transactions_by_date ON transactions(date);
  `);
  const parse = rows => rows.map(r => JSON.parse(r.payload));
  // Any write on this connection (total_changes) or from another process (data_version) may have changed the table:
  // then the rows read last are read again. Writes elsewhere only cost a fresh read.
  const changes = db.prepare('SELECT total_changes() AS n');
  const dataVersion = db.prepare('PRAGMA data_version');
  const version = () => `${changes.get().n}.${dataVersion.get().data_version}`;
  // Every row, parsed once per change. Rows are frozen: a caller that changed one would change it for every later
  // reader, so that fails at once instead.
  let kept = { version: null, rows: [] };
  const insertRow = db.prepare('INSERT OR IGNORE INTO transactions VALUES (?, ?, ?, ?, ?)');

  function where({ from, to, accountIds, query, category, restricted = false }) {
    const clauses = [];
    const params = [];
    // Limited to a viewer's accounts (store.mjs): none of them means no rows, never every row.
    if (restricted && !accountIds?.length) clauses.push('0');
    if (from) {
      clauses.push('date >= ?');
      params.push(from);
    }
    if (to) {
      clauses.push('date <= ?');
      params.push(to);
    }
    if (accountIds?.length) {
      clauses.push(`account_id IN (${accountIds.map(() => '?').join(',')})`);
      params.push(...accountIds);
    }
    if (query) {
      // Searches notes, tags (given by hand and by rules) and split categories too.
      clauses.push(
        "unicode_lower(json_extract(payload, '$.description') || ' ' || json_extract(payload, '$.category') || ' ' || coalesce(json_extract(payload, '$.note'), '') || ' ' || coalesce(json_extract(payload, '$.tags'), '') || ' ' || coalesce(json_extract(payload, '$.ruleTags'), '') || ' ' || coalesce(json_extract(payload, '$.splits'), '')) LIKE ? ESCAPE '\\'",
      );
      // "100%" or "a_b" are searched as typed, not as wildcards.
      params.push(`%${searchable(String(query)).replace(/[\\%_]/g, c => `\\${c}`)}%`);
    }
    if (category) {
      clauses.push(
        "(json_extract(payload, '$.category') = ? OR EXISTS (SELECT 1 FROM json_each(json_extract(payload, '$.splits')) WHERE json_extract(value, '$.category') = ?))",
      );
      params.push(category, category);
    }
    return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params };
  }

  /** Now, or just after the newest arrival when the clock hasn't moved past it. */
  function nextStamp() {
    const { newest } = db.prepare("SELECT MAX(json_extract(payload, '$.addedAt')) AS newest FROM transactions").get();
    return new Date(Math.max(Date.now(), newest ? Date.parse(newest) + 1 : 0)).toISOString();
  }

  return {
    /**
     * Insert new transactions; duplicates are skipped. Returns counts. `fresh` stamps arrivals for the review inbox: the
     * rows of one call share a stamp, always later than any before it, so what was seen and what came after never tie.
     */
    insert(list, { fresh = false } = {}) {
      let added = 0;
      const addedAt = fresh ? nextStamp() : null;
      const existing = db.prepare('SELECT id, payload FROM transactions WHERE account_id = ? AND signature = ?');
      const enrich = db.prepare('UPDATE transactions SET payload = ? WHERE id = ?');
      for (const t of list) {
        const sig = signature(t);
        const payload = JSON.stringify(addedAt ? { ...t, addedAt } : t);
        const inserted = Number(insertRow.run(t.id, t.accountId, t.date, sig, payload).changes);
        added += inserted;
        if (inserted) continue;
        // Already saved: fill in details a newer sync knows (counterparty, merchant code, bank code, place), nothing else.
        const row = existing.get(t.accountId, sig);
        const saved = row && JSON.parse(row.payload);
        if (
          saved &&
          ((t.counterparty && !saved.counterparty) ||
            (t.mcc && !saved.mcc) ||
            (t.bankCode && !saved.bankCode) ||
            (t.place && !saved.place) ||
            (t.sourceEvidence && !saved.sourceEvidence))
        ) {
          enrich.run(
            JSON.stringify({
              ...saved,
              counterparty: saved.counterparty ?? t.counterparty,
              mcc: saved.mcc ?? t.mcc,
              ...((saved.bankCode ?? t.bankCode) ? { bankCode: saved.bankCode ?? t.bankCode } : {}),
              ...((saved.place ?? t.place) ? { place: saved.place ?? t.place } : {}),
              sourceEvidence: saved.sourceEvidence ?? t.sourceEvidence,
            }),
            row.id,
          );
        }
      }
      return { added, skipped: list.length - added };
    },
    /** Whether this transaction is already stored, by the same rule that rejects duplicates. */
    exists: t =>
      !!db.prepare('SELECT 1 FROM transactions WHERE account_id = ? AND signature = ?').get(t.accountId, signature(t)),
    /** Rewrite stored rows (same id); the duplicate-detection signature is left as it was. */
    update(list) {
      const update = db.prepare('UPDATE transactions SET payload = ? WHERE id = ?');
      for (const t of list) {
        const previous = db.prepare('SELECT payload FROM transactions WHERE id = ?').get(t.id);
        const evidence = previous && JSON.parse(previous.payload).sourceEvidence;
        update.run(JSON.stringify({ ...t, ...(evidence ? { sourceEvidence: evidence } : {}) }), t.id);
      }
    },
    get: id => parse(db.prepare('SELECT payload FROM transactions WHERE id = ?').all(id))[0] ?? null,
    replaceAll(list) {
      db.prepare('DELETE FROM transactions').run();
      for (const t of list) {
        const payload = JSON.stringify(t);
        // A row changed after it was saved keeps the signature it was saved with, so two can match now; restoring
        // must bring both back, so the second is told apart by its id. A repeated id is still one row.
        if (!insertRow.run(t.id, t.accountId, t.date, signature(t), payload).changes) {
          insertRow.run(t.id, t.accountId, t.date, `${signature(t)}#${t.id}`, payload);
        }
      }
    },
    /** Pending (not yet booked) transactions of an account; replaced on every sync. */
    removePending(accountId) {
      db.prepare("DELETE FROM transactions WHERE account_id = ? AND json_extract(payload, '$.pending') = 1").run(
        accountId,
      );
    },
    /** What an account's rows are now, each by id and as stored: any row added, changed or removed changes it. */
    revision(accountId) {
      const hash = createHash('sha256');
      for (const r of db
        .prepare('SELECT id, payload FROM transactions WHERE account_id = ? ORDER BY id')
        .all(accountId)) {
        hash.update(`${r.id}\n${r.payload}\n`);
      }
      return hash.digest('base64url');
    },
    /** Every row's id, account and date, and nothing else: what a change record compares before and after a write. */
    index: () =>
      db
        .prepare('SELECT id, account_id AS accountId, date FROM transactions')
        .all()
        .map(r => ({ id: r.id, accountId: r.accountId, date: r.date })),
    /** Rows a person typed and takes back; a source's rows are never removed one by one. */
    remove(ids) {
      for (const id of ids) db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
    },
    removeAccounts(accountIds) {
      for (const id of accountIds) db.prepare('DELETE FROM transactions WHERE account_id = ?').run(id);
    },
    /** Every transaction, oldest first. A new array each call (callers may sort it); the rows themselves are shared. */
    all: () => {
      const read = () => parse(db.prepare('SELECT payload FROM transactions ORDER BY date, rowid').all());
      // Inside a transaction what is read may be rolled back, and a rollback doesn't take back total_changes: those
      // reads are never kept. A Node that can't say whether one is open (before 22.16) keeps none at all.
      if (db.isTransaction !== false) return read();
      const now = version();
      if (kept.version !== now) kept = { version: now, rows: read().map(deepFreeze) };
      return kept.rows.slice();
    },
    forAccount: accountId =>
      parse(db.prepare('SELECT payload FROM transactions WHERE account_id = ? ORDER BY date, rowid').all(accountId)),
    count: (filter = {}) => {
      const w = where(filter);
      return db.prepare(`SELECT count(*) AS n FROM transactions${w.sql}`).get(...w.params).n;
    },
    /** Filtered rows, newest first. */
    query(filter = {}, { limit = 50, offset = 0 } = {}) {
      const w = where(filter);
      return parse(
        db
          .prepare(`SELECT payload FROM transactions${w.sql} ORDER BY date DESC, rowid DESC LIMIT ? OFFSET ?`)
          .all(...w.params, limit, offset),
      );
    },
    /** Each account's first and last saved day. */
    spans: () =>
      Object.fromEntries(
        db
          .prepare(
            'SELECT account_id AS id, min(date) AS first, max(date) AS last FROM transactions GROUP BY account_id',
          )
          .all()
          .map(r => [r.id, { first: r.first, last: r.last }]),
      ),
    inRange(filter = {}) {
      const w = where(filter);
      return parse(db.prepare(`SELECT payload FROM transactions${w.sql}`).all(...w.params));
    },
  };
}
