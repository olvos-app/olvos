// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Background sync on each source's interval. A source whose last read failed for a passing reason (no connection, the
// provider down, a rate limit) is tried again by itself, later each time. One that needs a review, new credentials or
// a sign-in waits for a person; file-only sources never sync by themselves.
import { INTERVAL_MS } from './sources/sources.mjs';

export const DEFAULT_SYNC = 'daily';
/** How long one source may hold up the others, and the backups and alerts after them. */
const PATIENCE_MS = 10 * 60_000;

export function createScheduler({
  store,
  sources,
  afterSync = () => {},
  afterTick = () => {},
  report = () => {},
  now = () => Date.now(),
  log = () => {},
  patience = PATIENCE_MS,
}) {
  const globalInterval = () => store.cache.get('settings')?.syncEvery || DEFAULT_SYNC;
  const intervalOf = connection => {
    const own = connection.syncEvery && connection.syncEvery !== 'default' ? connection.syncEvery : globalInterval();
    return INTERVAL_MS[own] ?? null; // 'off' → null
  };
  /** When this source will sync next by itself (ISO), or null when it won't. */
  function nextSync(connection) {
    const every = intervalOf(connection);
    if (!every || connection.fileOnly || connection.needsReview) return null; // file-only: updated by imports
    const time = value => Date.parse(value || 0) || 0;
    if (connection.consentExpiresAt && time(connection.consentExpiresAt) < now()) return null;
    const cooled = Math.max(time(connection.retryAfter), now());
    if (connection.status === 'error' && connection.lastAppliedAt && connection.retryAt) {
      return new Date(Math.max(time(connection.retryAt), cooled)).toISOString();
    }
    if (connection.status !== 'ready') return null;
    // A read that couldn't be saved counts too: it used one of the reads the source allows.
    const last = Math.max(time(connection.lastAppliedAt), time(connection.lastFetchedAt));
    return new Date(Math.max(last + every, cooled)).toISOString();
  }

  let running = false;
  /** Work after the syncs, such as on a full disk: a failure is logged and tried again next pass, never the server's end. */
  async function step(work) {
    try {
      await work();
    } catch (error) {
      log('background_work_failed', { error });
    }
  }
  const underWay = new Set(); // sources whose last sync outlasted its pass and is still going
  /** A source's sync, or 'slow' once it has taken too long: it goes on by itself while the others get their turn. */
  async function syncInTurn(id) {
    let timer;
    let slow = false;
    const going = sources.sync({ connectionId: id });
    underWay.add(id);
    void going
      .then(
        result => slow && result.status === 'synced' && step(afterSync),
        error => slow && log('background_sync_failed', { provider: store.sources.get(id)?.providerId, error }),
      )
      .finally(() => underWay.delete(id));
    try {
      return await Promise.race([
        going,
        new Promise(resolve => {
          timer = setTimeout(() => {
            slow = true;
            resolve({ status: 'slow' });
          }, patience);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  /** One pass: sync every source that is due. Returns what happened, for tests and logs. */
  async function tick() {
    if (running) return [];
    running = true;
    const results = [];
    try {
      for (const connection of store.sources.list()) {
        const due = nextSync(connection);
        if (!due || Date.parse(due) > now() || underWay.has(connection.id)) continue;
        try {
          const result = await syncInTurn(connection.id);
          results.push({ id: connection.id, status: result.status });
          report({ provider: connection.providerId, result: result.status });
        } catch (error) {
          results.push({ id: connection.id, status: 'error', message: error.message });
          report({ provider: connection.providerId, result: 'error' });
          log('background_sync_failed', { provider: connection.providerId, error });
        }
      }
      if (results.some(r => r.status === 'synced')) await step(afterSync);
      // Statement-based holdings: refresh their market prices (twice a day at most).
      try {
        const onError = (connection, error) => log('price_update_failed', { provider: connection.providerId, error });
        for (const id of (await sources.reprice?.({ onError })) ?? []) results.push({ id, status: 'repriced' });
        await sources.syncPriceHistory?.();
      } catch (error) {
        log('price_update_failed', { error });
      }
      await step(() => afterTick(results));
    } finally {
      running = false;
    }
    return results;
  }
  return { tick, nextSync, intervalOf };
}
