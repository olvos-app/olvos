// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Automatic categories (merchant codes, known merchants), the user's rules, and hand-set categories.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createCategorization, renamedBy } from '../../../server/cashflow/categorization.mjs';
import { categorize } from '../../../shared/cashflow/categories.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

test('a line with a very long number is read at once', () => {
  const started = performance.now();
  assert.notEqual(categorize({ description: `ΠΛ.MAST ${'9'.repeat(28)}X`, kind: 'Expense' }), 'Card repayment');
  assert.ok(performance.now() - started < 5000, 'the pattern tries the same digits over and over');
});

test('bank lines Greek banks write are sorted without anyone choosing: card payments, instant transfers, utilities', () => {
  // Paying a card off, named by its network, is money between one's own accounts.
  assert.equal(categorize({ description: 'ΠΛ.MAST MASTERC *****1234', kind: 'Expense' }), 'Card repayment');
  assert.equal(categorize({ description: 'ΠΛ.VISA *****9876', kind: 'Expense' }), 'Card repayment');
  // An instant transfer names the other person: out is a payment to them, in is money from them.
  assert.equal(categorize({ description: 'IRIS MARIA SAMPLE', kind: 'Expense' }), 'Payments to people');
  assert.equal(categorize({ description: 'IRIS MARIA SAMPLE', kind: 'Income' }), 'Money from people');
  // Its commission line is a fee, not a payment to the person named on it.
  assert.equal(categorize({ description: 'COM IRIS SAMPLE NIKOS', kind: 'Expense' }), 'Fees & charges');
  // Municipal water, the power company.
  assert.equal(categorize({ description: 'ΔΕΥΑ SAMPLE RF00TEST', kind: 'Expense' }), 'Utilities');
  assert.equal(categorize({ description: 'ΔΕΗ ΛΟΓΑΡΙΑΣΜΟΣ', kind: 'Expense' }), 'Utilities');
  assert.equal(categorize({ description: 'kickstarter.com', kind: 'Expense' }), 'Shopping');
  // A shop called Iris something, or a card payment's "IRIS ECOM" prefix, is still a shop, not a person.
  assert.notEqual(categorize({ description: 'IRIS FLOWERS 24 SAMPLETOWN', kind: 'Expense' }), 'Payments to people');
  assert.notEqual(categorize({ description: 'IRIS ECOM SAMPLESHOP', kind: 'Expense' }), 'Payments to people');
  assert.notEqual(categorize({ description: 'IRIS CAFE', kind: 'Expense' }), 'Payments to people');
  // A purchase with the card's network in front is spending, not the card being paid off; the commission is only
  // read at the start of a line.
  assert.notEqual(categorize({ description: 'ΠΛ VISA SAMPLE SHOP SAMPLETOWN', kind: 'Expense' }), 'Card repayment');
  assert.notEqual(categorize({ description: 'ESHOP.COM IRIS SAMPLE', kind: 'Expense' }), 'Fees & charges');
  assert.notEqual(categorize({ description: 'COM IRIS ECOM SAMPLESHOP', kind: 'Expense' }), 'Fees & charges');
  assert.equal(categorize({ description: 'COM IRIS 000123', kind: 'Expense' }), 'Fees & charges');
  assert.equal(categorize({ description: 'COM IRIS MARIA SAMPLE NAME LONG 123', kind: 'Expense' }), 'Fees & charges');
});

test('categories from merchant codes, known merchants (any language), and income/spending stay apart', () => {
  assert.equal(categorize({ description: 'POS 1234', kind: 'Expense', mcc: '5411' }), 'Groceries');
  assert.equal(categorize({ description: 'CARD PURCHASE SAMPLE SUPERMARKET 0457', kind: 'Expense' }), 'Groceries');
  assert.equal(categorize({ description: 'ΑΓΟΡΑ ΣΟΥΠΕΡ ΜΑΡΚΕΤ', kind: 'Expense' }), 'Groceries');
  assert.equal(categorize({ description: 'NETFLIX.COM', kind: 'Expense' }), 'Subscriptions');
  assert.equal(categorize({ description: 'Seashell gifts', kind: 'Expense' }), 'Uncategorized', 'whole words only');
  assert.equal(categorize({ description: 'PAYROLL ACME', kind: 'Income' }), 'Salary');
  assert.equal(categorize({ description: 'Refund SAMPLE SUPERMARKET', kind: 'Income' }), 'Other income');
  assert.equal(
    categorize({ description: 'Card repayment', kind: 'Transfer', category: 'Card repayment' }),
    'Card repayment',
  );
  assert.equal(
    categorize({ description: 'x', kind: 'Expense', category: 'Travel' }),
    'Travel',
    "the source's category is kept",
  );
  assert.equal(
    categorize({ description: 'ACME LTD 99', kind: 'Expense', category: 'Travel' }, [
      { text: 'acme', category: 'Shopping' },
    ]),
    'Shopping',
    'rules win',
  );
  assert.equal(
    categorize({ description: 'Bank transaction', kind: 'Expense', bankCode: 'PMNT-CCRD-CWDL' }),
    'Cash withdrawal',
  );
  assert.equal(
    categorize({ description: 'Bank transaction', kind: 'Expense', bankCode: 'ACMT-MDOP-CHRG' }),
    'Fees & charges',
  );
  assert.equal(
    categorize({ description: 'Bank transaction', kind: 'Income', bankCode: 'ACMT-MDOP-INTR' }),
    'Other income',
  );
  assert.equal(
    categorize({ description: 'SAMPLE SUPERMARKET', kind: 'Expense', bankCode: 'PMNT-CCRD-CWDL' }),
    'Groceries',
    'the merchant comes first',
  );
  assert.equal(
    categorize({ description: 'Bank transaction', kind: 'Income', bankCode: 'PMNT-CCRD-CWDL' }),
    'Other income',
  );
});

test('stored transactions are categorised; a hand-set category can become a rule; hand-set ones are never overwritten', async () => {
  await withStore(store => {
    const tx = (id, description, extra = {}) => ({
      id,
      accountId: 'cash',
      date: '2026-10-01',
      description,
      amount: '10.00',
      kind: 'Expense',
      category: 'Uncategorized',
      externalId: id,
      ...extra,
    });
    store.transactions.replaceAll([
      tx('a', 'SUPERMARKET 1'),
      tx('b', 'CORNER SHOP 7'),
      tx('c', 'CORNER SHOP 9'),
      tx('d', 'Unknown', { mcc: '5812' }),
    ]);
    const categories = createCategorization(store);
    categories.apply();
    const byId = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t.category]));
    assert.deepEqual(byId(), { a: 'Groceries', b: 'Uncategorized', c: 'Uncategorized', d: 'Food & drink' });

    const { updated } = categories.set({ id: 'b', category: 'Groceries', match: 'corner shop' });
    assert.equal(updated, 2, 'the rule also categorised the other corner-shop transaction');
    assert.deepEqual(byId(), { a: 'Groceries', b: 'Groceries', c: 'Groceries', d: 'Food & drink' });

    categories.set({ id: 'd', category: 'Entertainment' });
    categories.saveRules([]);
    assert.equal(byId().d, 'Entertainment', 'hand-set categories survive rule changes');
    assert.equal(byId().c, 'Uncategorized', 'removing the rule undoes what it did');
    assert.throws(() => categories.set({ id: 'a', category: 'Made up' }), /listed categories/);

    // Paying your own credit card from the bank is a transfer, not spending; changing it back restores it.
    store.transactions.replaceAll([tx('p', 'ΠΛ ΚΑΡΤΑΣ 4000XXXX'), tx('r', 'ΕΝΟΙΚΙΟ ΔΟΚΙΜΗ')]);
    categories.apply();
    const p = () => store.transactions.get('p');
    assert.deepEqual([p().kind, p().category], ['Transfer', 'Card repayment']);
    assert.equal(store.transactions.get('r').category, 'Housing');
    store.transactions.insert([
      tx('v', 'To Flexible Cash Funds'),
      tx('e', 'Transfer to eToro'),
      tx('m', 'To Maria Example'),
    ]);
    categories.apply();
    assert.deepEqual(
      [store.transactions.get('v').kind, store.transactions.get('v').category],
      ['Transfer', 'Internal transfer'],
    );
    assert.deepEqual(
      [store.transactions.get('e').kind, store.transactions.get('e').category],
      ['Contribution', 'Investing'],
    );
    assert.equal(store.transactions.get('m').category, 'Payments to people');
    categories.set({ id: 'p', category: 'Shopping' });
    assert.deepEqual([p().kind, p().category], ['Expense', 'Shopping']);
  });
});

test('saving a rule leaves money moved to investments alone, and puts back a contribution once saved as a transfer', async () => {
  await withStore(store => {
    const row = (id, description, extra) => ({
      id,
      accountId: 'cash',
      date: '2026-10-01',
      description,
      amount: '500.00',
      category: 'Investing',
      externalId: id,
      ...extra,
    });
    store.transactions.replaceAll([
      // As a source or a file reports it: already a contribution.
      row('etf', 'Monthly ETF contribution', { kind: 'Contribution' }),
      // Left as a transfer by a rule since removed.
      row('old', 'Monthly ETF contribution', {
        kind: 'Transfer',
        originalKind: 'Contribution',
        sourceCategory: 'Investing',
      }),
      // The same, after someone picked Investing on it again by hand.
      row('hand', 'Monthly ETF contribution', {
        kind: 'Transfer',
        originalKind: 'Contribution',
        sourceCategory: 'Investing',
        categoryManual: true,
      }),
      row('shop', 'SAMPLE PHARMACY', { kind: 'Expense', category: 'Uncategorized', amount: '12.00' }),
    ]);
    const categories = createCategorization(store);
    categories.rule({ match: 'Sample pharmacy', category: 'Health' });
    const kindOf = id => store.transactions.get(id).kind;
    assert.equal(kindOf('etf'), 'Contribution', 'a rule about something else changes no contribution');
    assert.equal(kindOf('old'), 'Contribution', 'the wrongly saved transfer is a contribution again');
    assert.equal(store.transactions.get('old').originalKind, undefined);
    assert.equal(kindOf('hand'), 'Contribution', 'a hand-chosen one is put right too');
    assert.equal(store.transactions.get('hand').categoryManual, true, 'and stays chosen by hand');
    assert.equal(store.transactions.get('shop').category, 'Health');
    categories.saveRules([]);
    assert.deepEqual([kindOf('etf'), kindOf('old')], ['Contribution', 'Contribution']);
  });
});

test('generic words work in any country, and Greek-lettered names meet Latin rules', async () => {
  const spend = description => categorize({ description, kind: 'Expense' });
  assert.equal(spend('SAMPLE TANKSTELLE'), 'Fuel');
  assert.equal(spend('SAMPLE SUPERMERCAT'), 'Groceries');
  assert.equal(spend('SAMPLE PARKHAUS'), 'Transport');
  assert.equal(spend('SAMPLE HOTEL'), 'Travel');
  assert.equal(spend('HELP.NETFLIX.COM'), 'Subscriptions');
  assert.equal(spend('ΜΕΤΡΟ ΔΟΚΙΜΗ'), 'Transport');
  assert.equal(spend('Sample unknown shop'), 'Uncategorized');
});

test('rules with conditions: direction, account and amount range, checked against history before saving', async () => {
  await withStore(store => {
    const tx = (id, amount, extra = {}) => ({
      id,
      accountId: 'cash',
      date: '2026-10-01',
      description: 'ONLINE PAY *TRANSFER',
      amount,
      kind: 'Expense',
      category: 'Uncategorized',
      externalId: id,
      ...extra,
    });
    store.transactions.replaceAll([
      tx('small', '9.99'),
      tx('big', '120.00'),
      tx('in', '50.00', { kind: 'Income', category: 'Other income' }),
      tx('card', '15.00', { accountId: 'card' }),
    ]);
    const categories = createCategorization(store);
    categories.apply();
    const rule = { text: 'online pay', category: 'Subscriptions', kind: 'Expense', accountId: 'cash', max: '20' };
    const preview = categories.previewRule(rule);
    assert.equal(preview.count, 1);
    assert.equal(preview.changes, 1);
    categories.saveRules([rule]);
    const byId = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t.category]));
    assert.deepEqual(byId(), {
      small: 'Subscriptions',
      big: 'Uncategorized',
      in: 'Other income',
      card: 'Uncategorized',
    });
    assert.deepEqual(categories.list().rules, [rule]);
    assert.throws(() => categories.saveRules([{ ...rule, kind: 'Sideways' }]), /money in, money out/);
    assert.throws(() => categories.saveRules([{ ...rule, min: '-5' }]), /positive numbers/);
    assert.throws(() => categories.saveRules([{ ...rule, min: '50', max: '20' }]), /larger than/);
    categories.saveRules([{ text: 'online pay', category: 'Subscriptions', kind: 'Expense', accountId: 'cash' }]);
    assert.equal(byId().big, 'Subscriptions');
    const narrowed = categories.previewRule({ ...rule });
    assert.equal(narrowed.changes, 1, 'the 120.00 payment would go back to Uncategorized');
    categories.saveRules([rule]);
    assert.equal(byId().big, 'Uncategorized');
    categories.saveRules([{ ...rule, rename: '  Music streaming ' }]);
    const rules = categories.list().rules;
    assert.equal(rules[0].rename, 'Music streaming');
    const all = Object.fromEntries(store.transactions.all().map(t => [t.id, t]));
    assert.equal(renamedBy(all.small, rules), 'Music streaming');
    assert.equal(renamedBy(all.big, rules), null);
    assert.throws(() => categories.saveRules([{ ...rule, rename: 'x'.repeat(61) }]), /60 characters/);
    categories.details({ id: 'small', tags: ['mine'] });
    categories.saveRules([{ ...rule, tag: ' Streaming ' }]);
    assert.equal(categories.list().rules[0].tag, 'Streaming');
    const tagged = () =>
      Object.fromEntries(store.transactions.all().map(t => [t.id, [t.tags ?? [], t.ruleTags ?? []]]));
    assert.deepEqual(tagged().small, [['mine'], ['Streaming']]);
    assert.deepEqual(tagged().big, [[], []], 'the 120.00 payment is outside the rule');
    assert.ok(categories.list().tags.includes('Streaming'));
    categories.details({ id: 'small', note: 'kept' });
    assert.deepEqual(tagged().small, [['mine'], ['Streaming']], 'editing a transaction keeps its rule tags');
    assert.throws(() => categories.saveRules([{ ...rule, tag: 'x'.repeat(41) }]), /40 characters/);
    categories.saveRules([rule]);
    assert.deepEqual(tagged().small, [['mine'], []], 'removing the tag from the rule removes it from the transactions');
    categories.saveRules([{ text: 'online pay', category: 'Shopping' }]);
    assert.deepEqual(byId(), { small: 'Shopping', big: 'Shopping', in: 'Shopping', card: 'Shopping' });
  });
});

test('money paid back for a purchase counts as less spending in its category, up to what it cost, and can be unlinked', async () => {
  await withStore(store => {
    const account = (id, currency) => ({
      id,
      name: id,
      institution: 'Example Bank',
      kind: 'Cash',
      currency,
      amount: '1000.00',
      asOf: '2026-10-31',
      fx: '1',
      fxDate: '2026-10-31',
    });
    const tx = (id, date, amount, kind, category, accountId = 'eur') => ({
      id,
      accountId,
      date,
      description: id.toUpperCase(),
      amount,
      kind,
      category,
      externalId: id,
    });
    store.save({ version: 1, demo: false, accounts: [account('eur', 'EUR'), account('usd', 'USD')], transactions: [] });
    store.transactions.replaceAll([
      tx('dinner', '2026-10-02', '100.00', 'Expense', 'Food & drink'),
      tx('later', '2026-10-20', '10.00', 'Expense', 'Shopping'),
      tx('dollars', '2026-10-01', '50.00', 'Expense', 'Travel', 'usd'),
      tx('anna', '2026-10-05', '30.00', 'Income', 'Payments to people'),
      tx('ben', '2026-10-06', '80.00', 'Income', 'Payments to people'),
    ]);
    const categories = createCategorization(store);
    // What Anna's money could pay back: purchases before it, in its currency.
    const options = categories.payBackOptions({ id: 'anna' });
    assert.deepEqual(
      options.items.map(item => item.id),
      ['dinner'],
    );
    assert.equal(options.linked, null);
    categories.payBack({ id: 'anna', purchaseId: 'dinner' });
    const anna = store.transactions.get('anna');
    assert.deepEqual([anna.refundOf, anna.category], ['dinner', 'Food & drink']);
    const month = metrics(
      { ...store.accounts(), transactions: store.transactions.all() },
      { start: '2026-10-01', end: '2026-10-31' },
      { currency: 'EUR', rates: { EUR: '1', USD: '1' } },
    );
    assert.equal(month.income, 80, 'Anna’s money is no longer income');
    assert.equal(
      month.categories.find(c => c.name === 'Food & drink').value,
      70,
      'the dinner cost 70 after being paid back',
    );
    assert.equal(categories.payBackOptions({ id: 'ben' }).items[0].paidBack, '30.00');
    assert.throws(() => categories.payBack({ id: 'ben', purchaseId: 'dinner' }), /more than the purchase cost/);
    assert.throws(() => categories.payBack({ id: 'anna', purchaseId: 'later' }), /made before it came in/);
    assert.throws(() => categories.payBack({ id: 'anna', purchaseId: 'dollars' }), /same currency/);
    assert.throws(() => categories.payBack({ id: 'dinner', purchaseId: 'later' }), /Only money in/);
    assert.equal(categories.payBackOptions({ id: 'anna' }).linked.id, 'dinner');
    categories.unpayBack({ id: 'anna' });
    const back = store.transactions.get('anna');
    assert.deepEqual([back.refundOf, back.category, back.categoryManual], [undefined, 'Payments to people', undefined]);
  });
});

test('a rule preview says how much money it moves between categories over the last year, at your share', async () => {
  await withStore(store => {
    const account = (id, currency, extra = {}) => ({
      id,
      name: id,
      institution: 'Sample Bank',
      kind: 'Cash',
      currency,
      amount: '0.00',
      fx: '1',
      asOf: '2026-12-01',
      fxDate: '2026-12-01',
      ...extra,
    });
    const tx = (id, accountId, amount, date, extra = {}) => ({
      id,
      accountId,
      date,
      description: 'SAMPLE CAFE',
      amount,
      kind: 'Expense',
      category: 'Uncategorized',
      externalId: id,
      ...extra,
    });
    store.save({
      version: 1,
      demo: false,
      accounts: [account('eur', 'EUR'), account('half', 'EUR', { share: 50 }), account('usd', 'USD')],
      transactions: [],
    });
    store.transactions.replaceAll([
      tx('a', 'eur', '10.00', '2026-11-01'),
      tx('b', 'half', '20.00', '2026-11-02'),
      tx('old', 'eur', '99.00', '2025-01-01'),
      tx('dollars', 'usd', '5.00', '2026-11-03'),
      tx('groceries', 'eur', '7.00', '2026-11-04', { category: 'Groceries', sourceCategory: 'Groceries' }),
    ]);
    const categories = createCategorization(store);
    categories.apply();
    const preview = categories.previewRule(
      { text: 'sample cafe', category: 'Shopping' },
      { currency: 'EUR', rates: null, today: '2026-12-01' },
    );
    assert.equal(preview.changes, 5);
    assert.deepEqual(preview.moves, [
      { from: 'Food & drink', to: 'Shopping', count: 3, amount: '25.00' },
      { from: 'Groceries', to: 'Shopping', count: 1, amount: '7.00' },
    ]);
    assert.equal(preview.unconverted, 0);
    const pounds = categories.previewRule(
      { text: 'sample cafe', category: 'Shopping' },
      { currency: 'GBP', rates: null, today: '2026-12-01' },
    );
    assert.deepEqual(pounds.moves, []);
    assert.equal(pounds.unconverted, 4, 'payments no rate converts are counted apart, never as zero');
    assert.equal(preview.since, '2025-12-01');
  });
});

test('a shop named like a pot, a top-up or a broker stays spending', () => {
  const lines = [
    ['VODAFONE TOP UP', undefined, 'Utilities'],
    ['The Vault Bar', '5813', 'Food & drink'],
    ['Pocket Cafe', '5814', 'Food & drink'],
    ['Oyster top-up TfL', '4111', 'Transport'],
    ['Coinbase Card *QORVEX', '5411', 'Groceries'],
    ['Fidelity Bank mortgage payment', undefined, 'Housing'],
    ['The Vault', undefined, 'Uncategorized'],
    ['Top-Up by *1234', undefined, 'Internal transfer'],
    ['Top-up', undefined, 'Internal transfer'],
    ['To pocket EUR Holidays', undefined, 'Internal transfer'],
    ['Transfer to eToro', undefined, 'Investing'],
  ];
  for (const [description, mcc, category] of lines) {
    assert.equal(categorize({ description, mcc, kind: 'Expense', amount: '10.00' }), category, description);
  }
});

test('undoing a member’s sorting puts the category back and keeps what was edited since', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [
        {
          id: 'own',
          name: 'Own',
          institution: 'Example Bank',
          kind: 'Cash',
          currency: 'EUR',
          amount: '100.00',
          asOf: '2026-10-01',
          fx: '1',
          fxDate: '2026-10-01',
          owners: { sam: 100 },
        },
      ],
      transactions: ['1', '2'].map(id => ({
        id,
        accountId: 'own',
        date: '2026-10-01',
        description: `EXAMPLE CORNER ${id}`,
        amount: '10.00',
        kind: 'Expense',
        category: 'Uncategorized',
        externalId: id,
      })),
    });
    const categories = createCategorization(store);
    asViewer({ id: 'sam', role: 'member', mode: 'me' }, () => {
      const { token, ids } = categories.rule({ match: 'example corner', category: 'Internal transfer' });
      assert.deepEqual([ids.length, store.transactions.get('1').kind], [2, 'Transfer']);
      categories.details({ id: '1', note: 'Keep this receipt', tags: ['work'] });
      const undone = categories.unrule({ match: 'example corner', category: 'Internal transfer', token });
      assert.deepEqual(undone, { updated: 2, changed: 0 });
    });
    const row = store.transactions.get('1');
    assert.deepEqual([row.note, row.tags], ['Keep this receipt', ['work']]);
    assert.deepEqual([row.kind, row.category, row.originalKind], ['Expense', 'Uncategorized', undefined]);
    assert.equal(row.categoryManual, undefined);
  });
});

test('a match that can’t be saved changes nothing, for the admin and a member', async () => {
  await withStore(store => {
    const [account] = store.accounts().accounts;
    store.save({
      ...store.get(),
      demo: false,
      accounts: [{ ...account, owners: { admin: 50, sam: 50 } }],
      transactions: [],
    });
    const categories = createCategorization(store);
    const splits = [
      { category: 'Groceries', amount: '6.00' },
      { category: 'Transport', amount: '4.00' },
    ];
    store.transactions.replaceAll([
      {
        id: 'p',
        accountId: store.accounts().accounts[0].id,
        date: '2026-10-01',
        description: 'EXAMPLE',
        amount: '10.00',
        kind: 'Expense',
        category: 'Groceries',
        categoryManual: true,
        splits,
      },
    ]);
    const before = store.transactions.get('p');
    const rules = categories.rules();
    for (const viewer of [
      null,
      { id: 'admin', role: 'admin', mode: 'all' },
      { id: 'sam', role: 'member', mode: 'me' },
    ]) {
      for (const match of ['x', 'x'.repeat(81)]) {
        const set = () => categories.set({ id: 'p', category: 'Housing', match });
        assert.throws(() => (viewer ? asViewer(viewer, set) : set()), /3–80 characters/);
        assert.deepEqual(store.transactions.get('p'), before);
        assert.deepEqual(categories.rules(), rules);
      }
    }
  });
});
