// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A new store in a temporary folder, as most tests need one. It opens with the sample workspace.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createStore } from '../../server/storage/store.mjs';

/** Runs `run(folder)` in a temporary folder, then removes it. */
export async function withFolder(run) {
  const folder = await mkdtemp(join(tmpdir(), 'olvos-test-'));
  try {
    return await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs `run(store, folder)`, then closes the store and removes its folder. */
export const withStore = run =>
  withFolder(async folder => {
    const store = createStore(folder);
    try {
      return await run(store, folder);
    } finally {
      store.close();
    }
  });
