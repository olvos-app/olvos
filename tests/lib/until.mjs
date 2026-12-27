// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Waiting in a test: for the thing itself, never for a guessed number of milliseconds.

/** Resolves once `check()` is true, letting other work run in between; fails, rather than hangs, if it never is. */
export async function until(check, what = 'what the test waits for', limit = 10_000) {
  const end = performance.now() + limit;
  while (!check()) {
    if (performance.now() > end) throw Error(`Never happened: ${what}`);
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

/** Lets every promise that can already move on do so. */
export async function flush() {
  for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));
}
