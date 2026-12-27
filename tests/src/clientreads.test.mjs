// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The browser's reads (src/lib/api/client.ts): one in flight or kept never answers for another moment, household view,
// person or server.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';

const READ = 'cashflow';

/** The module alone, with the server, the page's words and the network stood in for. */
async function page(fn, { app = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-reads-'));
  const saved = { fetch: globalThis.fetch, window: globalThis.window, localStorage: globalThis.localStorage };
  try {
    const source = await readFile(new URL('../../src/lib/api/client.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    await writeFile(
      join(dir, 'client.mjs'),
      outputText
        .replace("'../../i18n'", "'./i18n.mjs'")
        .replace("'../native'", "'./native.mjs'")
        .replace("'../server'", "'./server.mjs'"),
    );
    await writeFile(join(dir, 'native.mjs'), 'export const native = () => undefined;');
    await writeFile(join(dir, 'i18n.mjs'), 'export const i18n = { t: key => key };');
    await writeFile(
      join(dir, 'server.mjs'),
      `export const APP = ${app}; let address = ''; export const go = to => (address = to);
       export const serverAddress = () => address; export const serverUrl = path => address + path;
       export const authHeader = () => ({}); export const setAppToken = () => {};`,
    );
    /** Every request waiting for its answer, and what was sent. */
    const sent = [];
    const events = [];
    globalThis.fetch = (url, options) =>
      new Promise(resolve =>
        sent.push({
          url,
          headers: options.headers,
          answer: (json, status = 200) =>
            resolve({ ok: status < 400, status, json: async () => json, headers: new Headers() }),
        }),
      );
    const target = new EventTarget();
    globalThis.window = Object.assign(target, { clearTimeout, setTimeout });
    target.dispatchEvent = event => events.push(event.type);
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    const client = await import(pathToFileURL(join(dir, 'client.mjs')));
    const { go } = await import(pathToFileURL(join(dir, 'server.mjs')));
    const post = async (path, json = {}) => {
      const done = client.api(path, {});
      sent.at(-1).answer(json);
      return done;
    };
    await fn({ ...client, go, sent, events, post });
  } finally {
    Object.assign(globalThis, saved);
    await rm(dir, { recursive: true, force: true });
  }
}

/** A read begun before `change` answers late; one begun after it must get its own answer, and keep that one. */
async function late(t, change, after = {}) {
  const before = t.api(READ, {});
  const [first] = t.sent;
  await change();
  const count = t.sent.length;
  const asked = t.api(READ, {});
  assert.equal(t.sent.length, count + 1, 'it asks for itself');
  t.sent.at(-1).answer({ from: 'after' });
  assert.deepEqual(await asked, { from: 'after' });
  first.answer({ from: 'before' });
  assert.deepEqual(await before, { from: 'before' }, 'who asked then still gets what was asked');
  assert.deepEqual(t.peek(READ, {}), { from: 'after' }, 'the late answer is not kept');
  assert.deepEqual(await t.api(READ, {}), { from: 'after' });
  Object.assign(after, { count: t.sent.length });
}

test('a read begun before a save never answers one begun after it', () =>
  page(t => late(t, () => t.post('goals/save'))));
test('nor one begun before everything was forgotten', () => page(t => late(t, async () => t.invalidateReads())));
test('nor one begun in the other household view', () => page(t => late(t, async () => t.setHouseholdView('me'))));
test('nor one begun by the person who signed out, for the next who signs in on the same page', () =>
  page(t =>
    late(t, async () => {
      await t.post('auth/logout');
      await t.post('auth/login', { step: null });
    }),
  ));
test('nor one begun on the server the phone app was connected to before', () =>
  page(t => late(t, async () => t.go('https://other.example')), { app: true }));

test('a read asked for past the cache is not answered by one from before a save either', () =>
  page(async t => {
    void t.api(READ, {});
    await t.post('goals/save');
    void t.readFresh(READ, {});
    assert.equal(t.sent.length, 3);
  }));

test('reads asked for together still share one request', () =>
  page(async t => {
    const both = Promise.all([t.api(READ, {}), t.api(READ, {})]);
    assert.equal(t.sent.length, 1);
    t.sent[0].answer({ n: 1 });
    assert.deepEqual(await both, [{ n: 1 }, { n: 1 }]);
    assert.deepEqual(await t.api(READ, {}), { n: 1 });
    assert.equal(t.sent.length, 1, 'and it is kept');
    const preparing = t.api(READ, { other: true });
    assert.equal(t.sent.length, 2);
    t.sent[1].answer({ status: 'loading' });
    await preparing;
    void t.api(READ, { other: true });
    assert.equal(t.sent.length, 3, 'one not ready yet is asked for again');
  }));

test('a kept answer is another server’s, view’s or moment’s no more', () =>
  page(async t => {
    const keep = async () => {
      const asked = t.api(READ, {});
      t.sent.at(-1).answer({ kept: true });
      await asked;
      assert.deepEqual(t.peek(READ, {}), { kept: true });
    };
    for (const change of [
      async () => t.go('https://other.example'),
      async () => t.setHouseholdView('me'),
      async () => t.invalidateReads(),
      () => t.post('auth/logout'),
      () => t.post('goals/save'),
    ]) {
      await keep();
      await change();
      assert.equal(t.peek(READ, {}), undefined);
    }
  }));

test('every request says who it is meant for, and a page finds out when that is someone else', () =>
  page(async t => {
    void t.api(READ, {});
    assert.equal(t.sent[0].headers['X-Olvos-Person'], undefined, 'nobody known yet');
    assert.equal(t.signedInAs('admin'), false);
    assert.equal(t.signedInAs('admin'), false);
    void t.api('goals/save', {}).catch(() => {});
    assert.equal(t.sent[1].headers['X-Olvos-Person'], 'admin');
    t.sendOnLeave('preferences', {});
    assert.equal(t.sent[2].headers['X-Olvos-Person'], 'admin');
    const refused = t.api(READ, { x: 1 });
    t.sent.at(-1).answer({ error: 'no', data: { reason: 'person' } }, 409);
    await assert.rejects(refused);
    assert.ok(t.events.includes('olvos:person-changed'));
    assert.equal(t.signedInAs('sam'), true, 'the page is the admin’s: it can’t become someone else’s');
    assert.equal(t.signedInAs('admin'), false);
  }));

test('a look at who is signed in is never answered by one begun before', () =>
  page(async t => {
    void t.api('auth/status');
    void t.readNow('auth/status');
    void t.readNow('auth/status');
    assert.equal(t.sent.length, 3);
  }));

test('in the phone app the same person on another server is someone else, and no header is sent', () =>
  page(
    async t => {
      assert.equal(t.signedInAs('admin'), false);
      void t.api(READ, {});
      assert.equal(t.sent[0].headers['X-Olvos-Person'], undefined);
      t.go('https://other.example');
      assert.equal(t.signedInAs('admin'), true);
    },
    { app: true },
  ));

test('answers that can no longer be shown leave the memory, and there are never more than a hundred', t =>
  page(async client => {
    const read = async n => {
      const answer = client.api(READ, { n });
      client.sent.at(-1).answer({ n });
      await answer;
    };
    for (let n = 0; n < 130; n++) await read(n);
    assert.equal(client.keptReads(), 100);
    assert.equal(client.peek(READ, { n: 29 }), undefined, 'the oldest go first');
    assert.deepEqual(client.peek(READ, { n: 129 }), { n: 129 });
    client.invalidateReads();
    await read(1);
    assert.equal(client.keptReads(), 1, 'those from before a change');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 });
    await read(2);
    assert.equal(client.keptReads(), 1, 'those too old to show');
  }));
