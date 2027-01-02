// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One fetch shared by read() and details() of the same sync, kept for a minute and never longer.
import { createHash } from 'node:crypto';

const KEEP_MS = 60_000;
const caches = new WeakMap();

/** The value of `fn` for this HTTP client, `key` and credentials: the same one within a minute. */
export async function memo(ctx, key, fn) {
  const fetchImpl = ctx.fetch || fetch;
  if (!caches.has(fetchImpl)) caches.set(fetchImpl, new Map());
  const cache = caches.get(fetchImpl);
  const id = createHash('sha256')
    .update(JSON.stringify([key, ctx.credentials]))
    .digest('hex');
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = await fn();
  // Counted from when it was read: a long read would otherwise be too old at once, and done twice.
  const entry = { at: Date.now(), value };
  cache.set(id, entry);
  // It holds balances, so it goes by itself, without keeping the process open.
  setTimeout(() => cache.get(id) === entry && cache.delete(id), KEEP_MS).unref();
  return entry.value;
}
