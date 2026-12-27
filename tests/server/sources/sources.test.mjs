// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Connecting a source: encrypted keys, a preview before saving, repeatable syncs and safe failures.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import etoro from '../../../server/connectors/etoro/index.mjs';
import { moneyDecimal, normalizeEtoro } from '../../../server/connectors/etoro/snapshot.mjs';
import { defineConnector } from '../../../server/connectors/sdk.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createChanges } from '../../../server/storage/changes.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { createVault } from '../../../server/storage/vault.mjs';
import { emptyWorkspace, etoroFixture, syntheticFetch } from '../../fixtures/providers.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';
const credentials = { apiKey: 'synthetic-public-secret-123', userKey: 'synthetic-user-secret-456' };
const anchor = '2026-10-28T12:00:01Z';
const input = { providerId: 'etoro', label: 'Personal investments', credentials };
const applyInput = (c, p, accountId = 'new') => ({
  connectionId: c.id,
  previewId: p.id,
  accountId,
  fx: '0.92',
  fxDate: '2026-10-28',
});
async function setup(fn) {
  await withStore(async (store, dir) => {
    await fn(store, dir);
  });
}

test('eToro uses reported total without double-counting cash, copy totals or component holdings', () => {
  const { accounts, warnings } = normalizeEtoro(etoroFixture(), anchor);
  const value = accounts[0];
  assert.ok(!warnings.some(w => /transaction history|returns/.test(w)), 'what the details do read is not denied');
  assert.equal(value.amount, '1540.35');
  assert.equal(value.cash, '120.15');
  assert.equal(value.holdings.length, 2);
  assert.equal(value.copies.length, 1);
  assert.equal(value.externalId, '123456:USD');
  assert.equal(moneyDecimal('12.345'), '12.35');
  assert.equal(moneyDecimal('-0.005'), '-0.01');
  assert.equal(moneyDecimal('99.999'), '100.00');
  assert.equal(moneyDecimal('10.5', 0), '11');
  assert.equal(moneyDecimal(1e-7), '0.00');
  assert.equal(moneyDecimal('1.2345e3'), '1234.50');
  assert.equal(moneyDecimal(5e-3), '0.01');
  for (const invalid of [
    { accountCurrency: 'XXX' },
    { accountTotals: {} },
    { timestamp: 'invalid' },
    { instrumentAggregates: null },
    { accountTotals: { accountTotalValue: -1, accountAvailableCash: 0 } },
  ]) {
    assert.throws(() => normalizeEtoro(etoroFixture(invalid), anchor));
  }
  assert.equal(
    normalizeEtoro(
      etoroFixture({
        accountTotals: { accountTotalValue: 0, accountAvailableCash: 0 },
        instrumentAggregates: [],
        mirrors: [],
      }),
      anchor,
    ).accounts[0].amount,
    '0.00',
  );
});
test('adapter restricts upstream reads to one fixed HTTPS GET, sanitizes errors and rejects redirects', async () => {
  let call;
  const result = await etoro.read({
    credentials,
    now: () => new Date(anchor),
    fetchImpl: async (url, options) => {
      call = { url, options };
      return new Response(JSON.stringify(etoroFixture()));
    },
  });
  assert.equal(result.accounts.length, 1);
  assert.equal(
    call.url,
    'https://public-api.etoro.com/api/v1/trading/info/aggregate-portfolio?conversionMode=eToroApp',
  );
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.redirect, 'error');
  assert.equal(call.options.headers['x-user-key'], credentials.userKey);
  assert.match(call.options.headers['x-request-id'], /^[0-9a-f-]{36}$/);
  for (const [status, code] of [
    [401, 'authentication'],
    [403, 'permission'],
    [429, 'rate_limit'],
    [500, 'provider'],
  ]) {
    await assert.rejects(
      etoro.read({ credentials, fetchImpl: async () => new Response(credentials.userKey, { status }) }),
      error => error.code === code && !error.message.includes(credentials.userKey),
    );
  }
  await assert.rejects(etoro.read({ credentials, fetchImpl: async () => new Response('{}') }), /unsupported portfolio/);
  await assert.rejects(
    etoro.read({
      credentials,
      fetchImpl: async () => {
        throw Error(credentials.userKey);
      },
    }),
    error => error.code === 'network' && !error.message.includes(credentials.userKey),
  );
  assert.throws(() => etoro.validate({ apiKey: 'a\nb', userKey: 'test' }));
});
test('source credentials are encrypted, bound to the connection and absent from public exports', async () =>
  setup(async (store, dir) => {
    const sources = createSources(store);
    const c = sources.connect(input);
    assert.deepEqual(store.sources.credentials(c.id), credentials);
    assert.ok(!JSON.stringify(sources.list()).includes(credentials.userKey));
    assert.ok(!JSON.stringify(store.get()).includes(credentials.apiKey));
    assert.equal((await stat(join(dir, 'source-key'))).mode & 0o777, 0o600);
    const vault = createVault(dir),
      sealed = vault.seal(credentials, 'one');
    assert.throws(() => vault.open(sealed, 'two'));
    for (const file of ['olvos.sqlite', 'olvos.sqlite-wal']) {
      const contents = await readFile(join(dir, file));
      assert.ok(!contents.includes(Buffer.from(credentials.userKey)));
    }
    const reopened = createStore(dir);
    try {
      assert.deepEqual(reopened.sources.credentials(c.id), credentials);
    } finally {
      reopened.close();
    }
    await sources.disconnect({ connectionId: c.id });
    assert.throws(() => store.sources.credentials(c.id));
    assert.equal(sources.list().connections[0].status, 'disconnected');
  }));
test('preview is non-mutating; apply is atomic, repeat-safe and updates existing mapped accounts', async () =>
  setup(async store => {
    let clock = new Date(anchor),
      data = etoroFixture();
    const sources = createSources(store, {
      now: () => clock,
      fetchImpl: async () => new Response(JSON.stringify(data)),
    });
    const c = sources.connect(input),
      demo = store.get(),
      p = await sources.preview({ connectionId: c.id });
    assert.deepEqual(store.get(), demo);
    await assert.rejects(sources.apply(applyInput(c, p)), /empty workspace/);
    store.save(emptyWorkspace());
    await assert.rejects(sources.apply({ ...applyInput(c, p), fx: '0' }), /exchange rate/);
    assert.equal(store.get().accounts.length, 0);
    const first = await sources.apply(applyInput(c, p));
    assert.equal(first.workspace.accounts.length, 1);
    assert.equal(first.workspace.accounts[0].amount, '1540.35');
    assert.equal(first.workspace.transactionCount, 0);
    assert.equal((await sources.apply(applyInput(c, p))).alreadyApplied, true);
    assert.equal(store.sources.valuations(c.id).length, 1);
    const account = first.workspace.accounts[0];
    clock = new Date('2026-10-28T12:02:00Z');
    data = etoroFixture({
      timestamp: '2026-10-28T12:01:00Z',
      accountTotals: { accountAvailableCash: 100, accountTotalValue: 1600 },
    });
    const next = await sources.preview({ connectionId: c.id });
    await assert.rejects(sources.apply(applyInput(c, next)), /already linked/);
    await sources.apply(applyInput(c, next, account.id));
    assert.equal(store.get().accounts.length, 1);
    assert.equal(store.get().accounts[0].amount, '1600.00');
    assert.equal(store.sources.valuations(c.id).length, 2);
    // A storage failure during apply must roll back the account update and import marker.
    clock = new Date('2026-10-28T12:03:00Z');
    data = etoroFixture({
      timestamp: '2026-10-28T12:02:00Z',
      accountTotals: { accountAvailableCash: 100, accountTotalValue: 1700 },
    });
    const third = await sources.preview({ connectionId: c.id }),
      put = store.sources.putValuation;
    store.sources.putValuation = () => {
      throw Error('disk fault');
    };
    await assert.rejects(sources.apply(applyInput(c, third, account.id)), /disk fault/);
    store.sources.putValuation = put;
    assert.equal(store.get().accounts[0].amount, '1600.00');
    assert.equal(store.sources.preview(third.id).appliedAt, null);
    // Each save that changed something is in the change log; the repeat and the failure are not.
    const log = createChanges(store).list().changes;
    assert.deepEqual(
      log.map(change => [change.cause.kind, change.cause.source, change.accounts[0].kind]),
      [
        ['sync', c.id, 'updated'],
        ['sync', c.id, 'added'],
      ],
    );
  }));
test('duplicate accounts, stale previews, replacement keys and failed refreshes preserve saved values', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    let clock = new Date(anchor),
      fail = false;
    const sources = createSources(store, {
      now: () => clock,
      fetchImpl: async () =>
        fail ? new Response(credentials.userKey, { status: 401 }) : new Response(JSON.stringify(etoroFixture())),
    });
    const c = sources.connect(input),
      p = await sources.preview({ connectionId: c.id });
    const saved = await sources.apply(applyInput(c, p));
    const other = sources.connect({ ...input, label: 'Duplicate' });
    await assert.rejects(sources.preview({ connectionId: other.id }), /already connected/);
    assert.equal(store.get().accounts.length, 1);
    clock = new Date('2026-10-28T12:02:00Z');
    const next = await sources.preview({ connectionId: c.id });
    clock = new Date('2026-10-28T12:20:00Z');
    await assert.rejects(sources.apply(applyInput(c, next, saved.workspace.accounts[0].id)), /expired/);
    sources.connect({ ...input, connectionId: c.id });
    assert.equal(store.sources.preview(next.id), null);
    fail = true;
    await assert.rejects(sources.preview({ connectionId: c.id }), /rejected the keys/);
    assert.deepEqual(store.get().accounts, saved.workspace.accounts);
    assert.ok(!JSON.stringify(sources.list()).includes(credentials.userKey));
    await sources.disconnect({ connectionId: c.id });
    await assert.rejects(sources.preview({ connectionId: c.id }), /Reconnect/);
  }));
test('source operations serialize per connection and retain workspace edits made during network reads', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    let finish;
    const sources = createSources(store, {
      now: () => new Date(anchor),
      fetchImpl: () =>
        new Promise(resolve => {
          finish = () => resolve(new Response(JSON.stringify(etoroFixture())));
        }),
    });
    const c = sources.connect(input),
      pending = sources.preview({ connectionId: c.id });
    await assert.rejects(sources.preview({ connectionId: c.id }), /already running/);
    await assert.rejects(sources.disconnect({ connectionId: c.id }), /already running/);
    const manual = {
      id: 'cash',
      name: 'Cash',
      institution: 'Manual',
      kind: 'Cash',
      currency: 'EUR',
      amount: '42.00',
      asOf: '2026-10-28',
      fx: '1',
      fxDate: '2026-10-28',
    };
    store.save({ ...emptyWorkspace(), accounts: [manual] });
    finish();
    const p = await pending;
    await sources.apply(applyInput(c, p));
    assert.equal(store.get().accounts.length, 2);
    assert.equal(store.get().accounts[0].id, 'cash');
  }));
test('source API enforces local origin, JSON and secret-free responses', async () =>
  setup(async store => {
    const sources = createSources(store, {
      now: () => new Date(anchor),
      fetchImpl: async () => new Response(JSON.stringify(etoroFixture())),
    });
    const handler = createHandler(store, null, sources);
    const call = (path, body, headers) => localClient(handler)(`sources${path}`, body, headers);
    assert.equal((await call('/connect', input, { origin: 'https://untrusted.test' })).status, 403);
    assert.equal((await call('/connect', input, { 'content-type': 'text/plain' })).status, 400);
    const created = await call('/connect', input);
    assert.equal(created.status, 200);
    assert.ok(!created.text.includes(credentials.userKey));
    assert.equal((await call('/preview', { connectionId: created.json.id })).status, 200);
    assert.ok(!(await call('')).text.includes(credentials.apiKey));
  }));
test('a new adapter can return multiple cash accounts and import each without changing core logic', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const account = id => ({
      externalId: id,
      name: id,
      institution: 'Synthetic bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '10.00',
      asOf: anchor,
      cash: '10.00',
      holdings: [],
      copies: [],
    });
    const bank = defineConnector({
      id: 'test-bank',
      version: 1,
      name: 'Test bank',
      category: 'bank',
      description: 'Synthetic',
      provides: ['balances'],
      auth: {
        type: 'api-keys',
        fields: [
          { name: 'apiKey', label: 'Key' },
          { name: 'userKey', label: 'User' },
        ],
      },
      read: async () => ({
        version: 1,
        fetchedAt: anchor,
        warnings: [],
        accounts: [account('checking'), account('saving')],
      }),
    });
    const sources = createSources(store, { connectors: new Map([['test-bank', bank]]), now: () => new Date(anchor) }),
      c = sources.connect({ ...input, providerId: 'test-bank' }),
      preview = await sources.preview({ connectionId: c.id });
    await assert.rejects(sources.apply({ ...applyInput(c, preview), fx: '1' }), /Choose the source account/);
    for (const externalAccountId of ['checking', 'saving']) {
      await sources.apply({ ...applyInput(c, preview), externalAccountId, fx: '1' });
    }
    assert.equal(store.get().accounts.length, 2);
    assert.equal(store.sources.preview(preview.id).appliedAccountIds.length, 2);
    await sources.apply({ ...applyInput(c, preview), externalAccountId: 'checking', fx: '1' });
    assert.equal(store.get().accounts.length, 2);
  }));
test('manual mapping preserves transactions and older provider timestamps cannot overwrite a saved snapshot', async () =>
  setup(async store => {
    const manual = {
      id: 'manual',
      name: 'Already tracked portfolio',
      institution: 'eToro',
      kind: 'Investments',
      currency: 'USD',
      amount: '1000.00',
      asOf: '2026-10-28',
      fx: '0.92',
      fxDate: '2026-10-28',
    };
    const transaction = {
      id: 't',
      accountId: 'manual',
      date: '2026-10-01',
      description: 'Contribution',
      amount: '10.00',
      kind: 'Contribution',
      category: 'Investing',
    };
    store.save({ ...emptyWorkspace(), accounts: [manual], transactions: [transaction] });
    let clock = new Date(anchor),
      data = etoroFixture();
    const sources = createSources(store, {
      now: () => clock,
      fetchImpl: async () => new Response(JSON.stringify(data)),
    });
    const c = sources.connect(input),
      p = await sources.preview({ connectionId: c.id });
    await sources.apply(applyInput(c, p, 'manual'));
    assert.equal(store.get().accounts.length, 1);
    assert.equal(store.get().accounts[0].name, manual.name);
    assert.deepEqual(store.get().transactions, [transaction]);
    clock = new Date('2026-10-28T12:02:00Z');
    data = etoroFixture({ timestamp: '2026-10-28T11:59:00Z' });
    const old = await sources.preview({ connectionId: c.id });
    await assert.rejects(sources.apply(applyInput(c, old, 'manual')), /older/);
    assert.equal(store.get().accounts[0].source.asOf, '2026-10-28T12:00:00.000Z');
  }));
test('copy portfolios may omit instrument details without losing reported account or copy totals', async () => {
  for (const omitted of [undefined, null]) {
    const fixture = etoroFixture({
      instrumentAggregates: [],
      mirrors: [
        {
          mirrorId: 27,
          mirrorAvailableCash: 20.1,
          mirrorTotals: { mirrorLiquidationValue: 420.1 },
          ...(omitted === null ? { instrumentAggregates: null } : {}),
        },
      ],
    });
    const snapshot = normalizeEtoro(fixture, anchor),
      account = snapshot.accounts[0];
    assert.equal(account.amount, '1540.35');
    assert.equal(account.cash, '120.15');
    assert.equal(account.copies[0].value, '420.10');
    assert.deepEqual(account.holdings, []);
    assert.ok(snapshot.warnings.some(w => w.includes('instrument breakdown is incomplete')));
    const liveRead = await etoro.read({
      credentials,
      now: () => new Date(anchor),
      fetchImpl: async () => new Response(JSON.stringify(fixture)),
    });
    assert.equal(liveRead.accounts[0].amount, account.amount);
  }
  const wrongType = etoroFixture();
  wrongType.mirrors[0].instrumentAggregates = {};
  assert.throws(() => normalizeEtoro(wrongType, anchor));
  const missingTotal = etoroFixture();
  delete missingTotal.mirrors[0].mirrorTotals;
  assert.throws(() => normalizeEtoro(missingTotal, anchor));
});
test('source removal deletes credentials and connection cache, keeping accounts and archives unless deletion is explicit', async () => {
  for (const deleteAccounts of [false, true]) {
    await setup(async store => {
      store.save(emptyWorkspace());
      const sources = createSources(store, {
        now: () => new Date(anchor),
        fetchImpl: async () => new Response(JSON.stringify(etoroFixture())),
      });
      const c = sources.connect(input),
        p = await sources.preview({ connectionId: c.id });
      await sources.apply(applyInput(c, p));
      const account = store.get().accounts[0];
      store.save({
        ...store.get(),
        transactions: [
          {
            id: 'imported',
            accountId: account.id,
            date: '2026-10-01',
            description: 'Saved transaction',
            amount: '10.00',
            kind: 'Contribution',
            category: 'Investing',
          },
        ],
      });
      store.sources.putDetails(c.id, { cached: true });
      const accounts = store
        .accounts()
        .accounts.filter(a => a.source?.connectionId === c.id)
        .map(a => a.id);
      await sources.remove({ connectionId: c.id, deleteAccounts, accounts });
      assert.equal(store.sources.get(c.id), null);
      assert.equal(store.sources.details(c.id), null);
      assert.equal(store.sources.runs(c.id).length, 0);
      assert.equal(store.sources.valuations(c.id).length, 0);
      assert.throws(() => store.sources.credentials(c.id));
      assert.equal(store.get().accounts.length, deleteAccounts ? 0 : 1);
      assert.equal(store.get().transactions.length, deleteAccounts ? 0 : 1);
      if (!deleteAccounts) assert.equal(store.get().accounts[0].source, undefined);
    });
  }
});
test('automatic FX apply fetches a dated reference rate and keeps original native values', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const fx = createFX(store, { fetchImpl: syntheticFetch });
    const sources = createSources(store, { fetchImpl: syntheticFetch, fx });
    const c = sources.connect(input),
      p = await sources.preview({ connectionId: c.id });
    await sources.apply({ ...applyInput(c, p), fxMode: 'auto', fx: undefined, fxDate: undefined });
    const account = store.get().accounts[0];
    assert.equal(account.amount, '1540.35');
    assert.equal(account.currency, 'USD');
    assert.equal(account.fx, '0.8333333333');
    assert.equal(account.fxProvider, 'ECB reference rates via Frankfurter');
    assert.equal(account.fxDate, new Date().toISOString().slice(0, 10));
    fx.toEUR = async () => {
      throw Error('Offline');
    };
    assert.equal((await sources.apply({ ...applyInput(c, p), fxMode: 'auto' })).alreadyApplied, true);
  }));

test('source edits update one linked account and saved history atomically, preserving money and multi-account names', () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const sources = createSources(store);
    const connection = sources.connect(input);
    const archiveId = store.history.ensure('etoro', 'synthetic-account:USD', input.label);
    store.sources.put({ ...store.sources.get(connection.id), archiveId });
    const account = {
      id: 'linked',
      name: 'Old account name',
      institution: 'Sample broker',
      kind: 'Investments',
      currency: 'USD',
      amount: '500.00',
      fx: '0.9',
      fxDate: '2026-10-28',
      asOf: '2026-10-28',
      source: {
        providerId: 'etoro',
        connectionId: connection.id,
        externalAccountId: 'synthetic-account:USD',
        asOf: anchor,
      },
    };
    store.save({ ...emptyWorkspace(), accounts: [account] });
    const keys = store.sources.credentials(connection.id);
    sources.configure({ connectionId: connection.id, label: 'Core portfolio', syncEvery: 'weekly' });
    assert.equal(store.accounts().accounts[0].name, 'Core portfolio');
    assert.equal(store.history.get(archiveId).label, 'Core portfolio');
    assert.deepEqual(store.accounts().accounts[0], { ...account, name: 'Core portfolio' });
    assert.deepEqual(store.sources.credentials(connection.id), keys);
    const snapshot = store.get();
    const rename = store.history.rename;
    store.history.rename = () => {
      throw Error('Synthetic write failure');
    };
    assert.throws(() => sources.configure({ connectionId: connection.id, label: 'Not saved' }), /Synthetic write/);
    store.history.rename = rename;
    assert.deepEqual(store.get(), snapshot);
    assert.equal(store.sources.get(connection.id).label, 'Core portfolio');
    store.save({
      ...snapshot,
      accounts: [
        snapshot.accounts[0],
        { ...account, id: 'second', name: 'Savings', source: { ...account.source, externalAccountId: 'second' } },
      ],
    });
    sources.configure({ connectionId: connection.id, label: 'Household accounts' });
    assert.deepEqual(
      store.accounts().accounts.map(a => a.name),
      ['Household accounts', 'Savings'],
      'accounts named after the source follow it; names chosen by the user stay',
    );
    store.save({
      ...store.backup.snapshot().workspace,
      accounts: store.accounts().accounts.map(a => (a.id === 'second' ? { ...a, name: 'Household accounts Card' } : a)),
    });
    sources.configure({ connectionId: connection.id, label: 'Family' });
    assert.deepEqual(
      store.accounts().accounts.map(a => a.name),
      ['Family', 'Family Card'],
    );
    assert.equal(store.sources.get(connection.id).label, 'Family');
  }));
