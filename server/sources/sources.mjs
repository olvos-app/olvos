// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The source engine: runs connectors and turns what they read into accounts, transactions and history; connectors
// never touch storage. Lifecycle: connect → (authorize → callback) → preview → apply; sync = preview + apply.
import { randomUUID } from 'node:crypto';

import { SYNC_INTERVALS } from '../../shared/app/sourcehealth.mjs';
import { ownedOnlyBy } from '../../shared/core/ownership.mjs';
import { DAY, localDate } from '../../shared/core/period.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { connectors as defaultConnectors } from '../connectors/index.mjs';
import { fail, outdated, refuse } from '../lib/errors.mjs';
import { createFX } from '../markets/fx.mjs';
import { createChanges } from '../storage/changes.mjs';
import { createBankSignIn } from './banksignin.mjs';
import { createFileSources } from './filesources.mjs';
import { createSourceApply } from './sourceapply.mjs';
import { createSourceCore, MAX_SOURCES, NO_RETRY, requireName, SKIP } from './sourcecore.mjs';
import { createSourcePrices } from './sourceprices.mjs';
import { createSourceReading } from './sourceread.mjs';

/** The time between syncs; 'off' has none. */
export const INTERVAL_MS = {
  '6h': 6 * 3_600_000,
  '12h': 12 * 3_600_000,
  daily: DAY,
  weekly: 7 * DAY,
};

/** Longer than any key, certificate or list of wallet addresses. */
const MAX_CREDENTIALS = 50_000;

export function createSources(
  store,
  {
    connectors = defaultConnectors,
    now = () => new Date(),
    fetchImpl = fetch,
    fx = createFX(store),
    prices = null,
    treasuries = null,
    priceHistory = null,
    feedOptions = {},
    // Whether sources may reach this machine or a private network: the server passes config.localOnly (true only when
    // this computer alone can open it). Left out, only a stand-in fetch (tests) may; the real network is guarded.
    allowLocal = fetchImpl !== fetch,
    lookup = undefined,
    changes = createChanges(store, { now, today: () => localDate(now()) }),
  } = {},
) {
  const core = createSourceCore(store, {
    connectors,
    now,
    fetchImpl,
    fx,
    prices,
    treasuries,
    priceHistory,
    feedOptions,
    allowLocal,
    lookup,
    changes,
  });
  const { busy, timestamp, get, connectorFor, locked, run, userMessage, mappedIn, whose, archivesOf, view } = core;
  const { apply } = createSourceApply(core);
  const { preview, details, recentOutcome } = createSourceReading(core);
  const { connectFile, rebuild, reprice, holdings, priceFeeds, rebuildManualPrices } = createFileSources(core);

  // Keep display names in the same transaction as the connection edit.
  function renameLinked(connection, label) {
    const workspace = store.accounts();
    const linked = workspace.accounts.filter(a => a.source?.connectionId === connection.id);
    // One account takes the source's name; with several, names that start with the old source name follow it
    // ("Example Card" → "My bank Card"). Names the user chose themselves stay.
    const rename = a =>
      linked.length === 1 || a.name === connection.label
        ? label
        : a.name.startsWith(`${connection.label} `)
          ? label + a.name.slice(connection.label.length)
          : a.name;
    if (label !== connection.label && linked.some(a => rename(a) !== a.name)) {
      store.saveAccounts({
        ...workspace,
        accounts: workspace.accounts.map(a => (linked.includes(a) ? { ...a, name: rename(a) } : a)),
      });
    }
    for (const archiveId of new Set(
      [connection.archiveId, ...Object.values(connection.archiveIds || {})].filter(Boolean),
    )) {
      store.history.rename(archiveId, label);
    }
  }

  /** Delete the saved history of a removed source, but not what an account that stays or another connection uses. */
  function removeArchives(connection, accounts, going) {
    const staying = accounts.filter(a => !going.has(a.id) && !going.has(a.overdraftOf));
    const mapped = connection.accountMappings ?? {};
    const kept = new Set(
      staying.flatMap(a =>
        [a.source.externalAccountId, ...Object.keys(mapped).filter(name => mapped[name] === a.id)].map(
          name => connection.archiveIds?.[name] ?? connection.archiveId,
        ),
      ),
    );
    const others = new Set(
      store.sources
        .list()
        .filter(c => c.id !== connection.id)
        .flatMap(archivesOf),
    );
    for (const archiveId of new Set(archivesOf(connection))) {
      if (kept.has(archiveId)) continue;
      if (!others.has(archiveId)) {
        store.history.remove(archiveId);
      } else if (going.size) {
        throw fail(
          'Another connection uses this history. Remove that connection before deleting the archived account.',
          409,
        );
      }
    }
  }

  return {
    holdings,
    priceFeeds,
    rebuildManualPrices,
    rebuild,
    reprice,
    async syncPriceHistory() {
      await priceFeeds.sync();
      return priceHistory?.sync();
    },
    ...createSourcePrices(core),
    ...createBankSignIn(core),
    priceSummary: () => priceHistory?.summary() ?? null,
    list() {
      // A member sees the history of the accounts they see, never another person's or one kept from a removed source.
      const seen =
        currentViewer()?.role === 'member' ? new Set(store.sources.list().map(view).flatMap(archivesOf)) : null;
      return {
        providers: [...connectors.values()].map(c => c.manifest),
        connections: store.sources.list().map(view),
        archives: store.history.list().filter(a => !seen || seen.has(a.id)),
      };
    },
    /** Whether the viewer may read or import statements into an archive: a member, only those of connections they made. */
    ownsArchive(archiveId) {
      if (currentViewer()?.role !== 'member') return true;
      return store.sources.list().some(c => whose(c) === currentViewer().id && archivesOf(view(c)).includes(archiveId));
    },

    connect(input) {
      const connector = connectors.get(input.providerId);
      if (!connector) throw fail('Unsupported provider.');
      if (connector.manifest.auth.type === 'none') return connectFile(connector, input);
      const typed = input.credentials ?? input.fields;
      if (JSON.stringify(typed ?? null).length > MAX_CREDENTIALS) throw fail('What was entered is too long.');
      const entered = connector.validate(typed);
      requireName(input.label);
      const existing = input.connectionId ? get(input.connectionId) : null;
      if (existing && existing.providerId !== input.providerId) throw fail('A source cannot change its provider.');
      if (existing && busy.has(existing.id)) throw fail('Wait for the current operation to finish.', 409);
      // A source disconnected first has no keys left to carry anything over from.
      const before =
        existing && connector.reconnect && existing.status !== 'disconnected'
          ? store.sources.credentials(existing.id)
          : null;
      const credentials = before ? connector.reconnect(entered, before) : entered;
      if (!existing && asServer(() => store.sources.list()).length >= MAX_SOURCES) {
        throw fail('Source limit reached. Reconnect an existing source.');
      }
      const redirect = connector.manifest.auth.type === 'redirect';
      const connection = {
        ...existing,
        id: existing?.id || randomUUID(),
        providerId: input.providerId,
        adapterVersion: connector.manifest.version,
        label: input.label.trim(),
        environment: 'real',
        status: redirect ? 'authorizing' : 'configured',
        createdAt: existing?.createdAt || timestamp(),
        // In a household, a connection a member makes is theirs, and so are the accounts it brings in.
        ...(existing?.person || currentViewer()?.role === 'member'
          ? { person: existing?.person ?? currentViewer().id }
          : {}),
        lastError: null,
        retryAfter: null,
        needsReview: false,
        ...NO_RETRY,
        identityVerified: false,
        consentExpiresAt: null,
        pendingAuth: null,
      };
      store.transaction(() => {
        store.sources.disconnect(connection.id);
        store.sources.clearDetails(connection.id);
        store.sources.put(connection, credentials);
        if (existing && existing.label !== connection.label) renameLinked(existing, connection.label);
      });
      return { ...view(connection), next: redirect ? 'authorize' : 'preview' };
    },

    preview,
    apply: input => locked(input.connectionId, () => apply(input)),
    details,

    /** Reads the source into its linked accounts; an account not yet linked returns the preview for review instead. */
    async sync(input) {
      if (get(input.connectionId).fileOnly) throw fail('This source is updated by importing statements.');
      // Read moments ago (the pause between reads hasn't passed): that read still stands, so it answers.
      const recent = await locked(input.connectionId, () => recentOutcome(get(input.connectionId)));
      if (recent) return recent;
      const result = await preview(input); // input.psu: present when a person pressed Sync
      const connection = get(input.connectionId);
      const mapped = mappedIn(connection, store.accounts());
      if (result.snapshot.accounts.some(a => !mapped(a.externalId))) {
        // Reading it again would only find the same question, so the source waits for the answer.
        store.sources.put({ ...connection, needsReview: true });
        return { status: 'review', preview: result };
      }
      const mappings = result.snapshot.accounts
        .filter(a => connection.accountMappings[a.externalId] !== SKIP)
        .map(a => ({ externalAccountId: a.externalId, accountId: connection.accountMappings[a.externalId] }));
      // Every account removed: nothing to save, which is still a successful sync.
      const applied = mappings.length
        ? await locked(input.connectionId, () =>
            apply({ connectionId: connection.id, previewId: result.id, fxMode: 'auto', mappings }),
          ).catch(error => {
            // Read but not saved: the source says so, instead of looking up to date.
            if (error.status === 409) throw error;
            const message = userMessage(error, 'What was read could not be saved. Try syncing again.');
            store.sources.put({ ...get(connection.id), lastError: message });
            run(connection.id, 'import', 'error', timestamp(), message);
            throw error;
          })
        : { workspace: store.accounts(), added: 0 };
      const warnings = [...result.snapshot.warnings, ...(applied.warnings ?? [])];
      if (connectorFor(connection).details) {
        try {
          await details({ connectionId: connection.id, refresh: true });
        } catch (error) {
          warnings.push(error.message);
        }
      }
      return { status: 'synced', workspace: applied.workspace, added: applied.added, warnings };
    },

    /** Rename a source or change how often it syncs on its own ('default' follows the global setting). */
    configure(input) {
      const connection = get(input.connectionId);
      if (busy.has(connection.id)) throw fail('Wait for the current operation to finish.', 409);
      const next = { ...connection };
      if (input.label !== undefined) {
        requireName(input.label);
        next.label = input.label.trim();
      }
      if (input.syncEvery !== undefined) {
        if (input.syncEvery !== 'default' && !SYNC_INTERVALS.includes(input.syncEvery)) {
          throw fail('Choose how often to sync.');
        }
        next.syncEvery = input.syncEvery;
      }
      store.transaction(() => {
        store.sources.put(next);
        if (input.label !== undefined) renameLinked(connection, next.label);
      });
      return view(next);
    },

    archive(input) {
      if (!store.history.get(input.archiveId)) throw fail('Saved history not found.', 404);
      return store.history.compose(input.archiveId);
    },

    /** Stops tracking one account of a source: it and its transactions go, its saved history stays, and syncs skip it. */
    async forgetAccount(input) {
      const account = store.accounts().accounts.find(a => a.id === input.accountId);
      if (!account?.source) throw fail('This account isn’t from a connected source.');
      // Its rows go with it: only as the page read them (`rows`, from /api/workspace/rows), not one synced since.
      if (typeof input.rows !== 'string') {
        throw outdated();
      }
      const connectionId = account.source.connectionId;
      return locked(connectionId, async () =>
        store.transaction(() => {
          if (input.rows !== store.transactions.revision(account.id)) {
            throw refuse('This was changed elsewhere meanwhile. Nothing was saved.', 'changed');
          }
          const connection = get(connectionId);
          // Every name the source has given it: a renewed approval names an account anew and keeps the old name too.
          const names = Object.entries(connection.accountMappings || {})
            .filter(([, id]) => id === account.id)
            .map(([name]) => name);
          const declined = new Set([...names, account.source.externalAccountId]);
          const w = store.accounts();
          const workspace = store.saveAccounts(w, { remove: [account.id] });
          store.sources.put({
            ...connection,
            accountMappings: {
              ...connection.accountMappings,
              ...Object.fromEntries([...declined].map(name => [name, SKIP])),
            },
          });
          return { workspace, removed: true };
        }),
      );
    },

    async remove(input) {
      return locked(input.connectionId, async () => {
        const kept = store.transaction(() => {
          const connection = get(input.connectionId);
          const viewer = currentViewer();
          const fills = a => a.source?.connectionId === connection.id;
          const shown = store.accounts().accounts.filter(fills);
          // Only the accounts the page named as the source's: one a sync added meanwhile isn't deleted unseen.
          // A page that doesn't say which it showed (one from an earlier version) deletes none.
          if (input.deleteAccounts === true && input.accounts === undefined) {
            throw outdated();
          }
          if (input.deleteAccounts === true) {
            const named = new Set(Array.isArray(input.accounts) ? input.accounts : []);
            if (shown.some(a => !named.has(a.id))) {
              throw refuse('This source has new accounts. Nothing was deleted.', 'changed');
            }
          }
          // A member deletes only what is wholly theirs. Every other account stays, as a manual one with its history.
          const going = new Set(
            input.deleteAccounts === true
              ? shown.filter(a => viewer?.role !== 'member' || ownedOnlyBy(a, viewer.id)).map(a => a.id)
              : [],
          );
          // As the server: an account this person doesn't see must not keep pointing at a source that is gone.
          asServer(() => {
            const w = store.allAccounts();
            if (input.deleteAccounts === true) removeArchives(connection, w.accounts.filter(fills), going);
            store.saveAccounts(
              {
                ...w,
                accounts: w.accounts
                  .filter(a => !going.has(a.id))
                  .map(a => {
                    if (!fills(a)) return a;
                    const { source: _source, ...manual } = a;
                    return manual;
                  }),
              },
              { remove: [...going] },
            );
          });
          store.sources.remove(connection.id);
          // One that another source still reads isn't this person's alone, so it isn't noted as theirs.
          const inUse = new Set(asServer(() => store.sources.list()).flatMap(archivesOf));
          for (const archiveId of archivesOf(connection)) {
            if (!inUse.has(archiveId)) store.history.keepFor(archiveId, whose(connection));
          }
          return shown.length - going.size;
        });
        const workspace = { ...store.accounts(), transactionCount: store.transactions.count() };
        return { workspace, removed: true, kept };
      });
    },

    async disconnect(input) {
      return locked(input.connectionId, async () => {
        const connection = get(input.connectionId);
        store.transaction(() => {
          store.sources.disconnect(connection.id);
          store.sources.put({ ...connection, status: 'disconnected', lastError: null, pendingAuth: null });
        });
        return { disconnected: true };
      });
    },
  };
}
