// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading a shop's name out of a bank's text: learnt prefixes, grouping branches, and readable names.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import {
  groupByMerchant,
  learnPrefixes,
  matchText,
  merchantWords,
  readableName,
} from '../../../server/cashflow/merchants.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

// Synthetic descriptions in the style of a bank that prefixes card payments (not real data).
const SHOPS = [
  'QORVEX',
  'BLIMTOR HAUS',
  'GRANVEL TOR',
  'DASKO PRIM',
  'ELVORA NIX',
  'ZUNTO KAR',
  'EBRIK SOL',
  'TALVO PIN',
  'IMRAX DEL',
];
const BRANCHES = ['NORDTOR', 'VELMARK', 'OSTRIN'];
const bank = [
  ...SHOPS.flatMap((shop, i) => BRANCHES.map((b, j) => `POS CARD/KXO ${shop} ${b} 4111****${i}${j}`)),
  ...SHOPS.map(shop => `WEB ONLINE ${shop}.SHOP 12/03`),
  ...Array.from({ length: 6 }, (_, i) => `SALARY PAYMENT ACME ${i}`),
];

test('bank prefixes are learnt per account; codes, numbers and generic words are skipped', () => {
  const prefixes = learnPrefixes(bank);
  assert.ok(prefixes.has('kxo'), 'the word after the fixed prefix starts many descriptions');
  assert.ok(!prefixes.has('qorvex'), 'a shop with several branches is not a prefix');
  assert.deepEqual(merchantWords('POS CARD/KXO BLIMTOR HAUS VELMARK 4111****12', prefixes), [
    'blimtor',
    'haus',
    'velmark',
  ]);
  assert.deepEqual(merchantWords('WEB ONLINE GRANVEL TOR.SHOP 12/03', prefixes), ['granvel', 'tor', 'shop']);
  assert.deepEqual(merchantWords('ΑΓΟΡΑ ΚΑΡΤΑΣ 1234 ΖΟΡΒΛΑΣ ΤΙΝΑ'), ['ζορβλασ', 'τινα']);
  assert.equal(learnPrefixes(bank.slice(0, 5)).size, 0, 'too little data to learn from');
});

test('rule text: a distinctive merchant name, never a generic prefix', () => {
  const prefixes = learnPrefixes(bank);
  assert.equal(matchText({ description: 'POS CARD/KXO QORVEX OSTRIN 4111****02' }, prefixes), 'qorvex ostrin');
  assert.equal(matchText({ description: 'POS CARD/KXO EBRIK SOL NORDTOR 1' }, prefixes), 'ebrik sol');
  assert.equal(matchText({ description: 'Sent to', counterparty: 'Maria Example' }), 'maria example');
  assert.equal(matchText({ description: 'POS CARD 4111****01' }, prefixes), null);
});

test('groups merge a merchant’s branches under the words they share', () => {
  const transactions = bank.map((description, i) => ({ id: String(i), accountId: 'bank', description }));
  const groups = groupByMerchant(transactions);
  const alpha = groups.find(g => g.match === 'qorvex');
  assert.equal(alpha.items.length, 4, 'three branches and the online shop');
  const beta = groups.find(g => g.match === 'blimtor haus');
  assert.equal(beta.items.length, 4);
  assert.ok(!groups.some(g => ['pos', 'card', 'kxo', 'web', 'online'].includes(g.match)));
});

test('similar transactions: suggestion, preview, bulk groups and one rule for a group', async () => {
  await withStore(store => {
    const account = {
      id: 'bank',
      name: 'Bank',
      institution: 'Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      asOf: '2026-10-01',
      fx: '1',
      fxDate: '2026-10-01',
    };
    const transactions = bank.map((description, i) => ({
      id: `t${i}`,
      accountId: 'bank',
      date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      description,
      amount: '10.00',
      kind: description.startsWith('SALARY') ? 'Income' : 'Expense',
      category: 'Uncategorized',
    }));
    store.save({ ...emptyWorkspace(), accounts: [account], transactions });
    const categories = createCategorization(store);
    categories.apply();

    // One branch suggests the merchant's shared name, covering every branch and the online shop.
    assert.equal(categories.similar({ id: 't0' }).match, 'qorvex');
    const suggested = categories.similar({ id: 't3' }); // BLIMTOR HAUS NORDTOR
    assert.equal(suggested.match, 'blimtor haus');
    assert.equal(suggested.count, 4);
    assert.equal(suggested.uncategorized, 4);
    assert.equal(suggested.examples.length, 4);
    assert.equal(categories.similar({ match: 'zunto kar' }).count, 4);
    assert.throws(() => categories.similar({ match: 'ab' }), /3–80/);

    const { total, groups, singles, ungrouped } = categories.groups();
    assert.ok(total >= 36);
    assert.equal(singles.length, ungrouped);
    const gamma = groups.find(g => g.match === 'granvel tor');
    assert.equal(gamma.count, 4);
    assert.deepEqual(gamma.totals, [{ currency: 'EUR', amount: '-40.00' }]);

    assert.equal(categories.rule({ match: 'granvel tor', category: 'Shopping' }).updated, 4);
    assert.equal(store.transactions.all().filter(t => t.category === 'Shopping').length, 4);
    assert.ok(!categories.groups().groups.some(g => g.match === 'granvel tor'), 'sorted groups leave the list');
    assert.throws(() => categories.rule({ match: 'granvel tor', category: 'Nope' }), /listed categories/);

    // A transaction chosen by hand is never overridden, and the preview says so.
    categories.set({ id: 't0', category: 'Shopping' });
    assert.equal(categories.similar({ match: 'qorvex' }).manual, 1);
    categories.rule({ match: 'qorvex', category: 'Groceries' });
    assert.equal(store.transactions.get('t0').category, 'Shopping');
  });
});

test('readable merchant names drop bank prefixes, processors, codes and shouting, and give up rather than guess', () => {
  const name = description => readableName({ description });
  assert.equal(name('COM POI QORVEX NORD 1234 VELMARK'), 'Qorvex Nord');
  assert.equal(name('CARD PAYMENT TO BLIMTOR STORES 1234 ON 12/10'), 'Blimtor Stores');
  assert.equal(name('SQ *ZORBLAT GRAND COFFEE'), 'Zorblat Grand Coffee');
  assert.equal(name('IZI*CAFE BLIMTOR'), 'Cafe Blimtor');
  assert.equal(name('DASKO & PRIMTOR PLC 0123'), 'Dasko & Primtor PLC', 'joiners and short capitals stay');
  assert.equal(name('ΑΓΟΡΑ ΖΟΡΒΛΑΤΗΣ 4000XXXX'), 'Ζορβλατης', 'Greek, with a final sigma');
  assert.equal(name('Weekly groceries'), 'Weekly groceries', 'already readable text is left alone');
  assert.equal(name('zBlim Marketplace'), 'zBlim Marketplace', 'mixed case is kept');
  assert.equal(name('QX 1234 NORDTOR'), null, 'too little left: the original is shown');
  assert.equal(name('123456'), null);
  assert.equal(readableName({ description: 'X', counterparty: 'ACME TRADING' }), 'Acme Trading', 'a counterparty wins');
  assert.equal(readableName({ description: 'ZQX FRESHTOR 12' }, new Set(['zqx'])), 'Freshtor', 'learnt prefixes count');
});

test('the transaction list adds a readable name beside the bank’s text, which stays as reported', async () => {
  await withStore(async store => {
    const tx = (id, description) => ({
      id,
      accountId: 'cash',
      date: '2026-10-01',
      description,
      amount: '9.99',
      kind: 'Expense',
      category: 'Groceries',
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [
        {
          id: 'cash',
          name: 'Cash',
          institution: 'Example',
          kind: 'Cash',
          currency: 'EUR',
          amount: '0',
          asOf: '2026-10-01',
          fx: '1',
          fxDate: '2026-10-01',
        },
      ],
      transactions: [tx('a', 'COM POI QORVEX NORD 1234'), tx('b', 'Weekly groceries')],
    });
    const call = client(createHandler(store));
    const result = await call('/api/transactions', { body: {}, host: '127.0.0.1:5173', ip: '127.0.0.1' });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    const byId = Object.fromEntries(result.json.rows.map(r => [r.id, r]));
    assert.equal(byId.a.merchant, 'Qorvex Nord');
    assert.equal(byId.a.description, 'COM POI QORVEX NORD 1234', 'the original is untouched');
    assert.equal(byId.b.merchant, undefined, 'no name when it would only repeat the description');
    assert.equal(store.transactions.all().find(t => t.id === 'a').merchant, undefined, 'nothing is stored');
  });
});
