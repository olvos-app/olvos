// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The app's page and service worker are checked on every visit: unchanged, they are answered with no body.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { serveFile } from '../../../server/http/static.mjs';

const root = mkdtempSync(join(tmpdir(), 'olvos-static-'));
mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
writeFileSync(join(root, 'dist', 'index.html'), '<!doctype html><title>Synthetic</title>');
writeFileSync(join(root, 'dist', 'assets', 'app-abc123.js'), 'console.log(1)');
const home = process.cwd();
process.chdir(root);
after(() => {
  process.chdir(home);
  rmSync(root, { recursive: true, force: true });
});

function serve(pathname, headers = {}) {
  const sent = { headers: {}, status: 200, body: null };
  const res = {
    setHeader: (name, value) => (sent.headers[name.toLowerCase()] = value),
    writeHead: status => (sent.status = status),
    end: body => (sent.body = body ?? null),
  };
  serveFile({ headers }, res, pathname);
  return sent;
}

test('the page carries a tag, and the same tag back is answered "not modified" with no body', () => {
  const first = serve('/');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'no-cache');
  const tag = first.headers.etag;
  assert.match(tag, /^W\/"[\w-]{22}"$/);
  const again = serve('/cash-flow', { 'if-none-match': tag });
  assert.equal(again.status, 304);
  assert.equal(again.body, null);
  assert.ok(again.headers['content-security-policy'], 'the policy still comes with it');
  assert.equal(serve('/', { 'if-none-match': `"other" , ${tag}` }).status, 304, 'one of several');
  const started = performance.now();
  for (let i = 0; i < 5; i++) assert.equal(serve('/', { 'if-none-match': `${'\t'.repeat(16000)}x` }).status, 200);
  assert.ok(performance.now() - started < 500, 'a long header is read at once');
});

test('a rebuilt page of the same size gets a new tag, so an old tag brings the whole page', () => {
  const page = join(root, 'dist', 'index.html');
  const tag = serve('/').headers.etag;
  writeFileSync(page, '<!doctype html><title>Synthetik</title>');
  utimesSync(page, new Date(), new Date(Date.now() + 5000));
  const rebuilt = serve('/', { 'if-none-match': tag });
  assert.equal(rebuilt.status, 200);
  assert.notEqual(rebuilt.headers.etag, tag);
});

test('content-hashed assets are kept by the browser and carry no tag', () => {
  const asset = serve('/assets/app-abc123.js');
  assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(asset.headers.etag, undefined);
});

test('an encoding the browser refuses is never sent, and the one it accepts most is', () => {
  const sent = accept =>
    serve('/', accept === undefined ? {} : { 'accept-encoding': accept }).headers['content-encoding'];
  assert.equal(sent('gzip, deflate, br, zstd'), 'br');
  assert.equal(sent('br;q=0, gzip;q=1'), 'gzip');
  assert.equal(sent('BR; Q=0.2, gzip;q=0.8'), 'gzip');
  assert.equal(sent('gzip;q=0'), undefined);
  assert.equal(sent('*;q=0'), undefined);
  assert.equal(sent('br;q=0, *'), 'gzip');
  assert.equal(sent('identity, gzip;q=0.5'), undefined);
  assert.equal(sent(undefined), undefined);
});
