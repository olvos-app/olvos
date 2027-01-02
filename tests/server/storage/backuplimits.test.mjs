// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What people can save stays within what a backup takes: nothing one of them does leaves the household without one.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStatements } from '../../../server/sources/statements.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = 'synthetic horse battery';
const account = {
  id: 'everyday',
  name: 'Everyday',
  institution: 'Synthetic bank',
  kind: 'Cash',
  amount: '10.00',
  currency: 'EUR',
  fx: '1',
  fxDate: '2026-10-28',
  asOf: '2026-10-28',
};

const workspace = fn =>
  withStore(async store => {
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: ADMIN });
    const fx = createFX(store, { fetchImpl: syntheticFetch });
    const sources = createSources(store, { fx, fetchImpl: syntheticFetch });
    const ask = client(createHandler(store, null, sources, fx, config));
    store.save({ ...emptyWorkspace(), accounts: [account] });
    const [cookie] = (await ask('/api/auth/login', { body: { password: ADMIN } })).cookie.split(';');
    const post = (path, body) => ask(path, { cookie, body });
    const backsUp = () => createBackups(store).export({ password: 'synthetic backup phrase' });
    await fn({ store, post, get: path => ask(path, { cookie }), backsUp });
  });
const csv = rows => ({
  name: 'bank.csv',
  text: ['date,description,amount,id', ...rows].join('\n'),
  accountId: 'everyday',
});

test('a bank reference longer than a row keeps is still one payment, and is backed up', () =>
  workspace(async ({ store, post, backsUp }) => {
    const file = {
      name: 'bank.ofx',
      accountId: 'everyday',
      text: `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261001<TRNAMT>-3.00<FITID>${'R'.repeat(5000)}<NAME>Coffee</STMTTRN></BANKTRANLIST></STMTRS></OFX>`,
    };
    assert.equal((await post('/api/import/commit', file)).json.added, 1);
    assert.equal((await post('/api/import/commit', file)).json.added, 0, 'the same file again adds nothing');
    assert.ok(store.transactions.all()[0].externalId.length <= 160);
    await backsUp();
  }));

test('a file with more rows than any account has is refused whole', () =>
  workspace(async ({ store, post }) => {
    const rows = Array.from({ length: 50_001 }, () => '2026-10-01,A,-1.00,');
    const answer = await post('/api/import/commit', csv(rows));
    assert.match(answer.json.error, /more than 50,000 rows/);
    assert.equal(store.transactions.count(), 0);
  }));

test('only a file’s own columns are remembered, for so many kinds of file', () =>
  workspace(async ({ store, post }) => {
    const text = when => `When${when};What;How much\n2026-10-0${1 + (when % 9)};Coffee ${when};-3.00`;
    for (let i = 0; i < 205; i++) {
      const mapping = {
        date: `When${i}`,
        description: 'What',
        amount: 'How much',
        planted: 'x'.repeat(1000),
        dates: 'ymd',
      };
      const answer = await post('/api/import/commit', {
        name: 'odd.csv',
        text: text(i),
        accountId: 'everyday',
        mapping,
      });
      assert.equal(answer.status, 200, answer.text);
    }
    const kept = store.cache.get('importMappings');
    assert.equal(Object.keys(kept).length, 200);
    const last = kept['when204|what|how much'];
    assert.deepEqual([last.date, last.amount, last.dates, last.planted], ['When204', 'How much', 'ymd', undefined]);
  }));

test('an account with payments keeps its currency; an empty one can change', () =>
  workspace(async ({ store, post, get, backsUp }) => {
    const change = async currency => {
      const was = (await get('/api/workspace')).json.accounts[0];
      return post('/api/workspace/change', { demo: false, change: [{ was, now: { ...was, currency, amount: '10' } }] });
    };
    assert.equal((await change('JPY')).status, 200);
    assert.equal((await change('EUR')).status, 200);
    await post('/api/import/commit', csv(['2026-10-01,Coffee,-3.50,']));
    const refused = await change('JPY');
    assert.equal(refused.status, 400);
    assert.match(refused.json.error, /payments in EUR/);
    assert.equal(store.accounts().accounts[0].currency, 'EUR');
    await backsUp();
  }));

test('answers that can be asked for again stay out of a backup', () =>
  workspace(async ({ store, backsUp }) => {
    for (let i = 0; i < 20_001; i++) store.cache.put(`market-listing:v2:S${i}:X:EUR`, { symbol: null });
    await backsUp();
  }));

test('a record read from many statements keeps its first origin and the latest ones', () =>
  workspace(async ({ store, backsUp }) => {
    const archive = store.history.ensure('revolut', 'one', 'One');
    const record = {
      externalId: 'deposit',
      kind: 'Deposit',
      description: 'Deposit',
      amount: '5.00',
      currency: 'EUR',
      date: '2026-10-01',
    };
    for (let i = 0; i < 1100; i++) {
      store.history.put(archive, 'activity', record, { type: 'statement', batchId: `b${i}` });
    }
    const [{ origins }] = store.history.records(archive, 'activity');
    assert.deepEqual([origins.length, origins[0].batchId, origins.at(-1).batchId], [100, 'b0', 'b1099']);
    await backsUp();
  }));

test('a ticker longer than any is refused, and a real one read', () =>
  withStore(async store => {
    store.save(emptyWorkspace());
    const sources = createSources(store, {
      fx: createFX(store, { fetchImpl: syntheticFetch }),
      fetchImpl: syntheticFetch,
    });
    const statements = createStatements(store);
    const { archiveId } = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'USD' });
    const read = text =>
      statements.preview({ archiveId, fileName: 's.csv', content: Buffer.from(text).toString('base64') });
    const head = 'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate';
    const row = ticker => `${head}\n2026-10-01T10:00:00.000Z,${ticker},BUY - MARKET,2,USD 10,USD 20,USD,1.1`;
    statements.apply({ previewId: (await read(row('SYN'))).id });
    assert.equal(store.backup.snapshot().imports.length, 1);
    assert.match(JSON.stringify(await read(row('S'.repeat(300)))), /ticker is too long/);
  }));

test('text sent along with a past value is not kept', () =>
  workspace(async ({ store, post }) => {
    const [was] = store.accounts().accounts;
    const now = { ...was, valuations: [{ date: '2026-01-01', amount: '1.00', note: 'x'.repeat(100_000) }] };
    assert.equal((await post('/api/workspace/change', { demo: false, change: [{ was, now }] })).status, 200);
    assert.deepEqual(store.accounts().accounts[0].valuations, [{ date: '2026-01-01', amount: '1.00' }]);
  }));

test('symbols no price was found for stay out of a backup', () =>
  workspace(async ({ store, backsUp }) => {
    const fetchedAt = '2026-10-01T00:00:00.000Z';
    store.transaction(() => {
      for (let i = 0; i < 20_001; i++) store.cache.put(`price:v2:NONE${i}:USD`, { missing: true, fetchedAt });
    });
    store.cache.put('price:v2:KEPT:USD', { symbol: 'KEPT', price: 1, currency: 'USD', date: '2026-10-01', fetchedAt });
    const kept = store.backup.snapshot().cache.filter(row => row.id.startsWith('price:'));
    assert.deepEqual(
      kept.map(row => row.id),
      ['price:v2:KEPT:USD'],
    );
    await backsUp();
  }));

test('a source with more holdings than one file lists is backed up', () =>
  workspace(async ({ store, post, backsUp }) => {
    const source = { providerId: 'manual', label: 'By hand', currency: 'EUR' };
    const { connection, id } = (await post('/api/sources/connect', source)).json;
    const connectionId = connection?.id ?? id;
    const details = store.sources.details(connectionId) ?? {
      ...{ trades: [], balances: [], copies: [], warnings: [] },
      fetchedAt: '2026-10-28T09:00:00.000Z',
      coverage: { from: '2026-10-01', to: '2026-10-28' },
    };
    const position = i => ({ id: `p${i}`, symbol: `S${i}`, units: '1', value: '1.00', currency: 'EUR' });
    store.sources.putDetails(connectionId, {
      ...details,
      positions: Array.from({ length: 50_001 }, (_, i) => position(i)),
    });
    await backsUp();
  }));
