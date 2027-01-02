// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What every operation on a source shares: finding it, one operation at a time, its record of runs, what its connector is
// given, and how a person may see it.
import { randomUUID } from 'node:crypto';

import { ownersOf } from '../../shared/core/ownership.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { ConnectorError } from '../connectors/sdk.mjs';
import { fail } from '../lib/errors.mjs';
import { publicFetch } from '../lib/netguard.mjs';

// An account the person removed: the source keeps syncing its other accounts and never adds this one back.
export const SKIP = 'skip';
/** The most sources a workspace holds, everyone's together: a backup takes no more. */
export const MAX_SOURCES = 50;
/** A source with no failed read behind it. */
export const NO_RETRY = { failedReads: 0, retryAt: null };

export function requireName(label) {
  if (typeof label !== 'string' || !label.trim() || label.length > 80) {
    throw fail('Enter a source name (up to 80 characters).');
  }
}

/** @param {object} options as createSources takes them, with every default filled in */
export function createSourceCore(store, options) {
  const { connectors, now, fetchImpl, treasuries, allowLocal, lookup } = options;
  const busy = new Set();
  const sourceFetch = publicFetch(fetchImpl, { allowLocal, ...(lookup ? { lookup } : {}) });
  const timestamp = () => now().toISOString();
  const get = id =>
    store.sources.get(id) ||
    (() => {
      throw fail('Source not found.', 404);
    })();
  const connectorFor = connection => {
    const c = connectors.get(connection.providerId);
    if (!c || c.manifest.version !== connection.adapterVersion) throw fail('This connector version is unavailable.');
    return c;
  };
  async function locked(id, fn) {
    if (busy.has(id)) throw fail('A source operation is already running. Please wait.', 409);
    busy.add(id);
    try {
      return await fn();
    } finally {
      busy.delete(id);
    }
  }
  const run = (connectionId, action, status, startedAt, message) =>
    store.sources.putRun({
      id: randomUUID(),
      connectionId,
      action,
      status,
      startedAt,
      finishedAt: timestamp(),
      ...(message ? { message } : {}),
    });
  const userMessage = (error, fallback) => (error instanceof ConnectorError || error.status ? error.message : fallback);
  const context = (connection, extra = {}) => ({
    credentials: store.sources.credentials(connection.id),
    // For a provider that gives its accounts no name of their own, when someone else here has one with it too.
    accountKey: connection.accountKey,
    fetch: sourceFetch,
    fetchImpl: sourceFetch,
    now,
    // For providers that rotate tokens on every use: seal the replacement immediately.
    updateCredentials: next => store.sources.put(store.sources.get(connection.id), next),
    ...extra,
  });
  const consentExpired = c => Boolean(c.consentExpiresAt && Date.parse(c.consentExpiresAt) < now().getTime());

  // Whether a source's account is linked to an account still kept, or was removed on purpose.
  const mappedIn = (connection, w) => id =>
    connection.accountMappings?.[id] === SKIP ||
    (connection.accountMappings?.[id] && w.accounts.some(a => a.id === connection.accountMappings[id]));

  /** When each linked account's transactions were last read, by the source's name for it. */
  function syncedAccounts(connection, w) {
    const kept = new Set(w.accounts.map(a => a.id));
    const linked = Object.entries(connection.accountMappings ?? {}).filter(([, id]) => kept.has(id));
    // A connection saved before each account had its own day: the one they shared.
    const saved = connection.transactionsSynced;
    return Object.fromEntries(
      linked.map(([id]) => [id, saved ? saved[id] : connection.transactionsSyncedAt]).filter(([, at]) => at),
    );
  }
  // In a household each person adds to their own "added by hand" accounts (one per currency), never to another's.
  const whose = connection => connection.person ?? 'admin';
  const archivesOf = connection =>
    [connection.archiveId, ...Object.values(connection.archiveIds || {})].filter(Boolean);
  /**
   * Whether an account at the provider is another person's here: it fills an account that isn't this source's owner's,
   * their source reads it, or its saved history was kept from a source that wasn't this person's. Looked up over the
   * whole household: a member's own view would hide exactly what has to be found.
   */
  const anothers = (connection, externalId) =>
    asServer(() => {
      const me = whose(connection);
      const archiveId = store.history.idOf(connection.providerId, externalId);
      const filled = store
        .allAccounts()
        .accounts.filter(
          a => a.source?.providerId === connection.providerId && a.source.externalAccountId === externalId,
        );
      // What this source itself already fills stays readable to it, whoever the account was given to since.
      if (connection.accountMappings?.[externalId] && filled.every(a => a.source.connectionId === connection.id)) {
        return false;
      }
      if (filled.length) return !filled.some(a => ownersOf(a)[me] > 0);
      const readers = store.sources.list().filter(c => archivesOf(c).includes(archiveId));
      if (readers.some(c => whose(c) !== me)) return true;
      const saved = store.history.get(archiveId);
      return Boolean(saved) && !readers.length && (saved.person ?? 'admin') !== me;
    });
  function view(c) {
    const status = c.status !== 'disconnected' && consentExpired(c) ? 'expired' : c.status;
    const { pendingAuth: _pendingAuth, transactionsSynced: _synced, transactionsUnread: _unread, ...rest } = c;
    return { ...forViewer(rest), status, runs: store.sources.runs(c.id) };
  }
  /**
   * A connection as a member may see it: only the source accounts that fill accounts they see, and, on one they connected
   * themselves, those not taken in yet or whose account is gone. Which accounts of someone else's it fills, and their
   * history, stay out.
   */
  function forViewer(c) {
    const viewer = currentViewer();
    if (viewer?.role !== 'member') return c;
    const seen = new Set(store.accounts().accounts.map(a => a.id));
    const exists = new Set(store.allAccounts().accounts.map(a => a.id));
    const mine = c.person === viewer.id;
    const mapped = c.accountMappings ?? {};
    // An account since deleted is no one's to hide: on their own connection its history stays theirs.
    const shown = id =>
      mapped[id] === undefined || mapped[id] === SKIP || !exists.has(mapped[id]) ? mine : seen.has(mapped[id]);
    const all = [...new Set([...(c.externalAccountIds ?? []), ...Object.keys(mapped)])];
    const externals = all.filter(shown);
    const pick = record =>
      record && Object.fromEntries(Object.entries(record).filter(([id]) => externals.includes(id)));
    const archives = pick(c.archiveIds);
    // Where nothing says whose the one history is, it is theirs only when every account is.
    const own =
      c.archiveId &&
      (Object.values(archives ?? {}).includes(c.archiveId) ||
        (!c.archiveIds && all.length && externals.length === all.length));
    const { archiveId: _archive, archiveIds: _archives, ...rest } = c;
    return {
      ...rest,
      ...(c.externalAccountIds ? { externalAccountIds: c.externalAccountIds.filter(shown) } : {}),
      ...(c.accountMappings ? { accountMappings: pick(c.accountMappings) } : {}),
      ...(archives ? { archiveIds: archives } : {}),
      ...(own ? { archiveId: c.archiveId } : {}),
    };
  }

  /**
   * Marks each US Treasury among positions with its maturity day (server/markets/treasuries.mjs), for Money coming free.
   * Records are kept, so later syncs ask nothing; TIPS and floating-rate notes get no day.
   */
  async function markMaturities(positions, generation) {
    if (!treasuries || !positions?.length) return;
    const maturities = await treasuries
      .maturities(
        positions.map(p => p.symbol),
        { generation },
      )
      .catch(() => ({}));
    for (const p of positions) if (maturities[p.symbol]) p.maturity = maturities[p.symbol];
  }

  return {
    ...options,
    store,
    busy,
    timestamp,
    get,
    connectorFor,
    locked,
    run,
    userMessage,
    context,
    consentExpired,
    mappedIn,
    syncedAccounts,
    whose,
    archivesOf,
    anothers,
    forViewer,
    view,
    markMaturities,
  };
}
