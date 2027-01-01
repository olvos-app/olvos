// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Erase, restore or remove while something waits for an outside answer: when it comes, what was deleted stays deleted.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAssistant } from '../../../server/assistant/assistant.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { defineConnector } from '../../../server/connectors/sdk.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const RATE = { fx: '0.90', fxDate: '2026-10-15' };
/** An outside answer that comes when the test says so; `asked` resolves once it is waited for. */
function held() {
  const asked = Promise.withResolvers();
  const answer = Promise.withResolvers();
  return {
    asked: asked.promise,
    answer: answer.resolve,
    fail: answer.reject,
    ask: () => {
      asked.resolve();
      return answer.promise;
    },
  };
}
const emptied = run =>
  withStore(async store => {
    store.save(emptyWorkspace());
    await run(store);
  });

test('a file import waiting for a rate saves nothing once everything is erased', () =>
  emptied(async store => {
    const rate = held();
    const importer = createImporter(store, createCategorization(store), { toEUR: rate.ask });
    const work = importer.create({
      name: 'synthetic.csv',
      text: 'Date,Description,Amount\n2026-10-02,SYNTHETIC SHOP,-12.50\n',
      currency: 'USD',
      accountName: 'Synthetic card',
    });
    await rate.asked;
    store.erase();
    rate.answer(RATE);
    await assert.rejects(work, { status: 409, message: /The workspace changed/ });
    assert.equal(store.accounts().accounts.length, 0);
    assert.equal(store.transactions.count(), 0);
  }));

test('a source’s accounts waiting for a rate are not saved into a restored workspace', () =>
  emptied(async store => {
    const rate = held();
    const sources = createSources(store, { fetchImpl: syntheticFetch, fx: { toEUR: rate.ask } });
    const { id: connectionId } = sources.connect({
      providerId: 'etoro',
      label: 'Synthetic brokerage',
      credentials: { apiKey: 'synthetic-public-secret-123', userKey: 'synthetic-user-secret-456' },
    });
    const preview = await sources.preview({ connectionId });
    const backups = createBackups(store);
    const password = 'synthetic backup phrase';
    const backup = await backups.export({ password });
    const review = await backups.inspect({ backup, password });
    const work = sources.apply({ connectionId, previewId: preview.id, accountId: 'new', fxMode: 'auto' });
    await rate.asked;
    await backups.restore({ backup, password, ...review });
    rate.answer(RATE);
    await assert.rejects(work, { status: 409 });
    assert.equal(store.accounts().accounts.length, 0);
  }));

test('a question being answered leaves no conversation behind once everything is erased', () =>
  emptied(async store => {
    const reply = held();
    const assistant = createAssistant(store, { fetchImpl: reply.ask });
    assistant.configure({ id: 'ollama', model: 'synthetic', active: true });
    const work = assistant.ask({ question: 'Synthetic question' });
    await reply.asked;
    store.erase();
    reply.answer(Response.json({ choices: [{ message: { content: 'Synthetic answer' } }] }));
    await assert.rejects(work, { status: 404 });
    assert.deepEqual(assistant.threads(), []);
  }));

const redirectUrl = 'https://olvos.example.com/api/sources/callback';
/** A synthetic bank whose sign-in is under way: the person is back, and the bank's answer is waited for. */
async function signingIn(store, { approve = async () => ({ url: 'https://synthetic.invalid', pending: {} }) } = {}) {
  const bank = held();
  const connector = defineConnector({
    id: 'synthetic-bank',
    version: 1,
    name: 'Synthetic Bank',
    category: 'bank',
    description: 'A synthetic bank sign-in',
    provides: ['balances'],
    auth: { type: 'redirect', fields: [{ name: 'token', label: 'Token', type: 'secret' }] },
    authorize: approve,
    complete: bank.ask,
    read: async () => assert.fail('nothing is read'),
  });
  const sources = createSources(store, { connectors: new Map([['synthetic-bank', connector]]) });
  const { id: connectionId } = sources.connect({
    providerId: 'synthetic-bank',
    label: 'Synthetic bank',
    credentials: { token: 'synthetic-first' },
  });
  return { bank, sources, connectionId };
}
const stateOf = (store, id) => store.sources.get(id).pendingAuth.state;

for (const [how, settle] of [
  ['approves', bank => bank.answer({ credentials: { token: 'synthetic-second' } })],
  ['refuses', bank => bank.fail(Error('synthetic'))],
]) {
  test(`a source removed during its bank sign-in stays removed when the bank ${how}`, () =>
    emptied(async store => {
      const { bank, sources, connectionId } = await signingIn(store);
      await sources.authorize({ connectionId, redirectUrl });
      const work = sources.callback({ state: stateOf(store, connectionId), code: 'synthetic' });
      await bank.asked;
      await sources.remove({ connectionId, deleteAccounts: false });
      settle(bank);
      await assert.rejects(work, { status: 409 });
      assert.equal(store.sources.get(connectionId), null);
    }));
}

test('a bank sign-in started again is not ended by the answer to the first one', () =>
  emptied(async store => {
    const { bank, sources, connectionId } = await signingIn(store);
    await sources.authorize({ connectionId, redirectUrl });
    const work = sources.callback({ state: stateOf(store, connectionId), code: 'synthetic' });
    await bank.asked;
    await sources.authorize({ connectionId, redirectUrl });
    const second = stateOf(store, connectionId);
    bank.answer({ credentials: { token: 'synthetic-second' } });
    await assert.rejects(work, { status: 409 });
    assert.equal(stateOf(store, connectionId), second);
    assert.deepEqual(store.sources.credentials(connectionId), { token: 'synthetic-first' });
  }));

test('a source removed while the bank’s address is asked for stays removed', () =>
  emptied(async store => {
    const address = held();
    const { sources, connectionId } = await signingIn(store, { approve: address.ask });
    const work = sources.authorize({ connectionId, redirectUrl });
    await address.asked;
    await sources.remove({ connectionId, deleteAccounts: false });
    address.answer({ url: 'https://synthetic.invalid', pending: {} });
    await assert.rejects(work);
    assert.equal(store.sources.get(connectionId), null);
  }));
