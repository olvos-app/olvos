// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: connecting, syncing and removing them, and statements read from files.
import { currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { DEFAULT_SYNC } from '../scheduler.mjs';

/** @param {import('../services.mjs').Services} services */
export function sourcesEndpoints({
  afterImport,
  autoCategory,
  categories,
  localCallback,
  notifications,
  psu,
  redirectUrl,
  scheduler,
  settings,
  sources,
  statements,
  store,
}) {
  return {
    get: {
      '/api/sources': (query, req) => {
        const list = sources.list();
        return {
          ...list,
          connections: list.connections.map(c => ({ ...c, nextSyncAt: scheduler.nextSync(c) })),
          syncEvery: settings().syncEvery || DEFAULT_SYNC,
          redirectUrl: redirectUrl(req),
          localRedirectUrl: localCallback(req),
          returnCheck: Boolean(settings().returnCheck),
        };
      },
    },
    post: {
      '/api/sources/connect': input => sources.connect(input),
      '/api/sources/authorize': (input, req) =>
        sources.authorize({ connectionId: input.connectionId, redirectUrl: redirectUrl(req) }),
      '/api/sources/preview': (input, req) => sources.preview({ ...input, psu: psu(req) }),
      '/api/sources/apply': input => afterImport(sources.apply(input)),
      '/api/sources/sync': (input, req) => afterImport(sources.sync({ ...input, psu: psu(req) })),
      '/api/sources/configure': input => sources.configure(input),
      // Sync every connected source, one after another (banks limit parallel reads).
      '/api/sources/sync-all': async (_input, req) => {
        const results = [];
        // A member's "sync everything" is everything they connected.
        const viewer = currentViewer();
        for (const c of sources.list().connections.filter(c => viewer?.role !== 'member' || c.person === viewer.id)) {
          if (c.fileOnly) {
            results.push({ id: c.id, label: c.label, status: 'skipped', message: 'Updated by importing statements' });
            continue;
          }
          // Set up but never read is read now (its first review follows); a sign-in to redo or a fault waits for
          // its card.
          if (c.status !== 'ready' && c.status !== 'configured') {
            results.push({ id: c.id, label: c.label, status: 'skipped', message: 'Needs attention first' });
            continue;
          }
          try {
            const r = await sources.sync({ connectionId: c.id, psu: psu(req) });
            results.push({ id: c.id, label: c.label, status: r.status, added: r.added ?? 0 });
          } catch (error) {
            // Access the bank withdrew shows up only on reading: that source needs signing in again, not a retry.
            const now = sources.list().connections.find(x => x.id === c.id)?.status;
            const reconnect = now === 'expired' || now === 'disconnected';
            results.push({ id: c.id, label: c.label, status: reconnect ? now : 'error', message: error.message });
          }
        }
        categories.apply();
        void autoCategory.run().catch(() => {});
        await notifications.tick({ force: true });
        return { results };
      },
      // A member refreshes only their own connections: a refresh starts from the saved details, which they may see in part.
      '/api/sources/details': input => {
        const viewer = currentViewer();
        const own = viewer?.role !== 'member' || store.sources.get(String(input.connectionId))?.person === viewer.id;
        return sources.details({ ...input, refresh: own ? input.refresh : false });
      },
      '/api/sources/disconnect': input => sources.disconnect(input),
      '/api/sources/remove': input => sources.remove(input),
      '/api/sources/forget-account': input => sources.forgetAccount(input),
      '/api/sources/archive': input => sources.archive(input),
      '/api/statements/preview': input => {
        if (!sources.ownsArchive(input.archiveId)) {
          throw fail('Choose one of your own sources.', 404);
        }
        return statements.preview(input);
      },
      // File-only sources (e.g. Revolut trading) rebuild their holdings and value from the new rows.
      '/api/statements/apply': async input => {
        const result = statements.apply(input);
        return { ...result, workspace: (await sources.rebuild(result.archiveId)).workspace };
      },
      '/api/statements/discard': input => statements.discard(input),
    },
  };
}
