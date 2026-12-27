// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Is there a newer Olvos? Off unless OLVOS_UPDATE_CHECK=on, because it asks GitHub. When on, it asks at most once a
// day, sends nothing but the request itself (no version, no identifier), and only says so in Settings → About.
import { DAY } from '../../shared/core/period.mjs';
import { readText } from '../lib/http.mjs';
import { REPOSITORY, UA } from './useragent.mjs';

export const UPDATE_KEY = 'update-check-v1';
export const RELEASES = `${REPOSITORY.replace('https://github.com/', 'https://api.github.com/repos/')}/releases/latest`;
const MAX_BYTES = 1_000_000;
const VERSION = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,6})$/;

/** Whether release `latest` is newer than `current` (plain x.y.z versions; anything else is never newer). */
export function isNewer(latest, current) {
  const a = VERSION.exec(String(latest ?? ''));
  const b = VERSION.exec(String(current ?? ''));
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  return false;
}

export function createUpdateCheck(store, { enabled = false, current, fetchImpl = fetch, now = () => new Date() } = {}) {
  let running = null;
  async function check() {
    if (!enabled) return;
    const saved = store.cache.get(UPDATE_KEY);
    if (saved && now().getTime() - Date.parse(saved.checkedAt) < DAY) return;
    running ??= (async () => {
      const checkedAt = now().toISOString();
      try {
        const r = await fetchImpl(RELEASES, {
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': UA },
        });
        // 404: no release published yet, a real answer. Anything else that isn't a release (a refusal, a rate limit,
        // a server error, an unreadable body) is a failed look, never "up to date".
        if (r.status === 404) {
          store.cache.put(UPDATE_KEY, { checkedAt, latest: null, url: null });
          return;
        }
        if (!r.ok) throw Error(`GitHub answered ${r.status}`);
        const body = JSON.parse(await readText(r, MAX_BYTES));
        const tag = typeof body?.tag_name === 'string' && VERSION.test(body.tag_name) ? body.tag_name : null;
        if (!tag) throw Error('No release version in the answer');
        const url =
          typeof body?.html_url === 'string' && body.html_url.startsWith(`${REPOSITORY}/`) ? body.html_url : null;
        store.cache.put(UPDATE_KEY, { checkedAt, latest: tag.replace(/^v/, ''), url });
      } catch {
        store.cache.put(UPDATE_KEY, {
          checkedAt,
          latest: saved?.latest ?? null,
          url: saved?.url ?? null,
          failed: true,
        });
      }
    })().finally(() => (running = null));
    return running;
  }
  return {
    check,
    /** For Settings → About: this version, and a newer one when the last look found it. */
    status() {
      const saved = enabled ? store.cache.get(UPDATE_KEY) : null;
      const newer = isNewer(saved?.latest, current);
      return {
        current,
        enabled,
        checkedAt: saved?.checkedAt ?? null,
        // The last look didn't get an answer: "up to date" would be a claim nobody checked.
        ...(saved?.failed ? { failed: true } : {}),
        ...(newer ? { latest: saved.latest, url: saved.url } : {}),
      };
    },
  };
}
