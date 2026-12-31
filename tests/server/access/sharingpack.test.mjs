// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The sharing pack: only the parts chosen, names left out when asked, unknowns said, and never a credential, a
// connection setting or a transaction line.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSharingPack, packOptions } from '../../../server/access/sharingpack.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { addMonthsClamped, localDate } from '../../../shared/core/period.mjs';
import { withStore } from '../../lib/store.mjs';

async function withPack(run, workspace = demoWorkspace()) {
  await withStore(async store => {
    store.save(workspace);
    await run(createSharingPack(store), store);
  });
}
const today = localDate();
const yearAgo = addMonthsClamped(today, -12);
const all = ['netWorth', 'accounts', 'debts', 'holdings', 'spending', 'bills', 'goals'];

test('choices are checked: known parts, a real period of at most five years, a short note', () => {
  const base = { parts: ['accounts'], from: '2026-01-01', to: '2026-06-30', currency: 'EUR' };
  assert.deepEqual(packOptions(base), { ...base, note: '', hideNames: false });
  assert.throws(() => packOptions({ ...base, parts: [] }), /Choose what the pack holds/);
  assert.throws(() => packOptions(null), /Choose what the pack holds/);
  assert.throws(() => packOptions({ ...base, parts: ['transactions'] }), /Choose what the pack holds/);
  assert.throws(() => packOptions({ ...base, parts: 'accounts' }), /Choose what the pack holds/);
  assert.throws(() => packOptions({ ...base, from: '2026-07-01' }), /ends after it starts/);
  assert.throws(() => packOptions({ ...base, from: '2026-02-30' }), /ends after it starts/);
  assert.throws(() => packOptions({ ...base, from: '2020-01-01' }), /at most five years/);
  assert.throws(() => packOptions({ ...base, note: 'x'.repeat(501) }), /under 500/);
  assert.equal(packOptions({ ...base, hideNames: 'yes' }).hideNames, false, 'only true leaves names out');
  assert.deepEqual(packOptions({ ...base, parts: ['accounts', 'accounts'] }).parts, ['accounts']);
});

test('only the parts chosen are in the pack, and nothing a connection keeps', () =>
  withPack(async pack => {
    const some = pack.build({ parts: ['accounts', 'spending'], from: yearAgo, to: today, currency: 'EUR' });
    assert.ok(some.accounts.length > 0);
    assert.ok(some.spending.length > 0);
    for (const part of ['netWorth', 'debts', 'holdings', 'bills', 'goals']) assert.equal(some[part], undefined, part);
    assert.ok(some.accounts.every(a => a.kind !== 'Debt'));
    assert.ok(some.spending.every((s, i, list) => i === 0 || Number(list[i - 1].amount) >= Number(s.amount)));

    const full = pack.build({ parts: all, from: yearAgo, to: today, currency: 'EUR', note: ' For our adviser. ' });
    assert.equal(full.note, 'For our adviser.');
    assert.ok(full.debts.every(a => a.kind === 'Debt'));
    assert.ok(full.netWorth.months.every(m => m.month >= yearAgo.slice(0, 7)));
    const text = JSON.stringify(full);
    for (const secret of ['credential', 'token', 'externalId', 'connectionId', '"id"', 'description']) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.throws(() => pack.build({ parts: ['accounts'], from: yearAgo, to: today, currency: 'XXX' }), /currency/);
  }));

test('names left out: accounts numbered by kind, institutions gone, the same label in holdings and unknowns', () =>
  withPack(async (pack, store) => {
    const names = store.accounts().accounts.flatMap(a => [a.name, a.institution].filter(Boolean));
    const answer = pack.build({ parts: all, from: yearAgo, to: today, currency: 'EUR', hideNames: true });
    const text = JSON.stringify(answer);
    for (const name of names) assert.ok(!text.includes(`"${name}"`), name);
    assert.ok(answer.accounts.every(a => a.institution === null && a.account.n >= 1 && a.account.kind === a.kind));
    const labels = new Set([...answer.accounts, ...answer.debts].map(a => JSON.stringify(a.account)));
    assert.ok(answer.holdings.items.every(h => h.account === null || labels.has(JSON.stringify(h.account))));
  }));

test('what is unknown is said, with the pack’s own account labels', () => {
  const seed = demoWorkspace();
  const first = seed.accounts.find(a => a.kind === 'Cash');
  first.balanceUnknown = true;
  return withPack(async pack => {
    const named = pack.build({ parts: ['accounts'], from: yearAgo, to: today, currency: 'EUR' });
    assert.ok(named.unknown.some(line => line.includes(`“${first.name}”`)));
    assert.ok(!named.unknown.some(line => line.includes(first.id)));
    assert.equal(named.accounts.find(a => a.account.name === first.name).value, null);
    const hidden = pack.build({ parts: ['accounts'], from: yearAgo, to: today, currency: 'EUR', hideNames: true });
    assert.ok(hidden.unknown.some(line => /Cash account \d/.test(line)));
  }, seed);
});

test('names left out stay out of every notice, also in a currency with no exchange rate saved', () => {
  const seed = demoWorkspace();
  seed.accounts.forEach((account, i) => {
    account.name = `Private name ${i}`;
  });
  return withPack(async (pack, store) => {
    const { accounts } = store.accounts();
    store.cache.put('snapshots', [{ date: today, month: today.slice(0, 7), accounts }]);
    const base = { parts: all, from: yearAgo, to: today, currency: 'GBP' };
    const hidden = pack.build({ ...base, hideNames: true });
    assert.ok(hidden.unknown.some(line => /Monthly net worth is unknown.*Cash account \d/.test(line)));
    assert.ok(!JSON.stringify(hidden).includes('Private name'));
    const only = pack.build({ ...base, parts: ['netWorth'], hideNames: true });
    assert.ok(only.unknown.some(line => /no exchange rate for an account/.test(line)));
    assert.ok(!JSON.stringify(only).includes('Private name'));
    assert.ok(pack.build(base).unknown.some(line => line.includes(`account “${accounts[0].name}”`)));
  }, seed);
});

test('an account id of any shape stays out of a pack with names left out, listed or not, removed since or not', () => {
  const ids = ['acct/PrivateName', 'acct/PrivateName.two', 'acct', 'PrivateName σπίτι (1)'];
  const seed = demoWorkspace();
  const cash = seed.accounts.find(a => a.kind === 'Cash');
  seed.accounts = ids.map(id => ({ ...cash, id, name: 'PrivateName' }));
  seed.transactions = [];
  return withPack(async (pack, store) => {
    const removed = { ...store.accounts().accounts[0], id: 'gone/PrivateName é' };
    store.cache.put('snapshots', [
      { date: today, month: today.slice(0, 7), accounts: [...store.accounts().accounts, removed] },
    ]);
    for (const parts of [all, ['netWorth']]) {
      const hidden = pack.build({ parts, from: yearAgo, to: today, currency: 'GBP', hideNames: true });
      assert.ok(hidden.unknown.some(line => /no exchange rate for/.test(line)));
      assert.doesNotMatch(JSON.stringify(hidden), /PrivateName|acct|gone|σπίτι/);
    }
  }, seed);
});
