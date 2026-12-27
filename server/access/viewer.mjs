// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Who a request is for: the store answers every read for this viewer (a member sees own and joint accounts at their
// share). The server's own work runs without a viewer and sees everything.
import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage();

/** Run `fn` as this viewer: { id, role: 'admin' | 'member', mode: 'me' | 'household' }. */
export const asViewer = (viewer, fn) => context.run(viewer, fn);
/** Run `fn` as the server's own work, seeing everything: for checks that must count what the viewer can't see. */
export const asServer = fn => context.exit(fn);
/** The viewer of the request being handled, or null for the server's own work. */
export const currentViewer = () => context.getStore() ?? null;
/** A short key for caches: answers for one viewer are never handed to another. */
export const viewerKey = () => {
  const viewer = currentViewer();
  return viewer
    ? `${viewer.id}:${viewer.role === 'admin' && viewer.mode === 'household' ? 'household' : 'me'}`
    : 'server';
};
