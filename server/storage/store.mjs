// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// SQLite storage for the workspace (accounts), source connections (credentials sealed by vault.mjs),
// previews, run logs, caches, plus the transactions and history tables.
import '../keptvalues.mjs';

import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { overdraftsFollow } from '../../shared/accounts/overdraft.mjs';
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { validateWorkspace } from '../../shared/core/domain.mjs';
import { accountsFor, ownedOnlyBy, visibleIds } from '../../shared/core/ownership.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail, refuse } from '../lib/errors.mjs';
import { keptAs, keptReader } from '../lib/kept.mjs';
import { createCatalogue } from '../markets/catalogue.mjs';
import { createPriceStore } from '../markets/pricehistory.mjs';
import { isSamplePlan, withoutAccounts } from '../planning/monthlyplan.mjs';
import { reorient, runsReversed } from '../sources/cardrows.mjs';
import { createHistory } from './history.mjs';
import { correctLegs, migrate, MIGRATIONS, refuseNewer } from './migrations.mjs';
import { openSealed, resealed } from './sealed.mjs';
import { createTransactions } from './transactions.mjs';
import { createVault } from './vault.mjs';
const LOGOS_KEPT = 5000;
const ACTIVITY_KEPT = 1000;
/** What can happen over and over, by anyone at the door or by a token: kept apart, and each to this many. */
const ROUTINE = new Set([
  'sign-in-failed',
  'release_refused',
  'release_read',
  'mcp_tool_called',
  'api_read',
  'notification_failed',
]);
const PART_KEPT = 300;

/** `log(event, fields)` is told when a saved value can't be read, by its kind alone. */
export function createStore(directory, { migrations = MIGRATIONS, log } = {}) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(resolve(directory, 'olvos.sqlite'));
  chmodSync(resolve(directory, 'olvos.sqlite'), 0o600);
  try {
    refuseNewer(db, migrations);
  } catch (error) {
    db.close();
    throw error;
  }
  db.exec(
    // Another process holding the file (a copy, the command line) is waited for, for a moment.
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL)',
  );
  db.exec(`CREATE TABLE IF NOT EXISTS source_connections (id TEXT PRIMARY KEY, payload TEXT NOT NULL, secret TEXT);
 CREATE TABLE IF NOT EXISTS source_previews (id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS source_runs (id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS source_valuations (id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS cache (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS source_details (connection_id TEXT PRIMARY KEY,payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS source_archives (id TEXT PRIMARY KEY,payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS history_records (archive_id TEXT NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(archive_id,kind,identity));
 CREATE TABLE IF NOT EXISTS statement_imports (id TEXT PRIMARY KEY,archive_id TEXT NOT NULL,payload TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS auth (id TEXT PRIMARY KEY, payload TEXT NOT NULL, expires_at INTEGER);
 CREATE TABLE IF NOT EXISTS logos (id TEXT PRIMARY KEY, type TEXT, bytes BLOB, fetched_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS activity (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL);`);
  const vault = createVault(directory);
  const history = createHistory(db);
  const prices = createPriceStore(db);
  // Assets found by search: public names and symbols, kept out of backups and cleared on erase.
  const catalogue = createCatalogue(db);
  const transactions = createTransactions(db);
  // Past exchange rates: public data that can be fetched again, so it stays out of backups.
  db.exec(
    'CREATE TABLE IF NOT EXISTS fx_history (date TEXT NOT NULL, code TEXT NOT NULL, rate TEXT NOT NULL, PRIMARY KEY (code, date))',
  );
  const putRate = db.prepare(
    'INSERT INTO fx_history VALUES(?,?,?) ON CONFLICT(code,date) DO UPDATE SET rate=excluded.rate',
  );
  const rates = {
    put: rows => rows.forEach(row => putRate.run(...row)),
    of: code => db.prepare('SELECT date,rate FROM fx_history WHERE code=? ORDER BY date').all(code),
  };
  let generation = 0;
  const restored = new Set();
  // Names the data held here, over restarts too. Beside the sign-in state: no backup carries it, no restore puts it back.
  const DATA_ID = 'data-id';
  const nameData = () =>
    db
      .prepare('INSERT INTO auth VALUES(?,?,NULL) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
      .run(DATA_ID, JSON.stringify(randomUUID()));
  if (!db.prepare('SELECT id FROM auth WHERE id=?').get(DATA_ID)) nameData();
  const list = (table, connectionId) =>
    db
      .prepare(`SELECT payload FROM ${table}${connectionId ? ' WHERE connection_id=?' : ''} ORDER BY rowid DESC`)
      .all(...(connectionId ? [connectionId] : []))
      .map(row => JSON.parse(row.payload));
  if (!db.prepare('SELECT id FROM workspace').get()) {
    const demo = demoWorkspace();
    db.prepare('INSERT INTO workspace VALUES(1,?)').run(JSON.stringify({ ...demo, transactions: [] }));
    transactions.insert(demo.transactions);
  }
  try {
    migrate(db, { transactions }, migrations);
  } catch (error) {
    db.close();
    throw error;
  }
  /**
   * Accounts to store from a save: only those in `gone` go, so one the save doesn't list (unseen, or added meanwhile)
   * stays, and a view-only share of an owned account is dropped.
   */
  const mergeSeen = (incoming, gone) => {
    const viewer = currentViewer();
    if (!Array.isArray(incoming)) return incoming;
    const stored = meta().accounts;
    const storedById = new Map(stored.map(a => [a.id, a]));
    const ids = visibleIds(stored, viewer);
    if (viewer?.role === 'member') return mergeMember(stored, ids, incoming, viewer.id, gone);
    const byId = new Map(
      incoming.map(a => {
        const before = storedById.get(a.id);
        if (!(a.owners || before?.owners)) return [a.id, a];
        const { share: _view, ...rest } = a;
        return [a.id, rest];
      }),
    );
    const kept = stored.flatMap(a => (!ids.has(a.id) ? [a] : gone.has(a.id) ? [] : [byId.get(a.id) ?? a]));
    return [...kept, ...incoming.filter(a => !storedById.has(a.id)).map(a => byId.get(a.id))];
  };
  /**
   * A member's save: they add accounts (theirs, at the share they give), change their own and joint ones (who owns them
   * stays as the admin set it), and remove only what is wholly theirs. Everything else stays as stored.
   */
  const mergeMember = (stored, ids, incoming, me, gone) => {
    const byId = new Map(incoming.filter(a => a && typeof a === 'object').map(a => [a.id, a]));
    const known = new Set(stored.map(a => a.id));
    const kept = stored.flatMap(a => {
      if (!ids.has(a.id)) return [a];
      const next = byId.get(a.id);
      if (gone.has(a.id) && ownedOnlyBy(a, me)) return [];
      if (!next) return [a];
      // Who owns it stays as the admin set it, and so does the category it gives its nameless lines: that sorts the
      // household's rows, like a rule.
      const { share: _view, owners: _given, unnamedCategory: _theirs, ...rest } = next;
      return [{ ...rest, owners: a.owners, ...(a.unnamedCategory ? { unnamedCategory: a.unnamedCategory } : {}) }];
    });
    const added = incoming
      .filter(a => a && typeof a === 'object' && !known.has(a.id))
      .map(({ share, owners: _given, unnamedCategory: _theirs, ...rest }) => ({
        ...rest,
        owners: { [me]: typeof share === 'number' ? share : 100 },
      }));
    return [...kept, ...added];
  };
  // What each person keeps for themselves: their plans, goals, budgets, limits, targets, saved reports, watchlist, chart
  // drawings and alert settings. A member reads and writes their own copy (key@id); the admin keeps the household's original, which
  // the server's own work (alerts, notifications) also reads. Categories, rules, prices and facts stay shared.
  const PERSONAL = new Set([
    'preferences-v1',
    'receipts-v1',
    'goals',
    'budgets',
    'monthlyPlan',
    'contributionLimits',
    'planning-life-events-v1',
    'planning-profile-v1',
    'planning-scenarios-v1',
    'decisions-v1',
    'timeline-notes-v1',
    'month-reviews-v1',
    'planned-transfers-v1',
    'planning-projection-v1',
    'allocation',
    'allocation-holding',
    'allocation-strategies-v1',
    'savedReports',
    'watchlist-v1',
    'holding-notes-v1',
    'taxReportSettings',
    'rules-v1',
    'alerts-v1',
    'inbox-v1',
    'reviewConfirmed',
    'changes-seen-v1',
    'events',
    'recurringEdits',
    'chart-drawings-v1',
  ]);
  const PERSONAL_PREFIXES = ['allocation-classification:'];
  // Writes no figure is worked out from (market pages, headlines, the update notice). Anything an answer about the
  // person's money could depend on (holding prices, rates, facts, settings) never belongs here.
  const APART = ['market-chart:', 'market-spark:', 'market-search:', 'market-details:', 'news:v1:', 'news-tone:'];
  const APART_KEYS = new Set(['news-tones-v1', 'update-check-v1', 'chart-drawings-v1']);
  // Asked for again when a page needs them, and one more for each search or listing looked at: never worth backing up.
  const isFetched = id => [...APART, 'isin-name:', 'market-listing:'].some(prefix => id.startsWith(prefix));
  const isApart = id => APART_KEYS.has(id) || APART.some(prefix => id.startsWith(prefix));
  const written = () => db.prepare('SELECT total_changes() AS changes').get().changes;
  let setApart = 0;
  /** Run a write that no answer depends on: its changes are left out of `dataRevision`. */
  let apartDepth = 0;
  const apart = write => {
    const before = written();
    apartDepth++;
    try {
      return write();
    } finally {
      // Counted once, by the outermost call: one inside another would otherwise take the same changes off twice.
      if (--apartDepth === 0) setApart += written() - before;
    }
  };
  const personal = id => {
    const viewer = currentViewer();
    if (viewer?.role !== 'member') return id;
    return PERSONAL.has(id) || PERSONAL_PREFIXES.some(prefix => id.startsWith(prefix)) ? `${id}@${viewer.id}` : id;
  };
  // What people saved is never read in a shape its reader can't use, nor saved over then (lib/kept.mjs).
  const reader = keptReader(log);
  const cached = id => db.prepare('SELECT payload FROM cache WHERE id=?').get(id)?.payload;
  const signedIn = id =>
    db.prepare('SELECT payload FROM auth WHERE id=? AND (expires_at IS NULL OR expires_at>?)').get(id, Date.now())
      ?.payload;
  const withoutViewShare = ({ share: _view, ...rest }) => rest;
  const meta = () => {
    const { transactions: _, ...doc } = JSON.parse(
      db.prepare('SELECT payload FROM workspace WHERE id=1').get().payload,
    );
    return doc;
  };
  const writeMeta = w =>
    db
      .prepare('UPDATE workspace SET payload=? WHERE id=1')
      .run(JSON.stringify({ version: w.version, demo: w.demo, accounts: w.accounts, transactions: [] }));
  // Runs on every start, not as a migration: a restored backup can bring back connections with unarchived history.
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const c of list('source_connections')) {
      if (c.providerId !== 'etoro' || c.externalAccountIds?.length !== 1) continue;
      // One with a record that can't be read is left as it was: the server still starts.
      db.exec('SAVEPOINT one_source');
      try {
        const archiveId = history.ensure(c.providerId, c.externalAccountIds[0], c.label);
        const row = db.prepare('SELECT payload FROM source_details WHERE connection_id=?').get(c.id);
        if (row) history.ingest(archiveId, JSON.parse(row.payload));
        for (const v of list('source_valuations', c.id)) history.put(archiveId, 'valuation', v, { type: 'api' });
        if (c.archiveId !== archiveId) {
          db.prepare('UPDATE source_connections SET payload=? WHERE id=?').run(
            JSON.stringify({ ...c, archiveId }),
            c.id,
          );
        }
      } catch (error) {
        db.exec('ROLLBACK TO one_source');
        log?.('source_history_unreadable', { provider: c.providerId, error });
      }
      db.exec('RELEASE one_source');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  // What the request's viewer may see (server/access/viewer.mjs). Without a viewer (the server's own work), everything.
  const seen = () => {
    const viewer = currentViewer();
    return viewer ? visibleIds(meta().accounts, viewer) : null;
  };
  const scopedMeta = () => {
    const viewer = currentViewer();
    const doc = meta();
    return viewer ? { ...doc, accounts: accountsFor(doc.accounts, viewer) } : doc;
  };
  const limitTo = (filter = {}) => {
    const ids = seen();
    if (!ids) return filter;
    const accountIds = filter.accountIds?.length ? filter.accountIds.filter(id => ids.has(id)) : [...ids];
    return { ...filter, accountIds, restricted: true };
  };
  const notSeen = accountId => {
    const ids = seen();
    return Boolean(ids && !ids.has(accountId));
  };
  const scopedTransactions = {
    ...transactions,
    all: () => {
      const ids = seen();
      return ids ? transactions.all().filter(t => ids.has(t.accountId)) : transactions.all();
    },
    forAccount: accountId => (notSeen(accountId) ? [] : transactions.forAccount(accountId)),
    get: id => {
      const found = transactions.get(id);
      return found && notSeen(found.accountId) ? null : found;
    },
    count: filter => transactions.count(limitTo(filter)),
    query: (filter, options) => transactions.query(limitTo(filter), options),
    inRange: filter => transactions.inRange(limitTo(filter)),
    spans: () => {
      const ids = seen();
      const all = transactions.spans();
      return ids ? Object.fromEntries(Object.entries(all).filter(([id]) => ids.has(id))) : all;
    },
    /** A viewer adds transactions only to accounts they see. */
    insert(list, options) {
      if (list.some(t => notSeen(t.accountId))) throw fail('Account not found.', 404);
      return transactions.insert(list, options);
    },
    /** A viewer removes transactions only from accounts they see. */
    remove(ids) {
      if (ids.some(id => !scopedTransactions.get(id))) throw fail('Transaction not found.', 404);
      return transactions.remove(ids);
    },
    /** A viewer can only change transactions of accounts they see, and only within them. */
    update(list) {
      for (const t of list) {
        const saved = transactions.get(t.id);
        if (
          notSeen(t.accountId) ||
          (saved && notSeen(saved.accountId)) ||
          (saved && saved.accountId !== t.accountId && seen())
        ) {
          throw fail('Transaction not found.', 404);
        }
      }
      return transactions.update(list);
    },
  };
  // A connection is seen with the accounts it brings in: a member sees those with at least one account of theirs, and in
  // their details only their accounts. The admin manages connections, so they see every one.
  const member = () => currentViewer()?.role === 'member';
  const connectionsSeen = () => {
    if (!member()) return null;
    const me = currentViewer().id;
    return new Set([
      ...scopedMeta().accounts.flatMap(a => (a.source?.connectionId ? [a.source.connectionId] : [])),
      // The ones they connected themselves, before any account has come in from them.
      ...list('source_connections').flatMap(c => (c.person === me ? [c.id] : [])),
    ]);
  };
  const connectionHidden = id => {
    const ids = connectionsSeen();
    return Boolean(ids && !ids.has(id));
  };
  const detailsFor = (id, value) => {
    if (!member() || !value) return value;
    // Details not split by account belong to the whole connection: a member gets none when it holds an account of
    // someone else's.
    if (!value.accounts) {
      const on = accounts => accounts.filter(a => a.source?.connectionId === id);
      const seen = on(scopedMeta().accounts);
      if (on(meta().accounts).length > seen.length) return null;
      // On someone else's source, an account left out of Olvos, or removed since, is still theirs alone.
      const row = db.prepare('SELECT payload FROM source_connections WHERE id=?').get(id);
      const source = row && JSON.parse(row.payload);
      if (!source || source.person === currentViewer().id) return value;
      const known = new Set(seen.map(a => a.source.externalAccountId));
      return (source.externalAccountIds ?? []).every(external => known.has(external)) ? value : null;
    }
    const own = new Set(
      scopedMeta().accounts.flatMap(a => (a.source?.connectionId === id ? [a.source.externalAccountId] : [])),
    );
    return { ...value, accounts: value.accounts.filter(d => own.has(d.accountExternalId)) };
  };

  // A payload that isn't even JSON goes into a backup as its text, among what can't be read.
  const asKept = payload => {
    try {
      return JSON.parse(payload);
    } catch {
      return payload;
    }
  };

  const api = {
    history,
    prices,
    catalogue,
    generation: () => generation,
    /** Another name after every erase or restore. A page says which data it read when it saves (`sameData`). */
    dataId: () => JSON.parse(db.prepare('SELECT payload FROM auth WHERE id=?').get(DATA_ID).payload),
    /** Refuses a save from a page that read what was erased or replaced since: it would bring old values back. */
    sameData(id) {
      if (id === undefined || id === api.dataId()) return;
      throw refuse(
        'Your data was erased or restored since this page was opened. Reload the page. Nothing was saved.',
        'replaced',
      );
    },
    /** Told after a restore or an erase, for what must not carry over from what was there before. */
    onRestore: listener => restored.add(listener),
    /**
     * Changes with every write an answer could depend on, from this process (total_changes) or another
     * (data_version). Writes set apart (`apart`) don't count, so they don't drop remembered answers.
     */
    dataRevision: () => `${generation}.${written() - setApart}.${db.prepare('PRAGMA data_version').get().data_version}`,
    backup: {
      snapshot(includeCredentials = false) {
        const cache = db
          .prepare('SELECT id,payload FROM cache ORDER BY id')
          .all()
          .filter(r => !isFetched(r.id))
          .map(r => ({ id: r.id, value: asKept(r.payload) }))
          // That no price was found is asked again, and is one more for each symbol anyone tried.
          .filter(r => !(r.id.startsWith('price:') && r.value?.missing));
        return {
          workspace: { ...meta(), transactions: transactions.all() },
          connections: db
            .prepare('SELECT payload,secret FROM source_connections ORDER BY id')
            .all()
            .map(r => {
              const connection = JSON.parse(r.payload);
              return {
                connection,
                ...(includeCredentials && r.secret ? { credentials: vault.open(r.secret, connection.id) } : {}),
              };
            }),
          archives: db
            .prepare('SELECT payload FROM source_archives ORDER BY id')
            .all()
            .map(r => JSON.parse(r.payload)),
          records: db
            .prepare('SELECT archive_id,kind,identity,payload FROM history_records ORDER BY archive_id,kind,identity')
            .all()
            .map(r => ({ archiveId: r.archive_id, kind: r.kind, identity: r.identity, ...JSON.parse(r.payload) })),
          imports: db
            .prepare('SELECT payload FROM statement_imports ORDER BY id')
            .all()
            .map(r => JSON.parse(r.payload)),
          details: db
            .prepare('SELECT connection_id,payload FROM source_details ORDER BY connection_id')
            .all()
            .map(r => ({ connectionId: r.connection_id, value: JSON.parse(r.payload) })),
          runs: list('source_runs'),
          valuations: list('source_valuations'),
          cache,
          // Keys kept inside those values, which only this server could open.
          ...(includeCredentials ? { secrets: openSealed(cache, vault.open) } : {}),
        };
      },
      replace(value) {
        for (const table of [
          'history_records',
          'statement_imports',
          'source_archives',
          'source_previews',
          'source_runs',
          'source_valuations',
          'source_details',
          'source_connections',
          'cache',
        ]) {
          db.prepare(`DELETE FROM ${table}`).run();
        }
        writeMeta(value.workspace);
        transactions.replaceAll(value.workspace.transactions);
        for (const item of value.connections) {
          const connection = {
            ...item.connection,
            status: item.credentials ? 'configured' : 'disconnected',
            identityVerified: false,
            retryAfter: null,
            lastError: null,
          };
          db.prepare('INSERT INTO source_connections VALUES(?,?,?)').run(
            connection.id,
            JSON.stringify(connection),
            item.credentials ? vault.seal(item.credentials, connection.id) : null,
          );
        }
        for (const archive of value.archives) {
          db.prepare('INSERT INTO source_archives VALUES(?,?)').run(archive.id, JSON.stringify(archive));
        }
        for (const row of value.records) {
          db.prepare('INSERT INTO history_records VALUES(?,?,?,?)').run(
            row.archiveId,
            row.kind,
            row.identity,
            JSON.stringify({ record: row.record, origins: row.origins }),
          );
        }
        for (const receipt of value.imports) {
          db.prepare('INSERT INTO statement_imports VALUES(?,?,?)').run(
            receipt.id,
            receipt.archiveId,
            JSON.stringify(receipt),
          );
        }
        for (const d of value.details) {
          db.prepare('INSERT INTO source_details VALUES(?,?)').run(d.connectionId, JSON.stringify(d.value));
        }
        // A copy from an earlier version may hold what a migration corrects.
        correctLegs(db);
        // Saved newest first, and read in the order they were kept: the oldest goes in first.
        for (const r of value.runs.toReversed()) {
          db.prepare('INSERT INTO source_runs VALUES(?,?,?)').run(r.id, r.connectionId, JSON.stringify(r));
        }
        for (const v of value.valuations.toReversed()) {
          db.prepare('INSERT INTO source_valuations VALUES(?,?,?)').run(v.id, v.connectionId, JSON.stringify(v));
        }
        for (const c of value.cache) {
          const kept = resealed(c, value.secrets ?? [], vault.seal);
          db.prepare('INSERT INTO cache VALUES(?,?)').run(c.id, JSON.stringify(kept));
        }
        nameData();
        generation++;
        for (const listener of restored) listener();
      },
    },
    /**
     * Removes the saved values this version can't read, on the command line's word alone, once the whole database is
     * copied beside it; returns their kinds and the copy's name. The only way on for what is in no backup (people,
     * beneficiaries, tokens) and for a value no backup holds.
     */
    forgetUnreadable() {
      const found = ['cache', 'auth'].flatMap(table =>
        db
          .prepare(`SELECT id,payload FROM ${table}`)
          .all()
          .filter(row => keptAs(row.id) && !reader.parse(row.id, row.payload).ok)
          .map(({ id }) => ({ table, id })),
      );
      if (!found.length) return { kinds: [], copy: null };
      const copy = `olvos-before-forget-${new Date().toISOString().replace(/\D/g, '')}.sqlite`;
      // Made empty first, so it is private from its first byte; SQLite fills an empty file.
      writeFileSync(resolve(directory, copy), '', { flag: 'wx', mode: 0o600 });
      db.prepare('VACUUM INTO ?').run(resolve(directory, copy));
      api.transaction(() => {
        for (const { table, id } of found) db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
      });
      return { kinds: [...new Set(found.map(({ id }) => keptAs(id).kind))].sort(), copy };
    },
    /** Deletes everything held for this workspace and overwrites the freed space. Sign-in stays; public exchange rates are kept. */
    erase() {
      const tables = [
        'transactions',
        'history_records',
        'statement_imports',
        'source_archives',
        'source_previews',
        'source_runs',
        'source_valuations',
        'source_details',
        'source_connections',
        'cache',
        'logos',
        'price_history',
        'price_series',
        'price_splits',
        'price_split_coverage',
        'asset_catalogue',
        'activity',
      ];
      db.exec('PRAGMA secure_delete=ON');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const table of tables) db.prepare(`DELETE FROM ${table}`).run();
        writeMeta({ version: 1, demo: false, accounts: [] });
        nameData();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      generation++;
      for (const listener of restored) listener();
      // Deleted rows otherwise survive in the write-ahead log and in free pages.
      db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
    },
    rates,
    /** Workspace without transactions, as the request's viewer sees it (everything for the server's own work). */
    accounts: scopedMeta,
    /** Every account as stored, whoever is asking: for writes that must keep what the viewer doesn't see. */
    allAccounts: meta,
    /** The whole workspace as stored, whoever is asking: for an undo that must put back everyone's accounts. */
    getAll: () => ({ ...meta(), transactions: transactions.all() }),
    /** Full workspace including every transaction the viewer sees (backups run without a viewer: everything). */
    get: () => ({ ...scopedMeta(), transactions: scopedTransactions.all() }),
    /** Replace everything, including transactions (JSON restore; the admin's, never a member's). */
    save(w) {
      if (currentViewer()?.role === 'member') {
        throw fail('Only the household’s admin can do this.', 403);
      }
      validateWorkspace(w);
      writeMeta(w);
      transactions.replaceAll(w.transactions);
      return w;
    },
    /** A whole document in place of everything: what was read or previewed before it is refused, as after a restore. */
    replaceAll(w) {
      api.save(w);
      generation++;
    },
    /**
     * Save the listed accounts, changed or new. An account is deleted, with its transactions, only when it is named in
     * `remove`: leaving one out of the list keeps it.
     */
    saveAccounts(w, { remove = [] } = {}) {
      // Someone else's loan, that this person can't see, never keeps them from removing what it is linked to.
      const visible = seen();
      const withoutHiddenLinks = list => {
        const there = new Set(list.map(a => a?.id));
        return list.map(a => {
          const linked = a?.loan?.linkedAssetId;
          if (!visible || visible.has(a?.id) || linked === undefined || there.has(linked)) return a;
          const { linkedAssetId: _gone, ...loan } = a.loan;
          return { ...a, loan };
        });
      };
      const merged = mergeSeen(w.accounts, new Set(remove));
      // The owners hold the shares: a share beside them only reflects someone's view.
      const mine = Array.isArray(merged) ? merged.map(a => (a?.owners ? withoutViewShare(a) : a)) : merged;
      // An overdraft goes with its account, and is owned, hidden and closed as it is.
      const gone = id => remove.includes(id) && !mine.some(a => a?.id === id);
      const saved = Array.isArray(mine) ? overdraftsFollow(mine.filter(a => !gone(a?.overdraftOf))) : mine;
      const accounts = Array.isArray(saved) ? withoutHiddenLinks(saved) : saved;
      // Whether this is the sample never changes by saving accounts.
      const next = { version: 1, demo: meta().demo, accounts, transactions: [] };
      validateWorkspace(next);
      const kept = new Set(next.accounts.map(a => a.id));
      const reversed = new Map(meta().accounts.map(a => [a.id, runsReversed(a)]));
      const nameless = new Map(meta().accounts.map(a => [a.id, a.unnamedCategory ?? null]));
      transactions.removeAccounts(
        meta()
          .accounts.map(a => a.id)
          .filter(id => !kept.has(id)),
      );
      writeMeta(next);
      // A card whose rows run the other way after this save: its synced rows are read again and the categories follow
      // (onReoriented, set by createServices).
      let reoriented = 0;
      for (const account of next.accounts) {
        // A changed type never rewrites rows: only a card whose mark itself changed is read again.
        if (
          account.kind !== 'Debt' ||
          !reversed.has(account.id) ||
          reversed.get(account.id) === runsReversed(account)
        ) {
          continue;
        }
        const changed = reorient(transactions.all(), account);
        transactions.update(changed);
        reoriented += changed.length;
      }
      // An account's category for its nameless lines set, changed or taken away: the categories follow at once, inside
      // this save, so an undo of the edit finds the data as the edit left it.
      const renamed = next.accounts.some(a => nameless.has(a.id) && nameless.get(a.id) !== (a.unnamedCategory ?? null));
      if (reoriented || renamed) api.onReoriented?.();
      // As this person sees it: the answer reaches their page.
      return { ...scopedMeta(), transactionCount: scopedTransactions.count() };
    },
    /**
     * The sample goes and the workspace is one's own: the sample's accounts are deleted with their rows, `accounts` are
     * the ones kept. Their rows aren't touched, so their identities and duplicate signatures stay as they are.
     */
    endSample(accounts, sampleIds) {
      const next = { version: 1, demo: false, accounts, transactions: [] };
      validateWorkspace(next);
      transactions.removeAccounts(sampleIds);
      writeMeta(next);
    },
    /** Transactions as the request's viewer sees them; writes outside what they see are refused. */
    transactions: scopedTransactions,
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const value = fn();
        db.exec('COMMIT');
        return value;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    // Sign-in state (sessions, two-factor). Kept out of backups: a backup must never carry sessions,
    // and restoring one must not change how you sign in.
    auth: {
      get(id) {
        const payload = signedIn(id);
        return payload === undefined ? null : reader.parse(id, payload).value;
      },
      /** Refuses (409) when what is kept can't be read: for what shows it, which would otherwise show none. */
      mustRead: id => reader.check(id, signedIn(id)),
      put(id, value, expiresAt = null) {
        reader.check(id, signedIn(id));
        db.prepare(
          'INSERT INTO auth VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,expires_at=excluded.expires_at',
        ).run(id, JSON.stringify(value), expiresAt);
      },
      delete(id) {
        db.prepare('DELETE FROM auth WHERE id=?').run(id);
      },
      deletePrefix(prefix) {
        db.prepare('DELETE FROM auth WHERE substr(id,1,length(?))=?').run(prefix, prefix);
      },
      /** Every live entry whose id starts with `prefix`, as `{ id, value, until }` (`until`: when it expires, or null). */
      list(prefix) {
        return db
          .prepare(
            'SELECT id,payload,expires_at FROM auth WHERE substr(id,1,length(?))=? AND (expires_at IS NULL OR expires_at>?)',
          )
          .all(prefix, prefix, Date.now())
          .map(row => ({ id: row.id, value: JSON.parse(row.payload), until: row.expires_at }));
      },
      prune() {
        db.prepare('DELETE FROM auth WHERE expires_at IS NOT NULL AND expires_at<=?').run(Date.now());
      },
      seal: (value, purpose) => vault.seal(value, purpose),
      open: (value, purpose) => vault.open(value, purpose),
    },
    // Audit log: sign-ins, exports, restores, connection changes; never amounts or credentials. Out of backups so a
    // restore can't rewrite it; erased with everything else.
    activity: {
      record(kind, detail = {}, at = new Date()) {
        db.prepare('INSERT INTO activity (at,kind,payload) VALUES(?,?,?)').run(
          at.toISOString(),
          kind,
          JSON.stringify(detail),
        );
        // Each part is kept to its own length, so what anyone can repeat (a wrong password, a read by a token, a member's
        // own changes) never pushes out the rest.
        const part = ROUTINE.has(kind)
          ? ['kind=?', kind]
          : detail.personId
            ? ["json_extract(payload,'$.personId')=?", detail.personId]
            : null;
        if (part) {
          const [where, value] = part;
          db.prepare(
            `DELETE FROM activity WHERE ${where} AND seq <= (SELECT seq FROM activity WHERE ${where} ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
          ).run(value, value, PART_KEPT);
        } else {
          const own = `kind NOT IN (${[...ROUTINE].map(() => '?').join()}) AND json_extract(payload,'$.personId') IS NULL`;
          db.prepare(
            `DELETE FROM activity WHERE ${own} AND seq <= (SELECT seq FROM activity WHERE ${own} ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
          ).run(...ROUTINE, ...ROUTINE, ACTIVITY_KEPT);
        }
      },
      /** Newest first. */
      list(limit = 200) {
        return db
          .prepare('SELECT at,kind,payload FROM activity ORDER BY seq DESC LIMIT ?')
          .all(Math.min(Math.max(1, limit), ACTIVITY_KEPT))
          .map(r => ({ at: r.at, kind: r.kind, ...JSON.parse(r.payload) }));
      },
    },
    // Cached logo images (public data, re-downloadable): not part of backups.
    logos: {
      get(id) {
        const row = db.prepare('SELECT type,bytes,fetched_at FROM logos WHERE id=?').get(id);
        return row
          ? { type: row.type, bytes: row.bytes ? Buffer.from(row.bytes) : null, fetchedAt: row.fetched_at }
          : null;
      },
      put(id, { type, bytes, fetchedAt }) {
        apart(() =>
          db
            .prepare(
              'INSERT INTO logos VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,bytes=excluded.bytes,fetched_at=excluded.fetched_at',
            )
            .run(id, type, bytes, fetchedAt),
        );
        // Re-downloadable, so the ones fetched longest ago go first.
        db.prepare(
          'DELETE FROM logos WHERE id IN (SELECT id FROM logos ORDER BY fetched_at DESC LIMIT -1 OFFSET ?)',
        ).run(LOGOS_KEPT);
      },
    },
    cache: {
      remove(id) {
        db.prepare('DELETE FROM cache WHERE id=?').run(personal(id));
      },
      /** Remove a personal value for everyone in the household, as on a restore that brings back old choices. */
      removeForEveryone(id) {
        db.prepare("DELETE FROM cache WHERE id=? OR (substr(id, 1, ?) = ? || '@')").run(id, id.length + 1, id);
      },
      /** Every person's readable copy of a personal value: `{ person, value }`, `person` null for the household's. */
      copies(id) {
        return db
          .prepare("SELECT id,payload FROM cache WHERE id=? OR (substr(id, 1, ?) = ? || '@') ORDER BY id")
          .all(id, id.length + 1, id)
          .map(row => ({ person: row.id.slice(id.length + 1) || null, ...reader.parse(row.id, row.payload) }))
          .filter(row => row.ok)
          .map(({ person, value }) => ({ person, value }));
      },
      /** What is kept; null for nothing, and for a saved value that can't be read (`unreadable` tells them apart). */
      get(id) {
        const key = personal(id);
        const payload = cached(key);
        return payload === undefined ? null : reader.parse(key, payload).value;
      },
      /** What is kept, readable or not: for an export of everything. */
      asKept(id) {
        const payload = cached(personal(id));
        return payload === undefined ? null : asKept(payload);
      },
      unreadable(id) {
        const key = personal(id);
        const payload = cached(key);
        return payload !== undefined && !reader.parse(key, payload).ok;
      },
      /** Refuses (409) when what is kept can't be read: for a page that shows it, which would otherwise show none. */
      mustRead(id) {
        const key = personal(id);
        reader.check(key, cached(key));
      },
      /** Refuses (409) over a saved value that can't be read: it stays for a backup, or a version that can read it. */
      put(id, value) {
        const key = personal(id);
        const payload = JSON.stringify(value);
        const before = cached(key);
        // Saying again what is already kept is no change: nothing is written, and no remembered answer is dropped.
        if (before === payload) return;
        reader.check(key, before);
        const write = () =>
          db
            .prepare('INSERT INTO cache VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
            .run(key, payload);
        if (isApart(id)) apart(write);
        else write();
      },
      /**
       * Clear what is the sample's alone, on leaving it: notes on its plan, also as earlier versions kept them. Plans,
       * goals, budgets and the rest share their rows with real ones and can't be told apart, so they stay, without the
       * plan lines that only the sample's accounts kept.
       */
      removeSampleWork() {
        api.cache.remove('samplePlan');
        if (isSamplePlan(api.cache.get('monthlyPlan'))) api.cache.remove('monthlyPlan');
        // A plan line on the sample's accounts can't be saved once they are gone: it goes from each person's plan.
        const ids = demoWorkspace().accounts.map(a => a.id);
        for (const row of db
          .prepare("SELECT id, payload FROM cache WHERE id = 'monthlyPlan' OR id LIKE 'monthlyPlan@%'")
          .all()) {
          const { ok, value } = reader.parse(row.id, row.payload);
          if (!ok) continue;
          const plan = withoutAccounts(value, ids);
          const next = JSON.stringify(plan);
          if (next === row.payload) continue;
          // Nothing left that is anyone's own (no line, no earlier schedule, no split, nothing noted): the row goes, so
          // loading the sample again shows its plan instead of an empty one.
          const noted = Object.values(plan.log ?? {}).some(month => Object.keys(month ?? {}).length);
          if (!plan.lines?.length && !plan.history?.length && !plan.split && !noted) {
            db.prepare('DELETE FROM cache WHERE id = ?').run(row.id);
          } else {
            db.prepare('UPDATE cache SET payload = ? WHERE id = ?').run(next, row.id);
          }
        }
      },
      /** A member's own plans and settings, when they leave the household. */
      removePerson(personId) {
        db.prepare('DELETE FROM cache WHERE substr(id, -length(?)) = ?').run(`@${personId}`, `@${personId}`);
      },
    },
    sources: {
      list: () => {
        const ids = connectionsSeen();
        return list('source_connections').filter(c => !ids || ids.has(c.id));
      },
      get(id) {
        if (connectionHidden(id)) return null;
        const row = db.prepare('SELECT payload FROM source_connections WHERE id=?').get(id);
        return row ? JSON.parse(row.payload) : null;
      },
      put(value, credentials) {
        if (credentials) {
          db.prepare(
            'INSERT INTO source_connections VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,secret=excluded.secret',
          ).run(value.id, JSON.stringify(value), vault.seal(credentials, value.id));
        } else {
          db.prepare('UPDATE source_connections SET payload=? WHERE id=?').run(JSON.stringify(value), value.id);
        }
      },
      credentials(id) {
        const row = db.prepare('SELECT secret FROM source_connections WHERE id=?').get(id);
        if (!row?.secret) throw Error('Reconnect this source to supply credentials.');
        return vault.open(row.secret, id);
      },
      disconnect(id) {
        db.prepare('UPDATE source_connections SET secret=NULL WHERE id=?').run(id);
        db.prepare('DELETE FROM source_previews WHERE connection_id=?').run(id);
      },
      preview(id) {
        const row = db.prepare('SELECT payload FROM source_previews WHERE id=?').get(id);
        return row ? JSON.parse(row.payload) : null;
      },
      // The latest read of a source: each read replaces the one before it.
      latestPreview(connectionId) {
        const row = db.prepare('SELECT payload FROM source_previews WHERE connection_id=?').get(connectionId);
        return row ? JSON.parse(row.payload) : null;
      },
      putPreview(value) {
        db.prepare('DELETE FROM source_previews WHERE connection_id=?').run(value.connectionId);
        db.prepare('INSERT INTO source_previews VALUES(?,?,?)').run(
          value.id,
          value.connectionId,
          JSON.stringify(value),
        );
      },
      runs: id => (connectionHidden(id) ? [] : list('source_runs', id).slice(0, 20)),
      putRun(value) {
        db.prepare('INSERT INTO source_runs VALUES(?,?,?)').run(value.id, value.connectionId, JSON.stringify(value));
        db.prepare(
          'DELETE FROM source_runs WHERE connection_id=? AND id NOT IN (SELECT id FROM source_runs WHERE connection_id=? ORDER BY rowid DESC LIMIT 20)',
        ).run(value.connectionId, value.connectionId);
      },
      putValuation(value) {
        db.prepare('INSERT OR IGNORE INTO source_valuations VALUES(?,?,?)').run(
          value.id,
          value.connectionId,
          JSON.stringify(value),
        );
      },
      valuations: id => (connectionHidden(id) ? [] : list('source_valuations', id)),
      details(id) {
        if (connectionHidden(id)) return null;
        const row = db.prepare('SELECT payload FROM source_details WHERE connection_id=?').get(id);
        return row ? detailsFor(id, JSON.parse(row.payload)) : null;
      },
      putDetails(id, value) {
        db.prepare(
          'INSERT INTO source_details VALUES(?,?) ON CONFLICT(connection_id) DO UPDATE SET payload=excluded.payload',
        ).run(id, JSON.stringify(value));
      },
      clearDetails(id) {
        db.prepare('DELETE FROM source_details WHERE connection_id=?').run(id);
      },
      remove(id) {
        for (const table of ['source_previews', 'source_runs', 'source_valuations', 'source_details']) {
          db.prepare(`DELETE FROM ${table} WHERE connection_id=?`).run(id);
        }
        db.prepare('DELETE FROM source_connections WHERE id=?').run(id);
      },
    },
    close: () => db.close(),
  };
  return api;
}
