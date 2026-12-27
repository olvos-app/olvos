// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Published pictures come only from the server started for them, and only from sample data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { freePort, sampleReady } from '../../scripts/lib/sampleserver.mjs';

async function answering(t, workspace) {
  const port = await freePort();
  const server = createServer((_, res) => res.end(JSON.stringify(workspace))).listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${port}`;
}
function child(t, code) {
  const started = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
  t.after(() => started.kill());
  return started;
}
const RUNNING = 'setInterval(() => {}, 1000)';

test('a sample server that runs and shows the sample is ready', async t => {
  await sampleReady(child(t, RUNNING), await answering(t, { demo: true }));
});

test('another server on the address never stands in for one that stopped', async t => {
  const stopped = child(t, 'process.exit(1)');
  await once(stopped, 'exit');
  await assert.rejects(sampleReady(stopped, await answering(t, { demo: true })), /stopped before it was ready/);
});

test('data that is not the sample is refused, and a server that never answers is given up on', async t => {
  await assert.rejects(sampleReady(child(t, RUNNING), await answering(t, { demo: false })), /other than sample data/);
  await assert.rejects(sampleReady(child(t, RUNNING), `http://127.0.0.1:${await freePort()}`, 2), /too long/);
});
