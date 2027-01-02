// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the household shares (keys, caches, price links, the server's start) holds up whatever one person or page does.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createCategorization, ruleTagsFor } from '../../../server/cashflow/categorization.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createAllowance } from '../../../server/lib/allowance.mjs';
import { withStore } from '../../lib/store.mjs';

const member = id => ({ id, role: 'member', mode: 'household' });

test('a member’s daily share of a paid key runs out for them alone, and starts again the next day', () => {
  let day = '2026-10-01';
  const allowance = createAllowance(2, () => day);
  const take = id => asViewer(member(id), () => allowance.take());
  assert.deepEqual([take('sam'), take('sam'), take('sam')], [true, true, false]);
  assert.equal(take('alex'), true);
  for (let i = 0; i < 5; i++) {
    assert.equal(
      asViewer({ id: 'admin', role: 'admin' }, () => allowance.take()),
      true,
    );
  }
  for (let i = 0; i < 5; i++) assert.equal(allowance.take(), true, 'the server’s own work is not counted');
  day = '2026-10-02';
  assert.equal(take('sam'), true);
});

test('saved rules that can’t be used never stop the server, nor does a tag that isn’t text', () =>
  withStore(store => {
    assert.deepEqual(ruleTagsFor({ description: 'Coffee' }, [{ text: 'coffee', tag: { a: 1 } }]), []);
    store.cache.put('categoryRules', [{ text: 'coffee', category: 'Groceries', tag: 5 }]);
    createCategorization(store).apply();
    createHandler(store, null, undefined, undefined, loadConfig({}));
  }));

test('another site’s page gets no answer to tell anything from; a link or sign-in coming back does', () =>
  withStore(async store => {
    const handler = createHandler(store, null, undefined, undefined, loadConfig({}));
    const ask = async headers => {
      const res = {
        headersSent: false,
        setHeader() {},
        writeHead: status => (res.statusCode = status),
        end: () => {},
        statusCode: 200,
      };
      const req = { method: 'GET', url: '/api/auth/status', headers: { host: '127.0.0.1:5173', ...headers } };
      await handler({ ...req, socket: { remoteAddress: '127.0.0.1' } }, res);
      return res.statusCode;
    };
    assert.equal(await ask({}), 200);
    assert.equal(await ask({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }), 200);
    assert.equal(await ask({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }), 403);
    assert.equal(await ask({ 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' }), 403);
    assert.equal(await ask({ 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }), 200);
  }));
