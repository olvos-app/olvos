// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Remembers expensive read responses, in this process only. An entry belongs to one database revision, so any write
// makes it unusable: there's nothing to invalidate by hand, and a change can't show an old figure.
import { createHash } from 'node:crypto';

const LIFETIME_MS = 5 * 60_000; // bounds what isn't in the database, such as a day's rates that couldn't be fetched
const MAX_BYTES = 32_000_000;
const MAX_ENTRIES = 2_000;
/** A long request body isn't kept as its own key. */
const short = key => (key.length > 200 ? createHash('sha256').update(key).digest('base64') : key);

export function createReadCache({ revision, now = () => Date.now(), maxBytes = MAX_BYTES }) {
  const entries = new Map();
  const running = new Map();
  let bytes = 0;
  let current = null;
  function clear() {
    entries.clear();
    bytes = 0;
  }
  /** Drops everything at the first look after a write, which also frees the memory. */
  function sync() {
    const latest = revision();
    if (latest !== current) {
      clear();
      running.clear();
      current = latest;
    }
    return latest;
  }
  function remember(key, text, at) {
    if (text.length > maxBytes / 4) return;
    entries.set(key, { text, at });
    bytes += text.length;
    for (const [oldest, entry] of entries) {
      if (bytes <= maxBytes && entries.size <= MAX_ENTRIES) break;
      entries.delete(oldest);
      bytes -= entry.text.length;
    }
  }
  return {
    clear,
    /** The cached text for this key, or the result of `compute`. Failures aren't kept. */
    async run(name, compute) {
      const key = short(name);
      const started = sync();
      const entry = entries.get(key);
      if (entry && now() - entry.at < LIFETIME_MS) {
        entries.delete(key);
        entries.set(key, entry); // newest last, so the least recently used goes first
        return entry.text;
      }
      if (entry) {
        entries.delete(key);
        bytes -= entry.text.length;
      }
      if (running.has(key)) return running.get(key);
      const work = Promise.resolve()
        .then(compute)
        .then(text => {
          // Skipped when something was written meanwhile: the result may be from either side of that write.
          if (revision() === started) remember(key, text, now());
          return text;
        })
        .finally(() => {
          if (running.get(key) === work) running.delete(key);
        });
      running.set(key, work);
      return work;
    },
  };
}
