// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// With no sign-in only this machine is answered, wherever the server listens and whatever name a request gives.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { answeredWithoutSignIn, fromHere } from '../../../server/lib/nearby.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const interfaces = () => ({ eth0: [{ address: '192.168.1.10' }, { address: 'fe80::1%eth0' }] });

test('loopback and the machine’s own addresses are here; others are not', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '192.168.1.10', '::ffff:192.168.1.10', 'fe80::1']) {
    assert.equal(fromHere(address, interfaces), true, address);
  }
  for (const address of ['192.168.1.20', '192.168.1.1', '::ffff:10.0.0.5', '', undefined]) {
    assert.equal(fromHere(address, interfaces), false, String(address));
  }
});

test('in Docker with no password the computer itself is answered, a neighbouring container is not', () => {
  const routes = () =>
    'Iface\tDestination\tGateway\tFlags\neth0\t00000000\t010011AC\t0003\neth0\t000011AC\t00000000\t0001\n';
  const ask = (address, rest) =>
    answeredWithoutSignIn(address, { interfaces, docker: () => true, podman: () => false, routes, ...rest });
  assert.equal(ask('172.17.0.1'), true, 'the published port');
  assert.equal(ask('::ffff:172.17.0.1'), true);
  assert.equal(ask('127.0.0.1'), true, 'the health check');
  assert.equal(ask('172.17.0.3'), false, 'another container');
  assert.equal(ask('0.0.0.0'), false);
  assert.equal(ask('172.17.0.1', { routes: () => '' }), false, 'a network with no gateway');
  assert.equal(ask('172.17.0.3', { docker: () => false, podman: () => true }), true);
  assert.equal(ask('172.17.0.1', { docker: () => false }), false, 'outside a container');
});

test('open to the network with no password, a request claiming to be local is refused', async () => {
  await withStore(async store => {
    const ask = env => {
      const fx = createFX(store);
      return client(createHandler(store, null, createSources(store, { fx }), fx, loadConfig(env)));
    };
    const open = ask({ HOST: '0.0.0.0' });
    const local = { host: '127.0.0.1:5173' };
    assert.equal((await open('/api/workspace', { ...local, ip: '192.168.1.20' })).status, 403);
    assert.equal((await open('/api/workspace', { ...local, ip: '127.0.0.1' })).status, 200);
    assert.equal((await open('/healthz', { ...local, ip: '192.168.1.20' })).status, 200, 'health checks still work');
    // With a sign-in, that is what decides.
    const secured = ask({
      HOST: '0.0.0.0',
      OLVOS_URL: 'http://192.168.1.10:5173',
      OLVOS_PASSWORD: 'synthetic horse battery',
    });
    const other = await secured('/api/workspace', { host: '192.168.1.10:5173', ip: '192.168.1.20' });
    assert.equal(other.status, 401);
    // Another app's cookie on the same host, written its own way, is none of ours.
    const mixed = await secured('/api/auth/status', { host: '192.168.1.10:5173', cookie: 'other=100%; more=%E0%A4%A' });
    assert.equal(mixed.status, 200);
  });
});
