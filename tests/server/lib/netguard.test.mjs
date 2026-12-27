// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An address typed into a source (a Solana RPC URL, a SimpleFIN link) reaches this machine or a private network only
// when the server runs for this computer alone; any server others can open refuses it, whatever the name resolves to.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { loadConfig } from '../../../server/config.mjs';
import { connectors } from '../../../server/connectors/index.mjs';
import { ConnectorError } from '../../../server/connectors/sdk.mjs';
import { publicAddress, publicFetch } from '../../../server/lib/netguard.mjs';
import { UA } from '../../../server/operations/useragent.mjs';
import * as fixture from '../../connectors/solana.fixture.mjs';

test('private, loopback, link-local, shared and special addresses are told apart from public ones', () => {
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    'fec0::1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '::ffff:0:7f00:1',
    '64:ff9b::a00:1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::a00:1',
    '2002:7f00:1::',
    '2001::1',
    '10.0.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '255.255.255.255',
    '::ffff:8.8.8.8',
    'fc00::1',
    'ff02::1',
    '2001:db8::1',
    'not an address',
  ]) {
    assert.equal(publicAddress(address), false, address);
  }
  // NAT64 on an IPv6-only host carries public IPv4 services: judged by the address inside.
  for (const address of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.0.78.9', '2606:4700::1111', '64:ff9b::808:808']) {
    assert.equal(publicAddress(address), true, address);
  }
});

test('a server others can open refuses private addresses, also behind a public-looking name', async () => {
  const names = { 'inside.example.com': ['203.0.113.80', '10.0.0.5'], 'node.example.com': ['192.168.1.20'] };
  const lookup = async host => (names[host] ?? []).map(address => ({ address, family: 4 }));
  const guarded = publicFetch(fetch, { lookup });
  for (const url of [
    'https://10.0.0.5/',
    'https://[::1]:8899/',
    'https://[::ffff:7f00:1]/',
    'https://0x7f.1/',
    'https://localhost:8899/',
    'https://node.localhost/',
    'https://inside.example.com/',
    'https://node.example.com/',
  ]) {
    await assert.rejects(guarded(url), error => error instanceof ConnectorError && error.code === 'credentials', url);
  }
  // Run for this computer alone, it is the fetch itself.
  const own = async () => new Response('{}');
  assert.equal(publicFetch(own, { allowLocal: true, lookup }), own);
});

test('the address checked is the one connected to, so a name cannot answer differently for the request', async () => {
  const seen = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      seen.push({
        method: request.method,
        url: request.url,
        body,
        header: request.headers['x-test'],
        agent: request.headers['user-agent'],
      });
      if (request.url === '/packed') {
        response.writeHead(200, { connection: 'close', 'content-encoding': 'gzip' });
        response.end(gzipSync('{"packed":true}'));
        return;
      }
      if (request.url === '/moved') {
        response.writeHead(302, { connection: 'close', location: 'http://10.0.0.5/' }).end();
        return;
      }
      // Each request a connection of its own, so each is looked up (a kept connection stays on the checked address).
      response.writeHead(201, {
        connection: 'close',
        'content-type': 'application/json',
        'set-cookie': ['a=1', 'b=2'],
      });
      response.end('{"ok":true}');
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  try {
    // Stand-ins: the test server's 127.0.0.1 counts as public here; 10.0.0.5 stays private. The name answers public
    // first and private after: only one answer is ever asked for, and it is the address used.
    let asked = 0;
    const lookup = async () =>
      asked++ === 0 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '10.0.0.5', family: 4 }];
    const isPublic = address => address === '127.0.0.1';
    const guarded = publicFetch(fetch, { lookup, isPublic });
    const response = await guarded(`http://rpc.example.com:${port}/rpc?x=1`, {
      method: 'POST',
      headers: { 'X-Test': 'yes', 'Content-Type': 'application/json' },
      body: '{"jsonrpc":"2.0"}',
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.deepEqual(seen, [{ method: 'POST', url: '/rpc?x=1', body: '{"jsonrpc":"2.0"}', header: 'yes', agent: UA }]);
    assert.equal(asked, 1);
    // The second answer is private: refused before anything is sent.
    await assert.rejects(guarded(`http://rpc.example.com:${port}/again`), ConnectorError);
    assert.equal(seen.length, 1);
    // A redirect is never followed; with redirect: 'error' it fails as fetch's would.
    const always = publicFetch(fetch, { lookup: async () => [{ address: '127.0.0.1', family: 4 }], isPublic });
    assert.equal((await always(`http://rpc.example.com:${port}/moved`)).status, 302);
    await assert.rejects(always(`http://rpc.example.com:${port}/moved`, { redirect: 'error' }), TypeError);
    assert.equal(seen.filter(row => row.url === '/moved').length, 2);
    // A compressed answer is read as fetch would read it.
    assert.deepEqual(await (await always(`http://rpc.example.com:${port}/packed`)).json(), { packed: true });
  } finally {
    server.close();
  }
});

test('only a server this computer alone can open may reach private addresses', () => {
  const password = 'synthetic-password-1234';
  assert.equal(loadConfig({}).localOnly, true);
  assert.equal(loadConfig({ HOST: '0.0.0.0', OLVOS_PASSWORD: password }).localOnly, false);
  assert.equal(loadConfig({ OLVOS_URL: 'http://192.168.1.10:5173', OLVOS_PASSWORD: password }).localOnly, false);
  assert.equal(loadConfig({ OLVOS_TRUST_PROXY: 'true', OLVOS_PASSWORD: password }).localOnly, false);
  assert.equal(loadConfig({ FLY_APP_NAME: 'example', OLVOS_PASSWORD: password }).localOnly, false);
});

test('a Solana RPC URL on a private network is refused with the reason, not as a network fault', async () => {
  const c = connectors.get('solana');
  const credentials = c.validate({ ...fixture.fields, rpcUrl: 'https://192.168.1.20:8899' });
  const fetch = publicFetch(fixture.fetch, { lookup: async () => [] });
  await assert.rejects(
    c.read({ credentials, fetch, now: () => new Date('2026-10-28T12:00:00Z') }),
    error => error instanceof ConnectorError && error.code === 'credentials' && /private network/.test(error.message),
  );
});
