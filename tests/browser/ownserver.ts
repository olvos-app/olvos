// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A server for one spec file, for what the shared one can't be: sign-in on, several people, a store to change directly.
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfig } from '../../server/config.mjs';
import { createHandler } from '../../server/http/handler.mjs';
import { createFX } from '../../server/markets/fx.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { createStore } from '../../server/storage/store.mjs';
import { syntheticFetch } from '../fixtures/providers.mjs';
import { type APIRequestContext, expect } from './clock';

/** Starts it on a free port with an empty store of its own; `stop` removes both. */
export async function ownServer(env: Record<string, string> = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'olvos-own-server-'));
  const store = createStore(directory);
  const fx = createFX(store, { fetchImpl: syntheticFetch });
  const server = http.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const config = loadConfig({
    PORT: String(port),
    DATA_DIR: directory,
    OLVOS_LOGOS: 'off',
    OLVOS_PRICES: 'off',
    ...env,
  });
  server.on('request', createHandler(store, null, createSources(store, { fx, fetchImpl: syntheticFetch }), fx, config));
  const stop = () => {
    server.closeAllConnections();
    server.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  };
  return { base: `http://127.0.0.1:${port}`, store, stop };
}

/** Someone the signed-in admin (`api`) invites, who has set their password; gives their id. */
export async function addPerson(api: APIRequestContext, name: string, password: string): Promise<string> {
  const added = await api.post('/api/household/add', { data: { name } });
  expect(added.ok(), await added.text()).toBeTruthy();
  const { person, token } = await added.json();
  // Without the admin's cookie: accepting signs the new person in, and the admin stays who `api` is.
  const joined = await fetch(new URL('/api/auth/invite/accept', added.url()), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  });
  expect(joined.ok, await joined.text()).toBeTruthy();
  return person.id;
}
