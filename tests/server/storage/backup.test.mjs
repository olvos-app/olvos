// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A complete backup brings everything back, and a wrong password, a changed file or a stale review writes nothing.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createAssistant } from '../../../server/assistant/assistant.mjs';
import { createPriceFeeds } from '../../../server/markets/pricefeeds.mjs';
import { createProviders } from '../../../server/markets/providers.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createBackups, validateBackup } from '../../../server/storage/backup.mjs';
import { ledgerDigest } from '../../../server/storage/evidence.mjs';
import { hash } from '../../../server/storage/history.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { createWorkspaceEdits } from '../../../server/storage/workspaceedits.mjs';
import { emptyWorkspace, syntheticFetch } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
const credentials = { apiKey: 'synthetic-private-public', userKey: 'synthetic-user-private' };
const password = 'synthetic-archive-backup-password';
async function setup(fn) {
  await withStore(async (store, dir) => {
    await fn(store, dir);
  });
}
async function populated(store) {
  store.save(emptyWorkspace());
  const sources = createSources(store, { fetchImpl: syntheticFetch });
  const connection = sources.connect({ providerId: 'etoro', label: 'Synthetic brokerage', credentials });
  const preview = await sources.preview({ connectionId: connection.id });
  await sources.apply({
    connectionId: connection.id,
    previewId: preview.id,
    accountId: 'new',
    fx: '0.9',
    fxDate: '2026-10-28',
  });
  await sources.details({ connectionId: connection.id });
  store.saveAccounts({
    ...store.accounts(),
    accounts: store.accounts().accounts.map(account => ({ ...account, costBasisMethod: 'hifo' })),
  });
  return { sources, connection: store.sources.get(connection.id) };
}
test('durable records survive key rotation, removal with retained accounts, and reopening the database', async () =>
  setup(async (store, dir) => {
    const { sources, connection: c } = await populated(store);
    const archive = c.archiveId;
    assert.ok(store.history.records(archive, 'trade').length);
    const before = store.get();
    sources.connect({
      connectionId: c.id,
      providerId: 'etoro',
      label: c.label,
      credentials: { ...credentials, userKey: 'synthetic-rotated' },
    });
    assert.equal(store.sources.details(c.id), null);
    assert.ok(store.history.records(archive, 'trade').length);
    assert.deepEqual(store.get(), before);
    await sources.remove({ connectionId: c.id });
    assert.equal(store.sources.get(c.id), null);
    assert.ok(store.history.get(archive));
    assert.ok(store.history.compose(archive).trades.length);
    assert.equal(store.get().accounts[0].source, undefined);
    const reopened = createStore(dir);
    try {
      assert.ok(reopened.history.compose(archive).trades.length);
    } finally {
      reopened.close();
    }
  }));
test('a bank’s keys, with the accounts its sign-in shared beside them, come back from a backup', async () =>
  setup(async store => {
    const { connection: c } = await populated(store);
    const kept = {
      privateKey: 'synthetic-key'.repeat(500),
      sessionId: 'synthetic-session',
      refreshToken: null,
      accounts: [{ uid: 'a1', name: 'Synthetic account', currency: 'EUR', kind: 'Cash' }],
      requiredPsuHeaders: [],
    };
    store.sources.put(store.sources.get(c.id), kept);
    const encrypted = await createBackups(store).export({ password });
    await withStore(async target => {
      const restore = createBackups(target);
      const review = await restore.inspect({ backup: encrypted, password });
      await restore.restore({ backup: encrypted, password, ...review });
      assert.deepEqual(target.sources.credentials(c.id), kept);
    });
  }));
test('the assistant’s, market data and price link keys work on the server a complete backup is restored to', async () =>
  setup(source =>
    setup(async target => {
      source.save(emptyWorkspace());
      target.save(emptyWorkspace());
      createAssistant(source).configure({ id: 'openai', key: 'synthetic-ai-key', model: 'synthetic', active: true });
      createProviders(source).setKey({ id: 'finnhub', key: 'synthetic-market-key' });
      const link = { symbol: 'SYNFUND', currency: 'EUR' };
      const sent = [];
      const feedsOf = store =>
        createPriceFeeds(store, {
          enabled: () => true,
          held: () => true,
          applyPrice: async () => {},
          readText: async (_url, { headers }) => {
            sent.push(headers[0].value);
            return '{"nav":"12.34"}';
          },
        });
      feedsOf(source).save({
        ...link,
        feed: {
          url: 'https://fund.example.com/nav.json',
          format: 'json',
          pricePath: 'nav',
          currency: 'EUR',
          multiplier: '1',
          headers: [{ name: 'X-Api-Key', value: 'synthetic-link-key' }],
        },
      });
      const moved = async includeCredentials => {
        const backup = await createBackups(source).export({ password, includeCredentials });
        const backups = createBackups(target);
        await backups.restore({ backup, password, ...(await backups.inspect({ backup, password })) });
        return {
          assistant: createAssistant(target).providers().active,
          market: createProviders(target)
            .list()
            .find(p => p.id === 'finnhub').hasKey,
        };
      };
      assert.deepEqual(await moved(false), { assistant: null, market: false }, 'left out when keys are');
      assert.deepEqual(await moved(true), { assistant: 'openai', market: true });
      assert.equal((await feedsOf(target).check(link)).price, '12.34');
      assert.deepEqual(sent, ['synthetic-link-key'], 'a price link keeps its header');
      const kept = JSON.stringify(target.backup.snapshot());
      assert.ok(!/synthetic-(ai|market|link)-key/.test(kept), 'sealed again');
    }),
  ));

test('a backup that would be refused names the part, in the message and the log', async () =>
  setup(async store => {
    const { connection: c } = await populated(store);
    store.sources.put(store.sources.get(c.id), { userKey: 'x'.repeat(1_000_001) });
    const told = [];
    const backups = createBackups(store, { log: (event, fields) => told.push([event, fields]) });
    await assert.rejects(backups.export({ password }), /accept again \(keys\), so none was saved/);
    assert.deepEqual(told, [['backup_refused', { part: 'keys' }]]);
  }));
test('complete encrypted backup restores histories and portable credentials into a new installation', async () =>
  setup(async (store, dir) => {
    const { connection: c } = await populated(store);
    const movement = {
      externalId: 'signed-proof',
      date: '2026-10-01',
      dateBasis: 'booking',
      currency: 'USD',
      amount: '-12.00',
    };
    store.history.put(c.archiveId, 'ledger', movement);
    store.history.put(c.archiveId, 'coverage', {
      from: '2026-10-01',
      to: '2026-10-01',
      observedAt: '2026-10-02T00:00:00Z',
      status: 'complete',
      dateBasis: 'booking',
      count: 1,
      pendingCount: 0,
      digest: ledgerDigest([movement]),
    });
    const backups = createBackups(store),
      encrypted = await backups.export({
        password,
        includeCredentials: true,
        preferences: {
          'olvos-theme': 'dark',
          'olvos-chart-styles-v2': JSON.stringify({ plot: 'bars' }),
          'olvos-named-views-v1': JSON.stringify({ overview: [{ id: 'daily', name: 'Daily finances', data: [] }] }),
          'unrelated-secret': 'excluded',
        },
      });
    assert.ok(!JSON.stringify(encrypted).includes(credentials.userKey));
    assert.ok(!JSON.stringify(encrypted).includes('Synthetic brokerage'));
    const targetDir = await mkdtemp(join(tmpdir(), 'olvos-restored-')),
      target = createStore(targetDir);
    try {
      const restore = createBackups(target),
        review = await restore.inspect({ backup: encrypted, password });
      assert.equal(review.summary.historyRecords, store.backup.snapshot(false).records.length);
      assert.equal(review.summary.credentialsIncluded, true);
      const result = await restore.restore({ backup: encrypted, password, ...review });
      assert.deepEqual(target.get(), store.get());
      assert.equal(target.accounts().accounts[0].costBasisMethod, 'hifo');
      assert.deepEqual(target.history.compose(c.archiveId).ledger, [movement]);
      // Each read's copy totals are kept, and come back from a backup.
      assert.ok(store.history.compose(c.archiveId).copyTotals.length > 0);
      assert.deepEqual(target.history.compose(c.archiveId).copyTotals, store.history.compose(c.archiveId).copyTotals);
      assert.equal(target.history.compose(c.archiveId).transactionCoverage[0].status, 'complete');
      assert.deepEqual(target.sources.credentials(c.id), credentials);
      assert.equal(
        target.history.records(c.archiveId, 'trade').length,
        store.history.records(c.archiveId, 'trade').length,
      );
      assert.equal(result.preferences['olvos-theme'], 'dark');
      assert.equal(JSON.parse(result.preferences['olvos-chart-styles-v2']).plot, 'bars');
      assert.equal(JSON.parse(result.preferences['olvos-named-views-v1']).overview[0].name, 'Daily finances');
      assert.equal(result.preferences['unrelated-secret'], undefined);
      assert.notDeepEqual(await readFile(join(dir, 'source-key')), await readFile(join(targetDir, 'source-key')));
      assert.equal(target.sources.get(c.id).identityVerified, false);
    } finally {
      target.close();
      await rm(targetDir, { force: true, recursive: true });
    }
  }));
test('wrong passwords, modified ciphertext and stale restore reviews never replace current data', async () =>
  setup(async store => {
    await populated(store);
    const backups = createBackups(store),
      encrypted = await backups.export({ password });
    const before = hash(store.backup.snapshot(true));
    await assert.rejects(
      backups.inspect({ backup: encrypted, password: 'synthetic-incorrect-password' }),
      /Could not unlock/,
    );
    const bytes = Buffer.from(encrypted.data, 'base64');
    bytes[0] ^= 1;
    await assert.rejects(
      backups.inspect({ backup: { ...encrypted, data: bytes.toString('base64') }, password }),
      /Could not unlock/,
    );
    assert.equal(hash(store.backup.snapshot(true)), before);
    const review = await backups.inspect({ backup: encrypted, password });
    store.save({ ...store.get(), accounts: store.get().accounts.map(a => ({ ...a, name: 'Edited during review' })) });
    await assert.rejects(backups.restore({ backup: encrypted, password, ...review }), /changed since review/);
    assert.equal(store.get().accounts[0].name, 'Edited during review');
  }));
test('credential-free backups restore offline histories and disconnected sources', async () =>
  setup(async store => {
    const { connection: c } = await populated(store),
      backups = createBackups(store),
      file = await backups.export({ password, includeCredentials: false }),
      review = await backups.inspect({ backup: file, password });
    assert.equal(review.summary.credentialsIncluded, false);
    await backups.restore({ backup: file, password, ...review });
    assert.equal(store.sources.get(c.id).status, 'disconnected');
    assert.throws(() => store.sources.credentials(c.id));
    assert.ok(store.history.records(c.archiveId, 'trade').length);
  }));
test('backup schema rejects duplicate and invalid historical records before restore', async () =>
  setup(async store => {
    await populated(store);
    const data = {
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: new Date().toISOString(),
      ...store.backup.snapshot(false),
    };
    assert.doesNotThrow(() => validateBackup(data));
    const wrong = structuredClone(data);
    wrong.records[0].record.currency = 'XXX';
    if (wrong.records[0].kind === 'balance') wrong.records[0].record.accounts[0].currency = 'XXX';
    assert.throws(() => validateBackup(wrong));
    const duplicate = structuredClone(data);
    duplicate.records.push(duplicate.records[0]);
    assert.throws(() => validateBackup(duplicate));
  }));
test('in-flight source reads cannot write across a complete restore, or a workspace put in place of everything', async () => {
  const restore = async store => {
    const backups = createBackups(store),
      file = await backups.export({ password }),
      review = await backups.inspect({ backup: file, password });
    return () => backups.restore({ backup: file, password, ...review });
  };
  const replace = store => () =>
    createWorkspaceEdits(store).replace({ confirm: 'REPLACE', workspace: emptyWorkspace() });
  for (const [prepare, status] of [
    [restore, 'configured'],
    [replace, 'ready'],
  ]) {
    await setup(async store => {
      const { connection: c } = await populated(store);
      store.sources.put({ ...c, retryAfter: null });
      const step = await prepare(store);
      let finish;
      const delayed = createSources(store, {
        fetchImpl: url =>
          new Promise(resolve => {
            finish = async () => resolve(await syntheticFetch(url));
          }),
      });
      const pending = delayed.preview({ connectionId: c.id });
      await step();
      const accounts = store.accounts();
      await finish();
      await assert.rejects(pending, /restored during this read/);
      assert.equal(store.sources.get(c.id).status, status);
      assert.deepEqual(store.accounts(), accounts);
    });
  }
});

test('a copy’s totals: one reading a day, the day’s latest standing, never an earlier one', async () =>
  setup(async store => {
    const archive = store.history.ensure('etoro', 'sample-account', 'Sample');
    const reading = (observedAt, deposited) => ({
      copyId: 'mirror-1',
      name: 'SampleTrader',
      observedAt,
      deposited,
      withdrawn: null,
      currency: 'USD',
    });
    assert.equal(store.history.put(archive, 'copy', reading('2026-11-04T08:00:00Z', '100.00')), 'new');
    assert.equal(store.history.put(archive, 'copy', reading('2026-11-04T18:00:00Z', '150.00')), 'duplicate');
    // An older read of the same day arriving late changes nothing.
    assert.equal(store.history.put(archive, 'copy', reading('2026-11-04T09:00:00Z', '120.00')), 'duplicate');
    assert.equal(store.history.put(archive, 'copy', reading('2026-11-05T08:00:00Z', '150.00')), 'new');
    assert.deepEqual(
      store.history.compose(archive).copyTotals.map(r => [r.observedAt, r.deposited]),
      [
        ['2026-11-04T18:00:00Z', '150.00'],
        ['2026-11-05T08:00:00Z', '150.00'],
      ],
    );
    assert.throws(() =>
      store.history.put(archive, 'copy', { ...reading('2026-11-06T08:00:00Z', 'x'), deposited: 'x' }),
    );
  }));

test('looking up many listings never stops backups: what is fetched again is left out, the rest comes back', async () =>
  setup(async store => {
    await populated(store);
    store.cache.put('budgets', { items: [] });
    for (let i = 0; i < 1100; i++) {
      store.cache.put(`market-search:v1:term ${i}`, { at: '2026-10-28T12:00:00Z', symbols: [] });
      store.cache.put(`isin-name:v1:XX${i}`, { name: 'Sample', at: '2026-10-28T12:00:00Z' });
    }
    // Facts and prices stay in it, and more of them than a portfolio needs are no problem.
    for (let i = 0; i < 1100; i++) store.cache.put(`market-facts:v2:SMPL${i}`, { at: '2026-10-28T12:00:00Z' });
    const backups = createBackups(store);
    const backup = await backups.export({ password });
    assert.equal(backup.compression, 'gzip');
    const kept = store.backup.snapshot(false).cache.map(c => c.id);
    assert.ok(kept.includes('budgets') && kept.includes('market-facts:v2:SMPL1099'));
    assert.ok(!kept.some(id => id.startsWith('market-search:') || id.startsWith('isin-name:')));
    assert.equal((await backups.inspect({ backup, password })).summary.accounts, store.accounts().accounts.length);
    await assert.rejects(
      backups.inspect({ backup: { ...backup, compression: 'other' }, password }),
      /Nothing was restored/,
    );
  }));

test("a member's own copy of a value is checked like the household's", async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const data = {
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: '2026-11-04T00:00:00.000Z',
      ...store.backup.snapshot(false),
    };
    validateBackup(data);
    for (const key of ['alerts-v1', 'watchlist-v1', 'planning-profile-v1', 'allocation']) {
      const cache = [...data.cache, { id: `${key}@member-1`, value: { version: 99, targets: 'all' } }];
      assert.throws(() => validateBackup({ ...data, cache }), undefined, key);
    }
  }));

test('a value saved in a shape this version cannot read never stops a backup or its restore', async () =>
  setup(async store => {
    await populated(store);
    const old = {
      'watchlist-v1@member-1': ['SMPL', 'OLD'],
      'planning-profile-v1@member-1': { age: 40, monthly: '250' },
      'allocation@member-1': { Stock: 100 },
      'alerts-v1@member-1': { budget: true },
      'allocation-classification:gone@member-1': { targets: ['core'] },
      'chart-drawings-v1@member-1': { SMPL: [] },
      'planning-scenarios-v1': { first: { name: 'Synthetic' } },
    };
    for (const [id, value] of Object.entries(old)) store.cache.put(id, value);
    store.cache.put('watchlist-v1@member-2', {
      items: [{ symbol: 'SMPL', name: 'Synthetic', addedOn: '2026-11-01' }],
    });
    const logged = [];
    const backups = createBackups(store, { log: (event, fields) => logged.push([event, fields.values]) });
    const backup = await backups.export({ password });
    assert.equal(logged[0][0], 'backup_values_unread');
    assert.match(logged[0][1], /watchlist/);
    assert.doesNotMatch(logged[0][1], /member|gone/, 'named by what it is, never by whose or by what is in it');
    const review = await backups.inspect({ backup, password });
    const kinds = [
      ...['targets', 'alerts', 'drawings', 'planning', 'watchlist'].map(kind => ({ kind, member: true })),
      { kind: 'scenarios', member: false },
    ];
    const sorted = list => list.toSorted((a, b) => a.kind.localeCompare(b.kind));
    assert.deepEqual(sorted(review.summary.unread), sorted(kinds), 'each kind once, a member’s told apart, no names');
    assert.deepEqual(sorted(backup.unread), sorted(kinds), 'said as the backup is made, too');
    const directory = await mkdtemp(join(tmpdir(), 'olvos-test-'));
    try {
      const back = await backups.rehearse({ backup, password, directory });
      assert.equal(back.transactions, store.transactions.count());
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    await backups.restore({ backup, password, ...review });
    assert.equal(store.cache.get('watchlist-v1@member-2').items.length, 1, 'the ones that can be read come back');
    for (const id of Object.keys(old)) assert.equal(store.cache.get(id), null, id);
    const clean = await backups.export({ password });
    assert.equal(clean.unread, undefined);
    assert.deepEqual((await backups.inspect({ backup: clean, password })).summary.unread, []);
  }));

test('a backup too large to be read again is refused when it is made, not when it is needed', async () =>
  setup(async store => {
    await populated(store);
    // Random bytes don't pack: 42 MB of them pass the limit of 40 MB, and stay under the 160 MB of data.
    for (let i = 0; i < 6; i++) store.cache.put(`synthetic-${i}`, { bytes: randomBytes(7_000_000).toString('base64') });
    await assert.rejects(createBackups(store).export({ password }), /larger than Olvos can read again/);
  }));

test("a source's runs keep their order through a backup", async () =>
  setup(async store => {
    const { connection } = await populated(store);
    for (const day of ['01', '02', '03']) {
      store.sources.putRun({
        id: `run-${day}`,
        connectionId: connection.id,
        stage: 'apply',
        status: 'success',
        startedAt: `2026-11-${day}T08:00:00.000Z`,
        finishedAt: `2026-11-${day}T08:00:01.000Z`,
      });
    }
    const before = store.sources.runs(connection.id).map(r => r.id);
    const backups = createBackups(store);
    const input = { password, includeCredentials: false };
    const backup = await backups.export(input);
    await backups.restore({ ...input, backup, ...(await backups.inspect({ ...input, backup })) });
    assert.deepEqual(
      store.sources.runs(connection.id).map(r => r.id),
      before,
    );
  }));
