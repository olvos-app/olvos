// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every address the server answers has an access decision, and every listed one is served.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { endpointsFor } from '../../../server/endpoints/index.mjs';
import { ROUTES } from '../../../server/http/routes.mjs';

// The areas only read their services when an endpoint runs, so a stand-in is enough to list the addresses.
const { get, post } = endpointsFor(new Proxy({}, { get: () => () => {} }));
const handler = readFileSync(new URL('../../../server/http/handler.mjs', import.meta.url), 'utf8');

test('every route the handler serves has an access decision in server/http/routes.mjs, and every listed route is served', () => {
  const served = new Set([...Object.keys(get), ...Object.keys(post)]);
  for (const path of served) assert.ok(ROUTES[path], `${path} isn't in server/http/routes.mjs`);
  // A few streams and sign-in steps are answered by the handler itself rather than an area.
  for (const path of Object.keys(ROUTES)) {
    assert.ok(served.has(path) || handler.includes(`'${path}'`), `${path} is listed but not served`);
  }
});

test('each GET route is listed for GET and each POST route for POST', () => {
  for (const path of Object.keys(get)) assert.ok(ROUTES[path].methods.includes('GET'), `${path}: GET`);
  for (const path of Object.keys(post)) assert.ok(ROUTES[path].methods.includes('POST'), `${path}: POST`);
});

test('each route says its methods and access, and only reads may be cached', () => {
  for (const [path, route] of Object.entries(ROUTES)) {
    assert.ok(route.methods.length && route.methods.every(m => m === 'GET' || m === 'POST'), `${path}: methods`);
    assert.ok(['any', 'admin-writes', 'admin'].includes(route.access), `${path}: access`);
    if (route.cache) assert.notEqual(route.access, 'admin', `${path}: an admin-only answer is never shared`);
  }
});
