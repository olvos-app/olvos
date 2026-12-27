// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A card whose bank sends purchases as money in: its synced rows are read the other way round, past ones too, and an
// undo reads them back.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchText, readableName } from '../../../server/cashflow/merchants.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { cardName, direction, kindFor, reorient, runsReversed } from '../../../server/sources/cardrows.mjs';
import { renamedRows } from '../../../server/sources/sourceapply.mjs';
import { validateWorkspace } from '../../../shared/core/domain.mjs';
import { client } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const card = (extra = {}) => ({
  id: 'card',
  name: 'Sample Card',
  institution: 'Sample Bank',
  kind: 'Debt',
  currency: 'EUR',
  amount: '400.00',
  asOf: '2026-11-20',
  fx: '1',
  fxDate: '2026-11-20',
  source: {
    providerId: 'enablebanking',
    connectionId: 'conn',
    externalAccountId: 'ext',
    asOf: '2026-11-20T08:00:00.000Z',
  },
  ...extra,
});
const synced = (id, signed, description, extra = {}) => {
  const out = signed.startsWith('-');
  return {
    id,
    accountId: 'card',
    date: '2026-11-10',
    description,
    amount: out ? signed.slice(1) : signed,
    // As the rows were read before the mark: money in on a card is a repayment, money out is spending.
    kind: out ? 'Expense' : 'Transfer',
    category: out ? 'Uncategorized' : 'Card repayment',
    externalId: id,
    sourceEvidence: { externalId: id, date: '2026-11-10', dateBasis: 'booking', amount: signed, currency: 'EUR' },
    ...extra,
  };
};

test('the sign is read the other way round only on a card marked so', () => {
  assert.equal(runsReversed(card()), false);
  assert.equal(runsReversed(card({ purchasesAsCredits: true })), true);
  assert.equal(runsReversed({ kind: 'Cash', purchasesAsCredits: true }), false);
  assert.deepEqual(direction('12.50', card()), { out: false, amount: '12.50' });
  assert.deepEqual(direction('12.50', card({ purchasesAsCredits: true })), { out: true, amount: '12.50' });
  assert.deepEqual(direction('-300.00', card({ purchasesAsCredits: true })), { out: false, amount: '300.00' });
  assert.equal(kindFor(false, card()), 'Transfer');
  assert.equal(kindFor(false, { kind: 'Cash' }), 'Income');
  assert.equal(kindFor(true, card()), 'Expense');
});

test('reading again changes only rows whose direction changes, and keeps a category chosen by hand', () => {
  const marked = card({ purchasesAsCredits: true });
  const rows = [
    synced('p1', '12.00', 'SAMPLE SHOP', { sourceCategory: 'Card repayment' }),
    synced('p2', '30.00', 'SAMPLE CAFE', { category: 'Food & drink', categoryManual: true }),
    synced('p3', '50.00', 'TO SAVINGS', { category: 'Internal transfer', categoryManual: true }),
    synced('r1', '-300.00', 'PAYMENT THANK YOU'),
    { ...synced('x1', '5.00', 'OTHER ACCOUNT'), accountId: 'other' },
    { ...synced('m1', '9.00', 'TYPED BY HAND'), sourceEvidence: undefined },
  ];
  const changed = Object.fromEntries(reorient(rows, marked).map(t => [t.id, t]));
  assert.deepEqual(Object.keys(changed).sort(), ['p1', 'p2', 'p3', 'r1']);
  assert.equal(changed.p1.kind, 'Expense');
  assert.equal(changed.p1.category, 'Uncategorized');
  assert.equal(
    'sourceCategory' in changed.p1,
    false,
    'the old kind’s source category goes, for categorisation to redo',
  );
  assert.equal(changed.p2.kind, 'Expense');
  assert.equal(changed.p2.category, 'Food & drink');
  assert.equal(changed.p3.kind, 'Transfer');
  assert.equal(changed.p3.originalKind, 'Expense');
  assert.equal(changed.r1.kind, 'Transfer');
  assert.equal(changed.r1.category, 'Card repayment');
  assert.equal(changed.r1.amount, '300.00');
  const after = rows.map(t => changed[t.id] ?? t);
  assert.deepEqual(reorient(after, marked), []);
});

test('rows from a statement file, a category the source sent and splits are handled as what they are', () => {
  const marked = card({ purchasesAsCredits: true });
  const rows = [
    // From a statement: the importer settled the direction, so the mark leaves it.
    synced('f1', '-12.00', 'FILE PURCHASE', {
      sourceEvidence: {
        externalId: 'f1',
        date: '2026-11-10',
        dateBasis: 'booking',
        amount: '-12.00',
        currency: 'EUR',
        origin: 'file',
      },
    }),
    synced('s1', '20.00', 'SAMPLE GROCER', { category: 'Groceries', sourceCategory: 'Groceries' }),
    // A repayment someone split: as a transfer it has no spending to share.
    synced('r1', '-300.00', 'CARD PAYMENT', {
      categoryManual: true,
      category: 'Bills',
      splits: [
        { category: 'Bills', amount: '200.00' },
        { category: 'Shopping', amount: '100.00' },
      ],
    }),
  ];
  const changed = Object.fromEntries(reorient(rows, marked).map(t => [t.id, t]));
  assert.deepEqual(Object.keys(changed).sort(), ['r1', 's1']);
  assert.equal(changed.s1.kind, 'Expense');
  assert.equal(changed.s1.category, 'Groceries');
  assert.equal(changed.s1.sourceCategory, 'Groceries');
  assert.equal(changed.r1.kind, 'Transfer');
  assert.equal('splits' in changed.r1, false);
});

test('marking a card reads its past rows again and categorises them; an undo reads them back', async () => {
  await withStore(async store => {
    store.save({
      version: 1,
      demo: false,
      accounts: [card()],
      transactions: [synced('p1', '12.00', 'NORVIK STREAM'), synced('r1', '-300.00', 'CARD PAYMENT')],
    });
    const call = client(createHandler(store));
    const send = async path => {
      const [was] = store.accounts().accounts;
      const body =
        path === '/api/workspace/change'
          ? { demo: false, change: [{ was, now: { ...was, purchasesAsCredits: true } }] }
          : undefined;
      const result = await call(path, { body, host: '127.0.0.1:5173', ip: '127.0.0.1' });
      assert.equal(result.status, 200, JSON.stringify(result.json));
      return result.json;
    };
    const rows = () => Object.fromEntries(store.transactions.all().map(t => [t.id, t]));
    const saved = await send('/api/workspace/change');
    assert.equal(rows().p1.kind, 'Expense');
    assert.notEqual(rows().p1.category, 'Card repayment');
    assert.equal(rows().p1.sourceEvidence.amount, '12.00', 'the bank’s own sign is kept');
    assert.equal(rows().r1.kind, 'Transfer');
    assert.equal(rows().r1.category, 'Card repayment');
    const undone = await call('/api/workspace/undo', {
      body: { token: saved.undoToken },
      host: '127.0.0.1:5173',
      ip: '127.0.0.1',
    });
    assert.equal(undone.status, 200, JSON.stringify(undone.json));
    assert.equal(store.accounts().accounts[0].purchasesAsCredits, undefined);
    assert.equal(rows().p1.kind, 'Transfer');
    assert.equal(rows().p1.category, 'Card repayment');
    assert.equal(rows().r1.kind, 'Expense');
  });
});

test('only a card can be marked as sending purchases as money in', async () => {
  const w = account => ({ version: 1, demo: false, accounts: [account], transactions: [] });
  assert.doesNotThrow(() => validateWorkspace(w(card({ purchasesAsCredits: true }))));
  assert.throws(() => validateWorkspace(w(card({ kind: 'Cash', purchasesAsCredits: true }))), /Only a card/);
  assert.throws(() => validateWorkspace(w(card({ purchasesAsCredits: false }))), /Only a card/);
});

test('a card turned into another kind of account keeps its rows as they are', async () => {
  await withStore(store => {
    const marked = card({ purchasesAsCredits: true, source: undefined });
    const purchase = { ...synced('p1', '12.00', 'SAMPLE SHOP'), kind: 'Expense', category: 'Shopping' };
    store.save({ version: 1, demo: false, accounts: [marked], transactions: [purchase] });
    const { purchasesAsCredits, ...rest } = marked;
    assert.equal(purchasesAsCredits, true);
    store.saveAccounts({ ...store.accounts(), accounts: [{ ...rest, kind: 'Cash' }] });
    const [row] = store.transactions.all();
    assert.equal(row.kind, 'Expense');
    assert.equal(row.category, 'Shopping');
  });
});

test('a card row its bank sends without a name is named by what it is, and takes a real name when one comes', () => {
  assert.equal(cardName('Bank transaction', 'Expense', card()), 'Card purchase');
  assert.equal(cardName('Bank transaction', 'Transfer', card()), 'Card repayment');
  assert.equal(cardName('Bank transaction', 'Expense', card({ kind: 'Cash' })), 'Bank transaction');
  assert.equal(cardName('SAMPLE SHOP', 'Expense', card()), 'SAMPLE SHOP');
  const [flipped] = reorient([synced('r1', '25.00', 'Card repayment')], card({ purchasesAsCredits: true }));
  assert.equal(flipped.kind, 'Expense');
  assert.equal(flipped.description, 'Card purchase');
  const kept = [
    { id: 'k1', externalId: 'e1', description: 'Bank transaction', kind: 'Expense', bankFields: [] },
    { id: 'k2', externalId: 'e2', description: 'Card purchase', kind: 'Expense', bankFields: [] },
    { id: 'k3', externalId: 'e3', description: 'Card purchase', kind: 'Expense', bankFields: [] },
    { id: 'k4', externalId: 'e4', description: 'Bank transaction', kind: 'Transfer', bankFields: [] },
  ];
  const fetched = [
    { externalId: 'e1', description: 'Card purchase', bankFields: [] },
    { externalId: 'e2', description: 'SAMPLE CAFE' },
    { externalId: 'e3', description: 'Card purchase', bankFields: [] },
    { externalId: 'e4', description: 'Card purchase', bankFields: [] },
  ];
  const changed = Object.fromEntries(renamedRows(kept, fetched, card()).map(r => [r.id, r.description]));
  assert.deepEqual(changed, { k1: 'Card purchase', k2: 'SAMPLE CAFE', k4: 'Card repayment' });
  // These names say the bank sent none: shown as they are, never a merchant to group or match by.
  for (const description of ['Bank transaction', 'Card purchase', 'Card repayment']) {
    assert.equal(readableName({ description }), null);
    assert.equal(matchText({ description }), null);
  }
});
