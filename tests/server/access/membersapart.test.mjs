// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What one household member sends never reaches, changes or reveals what belongs to someone else.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createAssistant } from '../../../server/assistant/assistant.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createPriceHistory } from '../../../server/markets/pricehistory.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { validateBackup } from '../../../server/storage/backup.mjs';
import { createWorkspaceEdits } from '../../../server/storage/workspaceedits.mjs';
import { normalizeRules } from '../../../shared/investments/risk.mjs';
import { syntheticFetch } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = { id: 'admin', role: 'admin', mode: 'household' };
const SAM = { id: 'sam', role: 'member' };
const account = (id, extra = {}) => ({
  id,
  name: id,
  kind: 'Cash',
  institution: 'Synthetic bank',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...extra,
});
const row = (id, accountId, kind) => ({
  id,
  accountId,
  date: '2026-10-05',
  description: `Shop ${id}`,
  amount: '50.00',
  kind,
  category: kind === 'Income' ? 'Other' : 'Groceries',
});
const household = (run, transactions = []) =>
  withStore(store => {
    const accounts = [
      account('mine'),
      account('joint', { owners: { admin: 50, sam: 50 } }),
      account('sams', { owners: { sam: 100 } }),
    ];
    store.save({ version: 1, demo: false, accounts, transactions });
    return run(store, {
      sam: work => asViewer(SAM, work),
      admin: work => asViewer(ADMIN, work),
    });
  });

test('an account a member adds keeps only known fields, and takes no id something is still kept about', () =>
  household((store, { sam, admin }) => {
    const edits = createWorkspaceEdits(store);
    const add = (id, extra) => sam(() => edits.change({ demo: false, add: [account(id, { share: 100, ...extra })] }));
    add('new-one', { padding: 'x'.repeat(1000), source: { providerId: 'kraken' } });
    const saved = store.allAccounts().accounts.find(a => a.id === 'new-one');
    assert.equal('padding' in saved || 'source' in saved, false);
    for (const id of ['__proto__', 'a b', '']) assert.throws(() => add(id), /Invalid/, id);
    for (const valuations of [7, [{ date: 'never', amount: '1' }], [{ date: '2026-01-01', amount: 1 }]]) {
      assert.throws(() => add('odd', { valuations }), /Invalid past values/);
    }
    // Removed by the admin, and still in what changed: nobody starts again under its id.
    const [mine] = admin(() => store.accounts().accounts);
    admin(() => edits.change({ demo: false, remove: [mine], rows: edits.rows(['mine']) }));
    assert.throws(() => add('mine'), /Invalid change/);
  }));

test('a member’s loan never names an account they can’t see', () =>
  household((store, { sam }) => {
    const edits = createWorkspaceEdits(store);
    const loan = linkedAssetId => account('loan', { kind: 'Debt', share: 100, loan: { linkedAssetId } });
    assert.throws(() => sam(() => edits.change({ demo: false, add: [loan('mine')] })), /account you have/);
    assert.throws(() => sam(() => edits.change({ demo: false, add: [loan('nowhere')] })), /account you have/);
  }));

test('a past value that no longer fits its asset’s currency never stops another change', () =>
  household((store, { admin }) => {
    const edits = createWorkspaceEdits(store);
    const flat = account('flat', { valuations: [{ date: '2026-01-01', amount: '1500.50' }] });
    const change = (id, more) =>
      admin(() => {
        const was = store.accounts().accounts.find(a => a.id === id);
        edits.change({ demo: false, change: [{ was, now: { ...was, ...more } }] });
      });
    admin(() => edits.change({ demo: false, add: [flat] }));
    assert.throws(
      () => change('flat', { currency: 'JPY', amount: '1000' }),
      /past values are in EUR and don’t fit JPY/,
    );
    const valuations = [...flat.valuations, { date: '2026-02-01', amount: '1.505' }];
    assert.throws(() => change('flat', { valuations }), /currency precision/);
    // As an earlier version let it be saved.
    const older = store
      .allAccounts()
      .accounts.map(a => (a.id === 'flat' ? { ...a, currency: 'JPY', amount: '1000' } : a));
    store.saveAccounts({ accounts: older });
    change('mine', { name: 'Renamed' });
    change('flat', { name: 'House' });
    validateBackup({
      format: 'olvos-complete-backup',
      version: 2,
      createdAt: '2026-10-28T00:00:00.000Z',
      ...store.backup.snapshot(false),
    });
  }));

test('a loan someone can’t see never keeps them from removing their own account', () =>
  household((store, { sam, admin }) => {
    const edits = createWorkspaceEdits(store);
    const loan = account('hidden-loan', { kind: 'Debt', loan: { linkedAssetId: 'sams' } });
    store.saveAccounts({ accounts: [...store.accounts().accounts, loan] });
    const own = sam(() => store.accounts().accounts.find(a => a.id === 'sams'));
    sam(() => edits.change({ demo: false, remove: [own], rows: edits.rows(['sams']) }));
    const left = admin(() => store.accounts().accounts);
    assert.equal(
      left.some(a => a.id === 'sams'),
      false,
    );
    assert.deepEqual(left.find(a => a.id === 'hidden-loan').loan, {});
  }));

test('half of a pair with someone else’s payment stays, whatever id is named as the other half', () =>
  household(
    (store, { sam, admin }) => {
      const categories = createCategorization(store);
      admin(() => categories.confirmMatch({ type: 'transfer', outId: 'a-out', inId: 'j-in' }));
      for (const outId of ['made-up', undefined, 's-out']) {
        assert.throws(
          () => sam(() => categories.undoMatch({ type: 'transfer', outId, inId: 'j-in' })),
          /not found/,
          String(outId),
        );
      }
      assert.equal(store.transactions.get('j-in').linkedTo, 'a-out');
      admin(() => categories.payBack({ id: 'j-back', purchaseId: 'a-out2' }));
      assert.throws(() => sam(() => categories.unpayBack({ id: 'j-back' })), /not found/);
      assert.throws(() => sam(() => categories.payBack({ id: 'j-back', purchaseId: 's-out' })), /not found/);
      assert.equal(store.transactions.get('j-back').refundOf, 'a-out2');
      admin(() => categories.unpayBack({ id: 'j-back' }));
      sam(() => categories.payBack({ id: 'j-back', purchaseId: 's-out' }));
      assert.equal(store.transactions.get('j-back').refundOf, 's-out');
    },
    [
      row('a-out', 'mine', 'Expense'),
      row('a-out2', 'mine', 'Expense'),
      row('s-out', 'sams', 'Expense'),
      row('j-in', 'joint', 'Income'),
      row('j-back', 'joint', 'Income'),
    ],
  ));

test('a file a member wrote never leads the admin’s own statement into the member’s account', () =>
  household(async (store, { sam, admin }) => {
    const importer = createImporter(store, createCategorization(store), { toEUR: async () => ({}) });
    const text = `<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF>
<BANKACCTFROM><BANKID>12345678</BANKID><ACCTID>00991234</ACCTID><ACCTTYPE>SAVINGS</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><DTPOSTED>20261002</DTPOSTED><TRNAMT>-7.00</TRNAMT><FITID>X9</FITID><NAME>CAFE</NAME></STMTTRN></BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const file = { name: 'a.ofx', text };
    const match = () => importer.preview({ ...file, accountId: '__new' }).statement.match;
    await sam(() => importer.commit({ ...file, accountId: 'sams' }));
    assert.equal(sam(match), 'sams');
    assert.equal(admin(match), null);
    await admin(() => importer.commit({ ...file, accountId: 'mine' }));
    assert.equal(admin(match), 'mine');
  }));

test('prices kept for someone’s holding don’t answer a member’s first question, and a start that is no day is refused', () =>
  household(async (store, { sam, admin }) => {
    const priceHistory = { ...createPriceHistory(store, { enabled: () => false }), sync: async () => ({}) };
    const sources = createSources(store, {
      fx: createFX(store, { fetchImpl: syntheticFetch }),
      fetchImpl: syntheticFetch,
      prices: { enabled: () => true },
      priceHistory,
    });
    const closes = ['2026-10-01', '2026-10-02'].map(date => ({ date, close: '10', adjClose: '10' }));
    store.prices.track('SMPL', 'USD', '2021-01-01');
    store.prices.update('SMPL', 'USD', { listing: 'SMPL', status: 'ready', checked_at: Date.now() });
    store.prices.save('SMPL', closes);
    const ask = { symbol: 'SMPL', from: '2026-10-01', to: '2026-10-02', currency: 'USD' };
    assert.equal(admin(() => sources.benchmark(ask)).status, 'ready');
    assert.equal(sam(() => sources.benchmark(ask)).status, 'loading');
    assert.equal(sam(() => sources.benchmark({ ...ask, symbol: 'NONE' })).status, 'loading');
    assert.throws(() => sam(() => sources.benchmark({ ...ask, from: '2010-99-99' })), /dates/);
    priceHistory.track('SMPL', 'USD', '2010-99-99');
    assert.equal(store.prices.get('SMPL', 'USD').wanted_from, '2021-01-01');
  }));

test('a second name for a listing, asked from a later day, keeps the closes the first one needs', () =>
  withStore(async store => {
    const asked = [];
    const day = 86_400;
    const fetchImpl = async url => {
      const { searchParams } = new URL(url);
      const from = Number(searchParams.get('period1'));
      asked.push(new Date(from * 1000).toISOString().slice(0, 10));
      const timestamp = Array.from({ length: 400 }, (_, i) => from + i * day).filter(t => t < Date.now() / 1000);
      const close = timestamp.map(() => 10);
      return Response.json({
        chart: {
          result: [
            {
              meta: { currency: 'USD', gmtoffset: 0 },
              timestamp,
              indicators: { quote: [{ close }], adjclose: [{ adjclose: close }] },
            },
          ],
        },
      });
    };
    const history = createPriceHistory(store, { fetchImpl, pause: 0, now: () => new Date('2026-12-01T12:00:00Z') });
    history.track('SMPL', 'USD', '2026-01-05');
    await history.sync();
    history.track('SMPL.US', 'USD', '2026-11-02');
    await history.sync();
    assert.ok(history.prices('SMPL', 'USD', '2026-01-01', '2026-02-01').length > 0, asked.join(' '));
  }));

test('a member sees only the site of the AI address, and rule settings take only rules', () =>
  household((store, { sam, admin }) => {
    const assistant = createAssistant(store, { fetchImpl: syntheticFetch });
    admin(() => assistant.configure({ id: 'custom', base: 'https://ai.example.com/s3cret/v1', model: 'sample' }));
    const base = () => assistant.providers().providers.find(p => p.id === 'custom').base;
    assert.equal(admin(base), 'https://ai.example.com/s3cret/v1');
    assert.equal(sam(base), 'https://ai.example.com');
    assert.throws(() => normalizeRules(JSON.parse('{"__proto__":{"enabled":true}}')), /Invalid rule/);
    assert.equal({}.enabled, undefined);
  }));

test('someone else’s source: a member reads what is saved of an account they share, and never asks the provider', () =>
  household(async (store, { sam }) => {
    let asked = 0;
    const sources = createSources(store, {
      fx: createFX(store, { fetchImpl: syntheticFetch }),
      fetchImpl: async () => (asked++, new Response('{}', { status: 500 })),
    });
    const archiveId = store.history.ensure('kraken', 'ext-1', 'Theirs', undefined);
    const connection = {
      id: 'c1',
      providerId: 'kraken',
      label: 'Theirs',
      status: 'ready',
      archiveId,
      externalAccountIds: ['ext-1', 'ext-2'],
      // The saved details are of ext-1, which the admin left out of Olvos; only ext-2 is shared.
      accountMappings: { 'ext-1': 'skip', 'ext-2': 'joint' },
    };
    const adapterVersion = sources.list().providers.find(p => p.id === 'kraken').version;
    store.sources.put({ ...connection, adapterVersion }, { key: 'synthetic' });
    const source = { providerId: 'kraken', connectionId: 'c1', externalAccountId: 'ext-2', asOf: '2026-10-20' };
    const accounts = store.allAccounts().accounts.map(a => (a.id === 'joint' ? { ...a, source } : a));
    store.save({ version: 1, demo: false, accounts, transactions: [] });
    store.sources.putDetails('c1', { positions: [{ symbol: 'THEIRS' }], trades: [], balances: [], warnings: [] });
    assert.equal(await sam(() => sources.details({ connectionId: 'c1' })), null);
    assert.equal(
      sam(() => store.sources.details('c1')),
      null,
    );
    assert.equal(asked, 0);
  }));

test('in a joint account a member takes back only the holdings they added', () =>
  household(async (store, { sam, admin }) => {
    const sources = createSources(store, {
      fx: createFX(store, { fetchImpl: syntheticFetch }),
      fetchImpl: syntheticFetch,
    });
    const { accountId } = await admin(() =>
      sources.holdings.add({ symbol: 'FUND', currency: 'EUR', quantity: 1, price: 10, date: '2026-10-01' }),
    );
    const accounts = store.allAccounts().accounts;
    const owners = { admin: 50, sam: 50 };
    store.save({
      version: 1,
      demo: false,
      accounts: accounts.map(a => (a.id === accountId ? { ...a, owners } : a)),
      transactions: [],
    });
    const [entry] = admin(() => sources.holdings.entries());
    await assert.rejects(async () => sam(() => sources.holdings.remove({ id: entry.id })), /Only the person who added/);
    assert.equal(admin(() => sources.holdings.entries()).length, 1);
  }));
