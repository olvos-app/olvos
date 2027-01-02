// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading a source: a preview of its accounts, its investment details, and when a failed read is tried again.
import { randomUUID } from 'node:crypto';

import { isOverdraftId } from '../../shared/accounts/overdraft.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { validateSnapshot } from '../connectors/schema.mjs';
import { fail } from '../lib/errors.mjs';
import { NO_RETRY, SKIP } from './sourcecore.mjs';

const PREVIEW_MINUTES = 15;
const COOLDOWN_MS = 5_000;
const RATE_LIMIT_MS = 60_000;
/** Pauses before a source that failed for a passing reason is read again by itself: the last one repeats. */
const RETRY_MS = [15, 60, 4 * 60, 6 * 60].map(minutes => minutes * 60_000);

/** Merge newly fetched investment details with previously saved trades and balances. */
export function retainSourceHistory(previous, current) {
  if (!previous) return current;
  const trades = new Map((previous.trades || []).map(t => [t.externalId, t]));
  const balances = new Map((previous.balances || []).map(row => [row.date, row]));
  for (const trade of current.trades) trades.set(trade.externalId, trade);
  for (const row of current.balances) balances.set(row.date, row);
  return {
    ...current,
    trades: [...trades.values()].sort((a, b) => b.closedAt.localeCompare(a.closedAt)),
    balances: [...balances.values()].sort((a, b) => a.date.localeCompare(b.date)),
    coverage: { ...current.coverage, from: [previous.coverage?.from, current.coverage.from].filter(Boolean).sort()[0] },
  };
}

/** `preview` reads the accounts, `details` the investments; `recentOutcome` answers from a read moments ago. */
export function createSourceReading(core) {
  const {
    store,
    now,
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
    markMaturities,
    anothers,
    forViewer,
  } = core;
  /**
   * Reads a connection's accounts, and refuses what isn't its owner's to read into: an account another source already
   * reads, and for a member one that is another person's here, whose saved history this would open. An exchange that
   * gives its accounts no name calls everyone's the same: a second person's is read again under a name of its own.
   */
  async function readAccounts(connection, extra) {
    const connector = connectorFor(connection);
    const read = async from => validateSnapshot(await connector.read(context(from, extra)));
    const taken = snapshot => snapshot.accounts.some(a => anothers(connection, a.externalId));
    let own = connection;
    let snapshot = await read(own);
    const linked = Object.keys(own.accountMappings ?? {}).length > 0;
    if (connector.unnamedAccounts && !own.accountKey && !linked && taken(snapshot)) {
      own = { ...own, accountKey: randomUUID().slice(0, 8) };
      snapshot = await read(own);
    }
    const names = snapshot.accounts.map(a => a.externalId);
    const readElsewhere = asServer(() => store.sources.list()).some(
      c =>
        c.id !== own.id &&
        c.providerId === own.providerId &&
        c.status !== 'disconnected' &&
        c.externalAccountIds?.some(id => names.includes(id)),
    );
    if (readElsewhere) {
      throw fail(
        'This account is already connected through another source. Use that source to avoid counting it twice.',
      );
    }
    if (own.person && taken(snapshot)) {
      throw fail(
        'This account, or history saved from it, is already in this household. Ask its admin to connect it and share it with you.',
      );
    }
    return { snapshot, connection: own };
  }
  /** When to read again after a fault that can pass: later each time, and never more often than the source allows. */
  function retryLater(connection, connector) {
    const failedReads = (connection.failedReads ?? 0) + 1;
    const allowed = DAY / (connector.manifest.reach?.perDay ?? Infinity);
    const pause = Math.max(RETRY_MS[Math.min(failedReads, RETRY_MS.length) - 1], allowed);
    return { failedReads, retryAt: new Date(now().getTime() + pause).toISOString() };
  }
  /**
   * What a sync would find while the pause after a clean read lasts: that read again. Up to date once every account it
   * found was saved from it (or removed on purpose), its review while one is still unlinked; anything else waits for
   * the pause to pass.
   */
  function recentOutcome(connection) {
    if (connection.status !== 'ready' || connection.lastError || consentExpired(connection)) return null;
    if (!connection.retryAfter || Date.parse(connection.retryAfter) <= now().getTime()) return null;
    const last = store.sources.latestPreview(connection.id);
    if (!last || Date.parse(last.expiresAt) <= now().getTime()) return null;
    const w = store.accounts();
    const mapped = mappedIn(connection, w);
    if (last.snapshot.accounts.some(a => !mapped(a.externalId))) return { status: 'review', preview: last };
    const saved = new Set(last.appliedAccountIds || []);
    const unsaved = last.snapshot.accounts.some(
      a => connection.accountMappings[a.externalId] !== SKIP && !saved.has(a.externalId),
    );
    if (unsaved) return null;
    return { status: 'synced', workspace: w, added: 0, warnings: [] };
  }

  /** Every movement kept for a connection's account, whichever sync read it. */
  const savedActivities = connection =>
    connection.archiveId ? store.history.records(connection.archiveId, 'activity').map(r => r.record) : [];
  /**
   * What a connector is told was read before: each account's own day and kind, and `syncedAt` for one that asks for all
   * its accounts at once, the oldest of them. With an account not read yet there is none, so its history isn't missed.
   */
  function readSoFar(connection) {
    const w = store.allAccounts();
    const accounts = syncedAccounts(connection, w);
    const wanted = (connection.externalAccountIds ?? []).filter(id => connection.accountMappings?.[id] !== SKIP);
    const kinds = new Map(w.accounts.map(a => [a.id, a.kind]));
    return {
      accounts,
      // The days a sync cut short left unread, only for accounts read before: a new one starts over anyway.
      unread: Object.fromEntries(
        Object.entries(connection.transactionsUnread ?? {}).filter(([id, days]) => days && accounts[id]),
      ),
      syncedAt:
        wanted.length && wanted.every(id => accounts[id]) ? wanted.map(id => accounts[id]).sort()[0] : undefined,
      kinds: Object.fromEntries(
        Object.entries(connection.accountMappings ?? {}).flatMap(([id, account]) =>
          kinds.has(account) ? [[id, kinds.get(account)]] : [],
        ),
      ),
    };
  }

  async function preview(input) {
    return locked(input.connectionId, async () => {
      let connection = get(input.connectionId);
      const connector = connectorFor(connection);
      const generation = store.generation();
      if (connection.status === 'disconnected') throw fail('Reconnect this source before refreshing.');
      if (connection.status === 'authorizing') throw fail('Finish approving access at your bank first.');
      if (consentExpired(connection)) throw fail('Your bank access has expired. Reconnect to approve access again.');
      if (connection.retryAfter && Date.parse(connection.retryAfter) > now().getTime()) {
        throw fail('Wait before refreshing this source again.', 429);
      }
      const startedAt = timestamp();
      try {
        const found = await readAccounts(connection, {
          // With what was saved of its history: a connector that reads balances and history together does it here,
          // and stops at, or goes on from, where the last sync got to.
          previous: {
            ...(connector.details ? store.sources.details(connection.id) : null),
            ...readSoFar(connection),
          },
          savedActivities: () => savedActivities(connection),
          psu: input.psu,
        });
        const { snapshot } = found;
        if (generation !== store.generation()) {
          throw fail('The workspace was restored during this read. Refresh again.', 409);
        }
        connection = found.connection;
        const externalIds = snapshot.accounts.map(a => a.externalId);
        const result = {
          id: randomUUID(),
          connectionId: connection.id,
          createdAt: timestamp(),
          expiresAt: new Date(now().getTime() + PREVIEW_MINUTES * 60_000).toISOString(),
          snapshot,
          appliedAt: null,
        };
        store.transaction(() => {
          const archiveIds = Object.fromEntries(
            snapshot.accounts.map(a => [
              a.externalId,
              store.history.ensure(connection.providerId, a.externalId, connection.label, connection.person),
            ]),
          );
          store.sources.putPreview(result);
          store.sources.put({
            ...connection,
            archiveIds: {
              ...archiveIds,
              // An overdraft's history is kept with its account's, though the source never lists it as an account.
              ...Object.fromEntries(Object.entries(connection.archiveIds ?? {}).filter(([id]) => isOverdraftId(id))),
            },
            archiveId: snapshot.accounts.length === 1 ? archiveIds[snapshot.accounts[0].externalId] : undefined,
            identityVerified: true,
            status: 'ready',
            externalAccountIds: externalIds,
            lastFetchedAt: timestamp(),
            retryAfter: new Date(now().getTime() + COOLDOWN_MS).toISOString(),
            lastError: null,
            ...NO_RETRY,
          });
          run(connection.id, 'preview', 'success', startedAt);
        });
        return result;
      } catch (error) {
        if (generation !== store.generation()) {
          throw fail('The workspace was restored during this read. Refresh again.', 409);
        }
        const message = userMessage(error, 'Could not read this source. Reconnect it or try again.');
        store.transaction(() => {
          store.sources.put({
            ...connection,
            status: error.code === 'consent_expired' ? 'expired' : 'error',
            lastError: message,
            ...(error.passing ? retryLater(connection, connector) : NO_RETRY),
            retryAfter: new Date(
              now().getTime() + (error.code === 'rate_limit' ? RATE_LIMIT_MS : COOLDOWN_MS),
            ).toISOString(),
          });
          run(connection.id, 'preview', 'error', startedAt, message);
        });
        throw fail(message, error.code === 'rate_limit' ? 429 : 400);
      }
    });
  }

  async function details(input) {
    return locked(input.connectionId, async () => {
      let connection = get(input.connectionId);
      const connector = connectorFor(connection);
      // Linked before histories had an owner: nothing is read from it, or into it, until its accounts are read anew.
      if (connection.person && (connection.externalAccountIds ?? []).some(id => anothers(connection, id))) {
        throw fail('Sync this source first.', 409);
      }
      const generation = store.generation();
      const cached = store.sources.details(connection.id);
      // A connection shared with others whose details aren't split by account: a member has none to see, and asking
      // the provider again wouldn't change that.
      const viewer = currentViewer();
      // Someone else's source: what is saved of an account they share, and the provider is never asked for them.
      if (viewer?.role === 'member' && connection.person !== viewer.id) {
        const { archiveId } = forViewer(connection);
        return archiveId ? store.history.compose(archiveId, cached) : cached?.accounts ? cached : null;
      }
      const on = accounts => accounts.filter(a => a.source?.connectionId === connection.id).length;
      if (
        !cached &&
        currentViewer()?.role === 'member' &&
        on(store.allAccounts().accounts) > on(store.accounts().accounts)
      ) {
        return null;
      }
      if (cached && !input.refresh && connection.archiveId) return store.history.compose(connection.archiveId, cached);
      if (connection.fileOnly) return store.history.compose(connection.archiveId, cached);
      if (connection.status === 'disconnected') {
        if (connection.archiveId) return store.history.compose(connection.archiveId, cached);
        throw fail('Reconnect to refresh investment details.');
      }
      if (!connector.details) throw fail('This source does not provide investment details.');
      const startedAt = timestamp();
      try {
        if (!connection.identityVerified || !connection.archiveId) {
          const { snapshot, connection: own } = await readAccounts(connection);
          if (generation !== store.generation()) throw fail('The workspace was restored. Refresh again.', 409);
          if (snapshot.accounts.length !== 1) throw fail('Choose a source account before reading details.');
          const externalId = snapshot.accounts[0].externalId;
          connection = {
            ...own,
            archiveId: store.history.ensure(own.providerId, externalId, own.label, own.person),
            externalAccountIds: [externalId],
            identityVerified: true,
          };
          store.sources.put(connection);
        }
        const fetched = retainSourceHistory(
          connection.identityVerified ? cached : null,
          await connector.details(
            context(connection, {
              previous: cached,
              // Rows already saved for this account, for a connector whose provider changed how it names them.
              savedActivities: () => savedActivities(connection),
            }),
          ),
        );
        await markMaturities(fetched.positions, generation);
        if (generation !== store.generation()) throw fail('The workspace was restored. Refresh again.', 409);
        if (fetched.accountExternalId && !connection.externalAccountIds?.includes(fetched.accountExternalId)) {
          throw fail('The position report identifies a different source account. Saved history is unchanged.');
        }
        store.transaction(() => {
          const conflicts = store.history.ingest(connection.archiveId, fetched);
          if (conflicts) {
            fetched.warnings = [
              ...fetched.warnings,
              `${conflicts} historical records disagree with saved data. Saved values were retained.`,
            ];
          }
          store.sources.putDetails(connection.id, fetched);
          run(connection.id, 'details', 'success', startedAt);
        });
        return store.history.compose(connection.archiveId, fetched);
      } catch (error) {
        if (generation !== store.generation()) throw fail('The workspace was restored. Refresh again.', 409);
        const message = userMessage(error, 'Could not refresh source details. Saved history is unchanged.');
        run(connection.id, 'details', 'error', startedAt, message);
        throw fail(message, error.status || 400);
      }
    });
  }

  return { preview, details, recentOutcome };
}
