// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One job for each key, shared by everyone who asks for it.

/**
 * Starts `start(key)` once and gives every caller the same promise. A job that failed is forgotten, so asking again
 * later tries again.
 * @template T
 * @param {(key: string) => Promise<T>} start
 * @returns {(key: string) => Promise<T>}
 */
export function onceEach(start) {
  /** @type {Map<string, Promise<T>>} */
  const jobs = new Map();
  return key => {
    const known = jobs.get(key);
    if (known) return known;
    const job = start(key);
    jobs.set(key, job);
    job.catch(() => jobs.delete(key));
    return job;
  };
}
