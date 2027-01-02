// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Payments added by hand and receipts read into a draft: only accounts no connection feeds, checked amounts and dates;
// a photo goes to the provider only after a yes for it, is a real image, and nothing of it is kept.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createAssistant } from '../../../server/assistant/assistant.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { createReceipts, parseReceipt, readImage, RECEIPTS_KEY } from '../../../server/cashflow/receipts.mjs';
import { createHandEntry } from '../../../server/sources/handentry.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

const cash = {
  id: 'wallet',
  name: 'Wallet',
  institution: 'Cash',
  kind: 'Cash',
  currency: 'EUR',
  amount: '80.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
};
const synced = {
  ...cash,
  id: 'bank',
  name: 'Bank',
  source: { providerId: 'example', connectionId: 'conn-1', externalAccountId: 'acc-1', asOf: '2026-03-01T09:00:00Z' },
};
const yen = { ...cash, id: 'yen', name: 'Yen wallet', currency: 'JPY', amount: '8000', fx: '0.0062' };
const hidden = { ...cash, id: 'old', name: 'Old wallet', status: 'hidden' };
const card = { ...cash, id: 'card', name: 'Store card', kind: 'Debt', amount: '40.00' };

async function withStore(run) {
  await inStore(async store => {
    store.save({ ...emptyWorkspace(), accounts: [cash, synced, yen, hidden, card] });
    await run(store);
  });
}
const today = () => '2026-03-20';
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]).toString('base64');

test('a payment by hand: only accounts no connection feeds, a checked amount and day, kept with its evidence', () =>
  withStore(async store => {
    const hand = createHandEntry(store, createCategorization(store), { today });
    assert.deepEqual(
      hand.accounts().map(a => a.id),
      ['wallet', 'yen', 'card'],
      'not a synced account, not a hidden one',
    );
    const base = { accountId: 'wallet', date: '2026-03-19', amount: '12.50', description: 'Market stall' };
    for (const [change, message] of [
      [{ accountId: 'bank' }, /keep by hand/],
      [{ accountId: 'old' }, /keep by hand/],
      [{ date: '2026-03-22' }, /day it was paid/],
      [{ date: '2026-02-30' }, /day it was paid/],
      [{ date: '2016-03-19' }, /day it was paid/],
      [{ amount: '12.505' }, /at most 2 decimals/],
      [{ amount: '0' }, /above 0/],
      [{ amount: '-4' }, /at most 2 decimals|above 0/],
      [{ description: ' ' }, /what it was for/],
    ]) {
      assert.throws(() => hand.add({ ...base, ...change }), message, JSON.stringify(change));
    }
    assert.throws(() => hand.add({ ...base, accountId: 'yen', amount: '1200.5' }), /in JPY, with at most 0 decimals/);
    const first = hand.add({ ...base, category: 'Groceries', note: ' paid in coins ' });
    assert.equal(first.alike, 0);
    const second = hand.add({ ...base, category: 'Not a category' });
    assert.equal(second.alike, 1, 'the same day and amount is said, and both are kept');
    const rows = store.transactions.all();
    assert.equal(rows.length, 2);
    const kept = rows.find(t => t.id === first.id);
    assert.equal(kept.amount, '12.50');
    assert.equal(kept.kind, 'Expense');
    assert.equal(kept.category, 'Groceries');
    assert.equal(kept.note, 'paid in coins');
    assert.equal(rows.find(t => t.id === second.id).category, 'Uncategorized');
    assert.equal(store.accounts().accounts.find(a => a.id === 'wallet').amount, '80.00', 'the balance stays as set');
    // Money into a card is a repayment, never income.
    const repaid = hand.add({ ...base, accountId: 'card', kind: 'Income', description: 'Paid the store card' });
    const row = store.transactions.all().find(t => t.id === repaid.id);
    assert.equal(row.kind, 'Transfer');
  }));

test('a payment by hand is corrected or deleted with its evidence, keeping what was said about it', () =>
  withStore(async store => {
    const categories = createCategorization(store);
    const hand = createHandEntry(store, categories, { today });
    const base = { accountId: 'wallet', date: '2026-03-19', amount: '12.50', description: 'Market stall' };
    const { id } = hand.add({ ...base, category: 'Groceries', note: 'coins' });
    categories.details({ id, tags: ['trip'] });
    hand.change({ ...base, id, date: '2026-03-18', amount: '15', kind: 'Expense', description: 'Market' });
    const { addedAt, ...kept } = store.transactions.get(id);
    assert.ok(addedAt, 'still the payment added then');
    assert.deepEqual(
      [kept.date, kept.amount, kept.description, kept.category, kept.note, kept.tags, kept.sourceEvidence.amount],
      ['2026-03-18', '15.00', 'Market', 'Groceries', 'coins', ['trip'], '-15.00'],
    );
    assert.equal(
      store.transactions.inRange({ from: '2026-03-18', to: '2026-03-18' }).length,
      1,
      'found on its new day',
    );
    // Another account, and money in: a new kind, sorted anew.
    hand.change({ ...base, id, accountId: 'yen', amount: '1200', kind: 'Income' });
    const moved = store.transactions.get(id);
    assert.deepEqual([moved.accountId, moved.amount, moved.kind, moved.note], ['yen', '1200', 'Income', 'coins']);
    assert.equal(store.transactions.forAccount('wallet').length, 0);
    const ledger = () => store.history.list().flatMap(a => store.history.records(a.id, 'ledger'));
    assert.deepEqual(
      ledger().map(r => [r.record.amount, r.record.currency]),
      [['1200', 'JPY']],
    );
    for (const change of [{ amount: '0' }, { date: '2026-02-30' }, { accountId: 'bank' }, { description: '' }]) {
      assert.throws(() => hand.change({ ...base, id, ...change }));
    }
    assert.equal(store.transactions.get(id).amount, '1200', 'a refused change leaves it as it was');
    hand.remove({ id });
    assert.equal(store.transactions.count(), 0);
    assert.equal(ledger().length, 0);
    assert.throws(() => hand.remove({ id }), /not found/);
    assert.equal(store.accounts().accounts.find(a => a.id === 'wallet').amount, '80.00', 'the balance stays as set');
  }));

test('a payment matched, split or brought by a source isn’t changed under what hangs on it', () =>
  withStore(async store => {
    const categories = createCategorization(store);
    const hand = createHandEntry(store, categories, { today });
    const base = { accountId: 'wallet', date: '2026-03-18', amount: '40', description: 'Dinner', kind: 'Expense' };
    const { id } = hand.add(base);
    const back = hand.add({ ...base, date: '2026-03-19', amount: '20', kind: 'Income', description: 'From Alex' }).id;
    categories.payBack({ id: back, purchaseId: id });
    for (const one of [id, back]) {
      assert.throws(() => hand.remove({ id: one }), /matched with another/);
      assert.throws(() => hand.change({ ...base, id: one, amount: '5' }), /matched with another/);
    }
    hand.change({ ...base, id, description: 'Dinner out' });
    assert.equal(store.transactions.get(id).description, 'Dinner out', 'its words can still be corrected');
    // Moved between own accounts, the money back still goes with it.
    categories.set({ id, category: 'Internal transfer' });
    assert.equal(store.transactions.get(back).refundWas, id);
    assert.throws(() => hand.remove({ id }), /matched with another/);
    // Nor the money back, which would return as more than the purchase cost once the purchase counts again.
    assert.throws(
      () => hand.change({ ...base, id: back, date: '2026-03-19', kind: 'Income', amount: '300' }),
      /matched with another/,
    );
    assert.throws(() => hand.remove({ id: back }), /matched with another/);
    categories.set({ id, category: 'Groceries' });
    categories.unpayBack({ id: back });
    categories.details({
      id,
      splits: [
        { category: 'Groceries', amount: '30' },
        { category: 'Travel', amount: '10' },
      ],
    });
    assert.throws(() => hand.change({ ...base, id, amount: '50' }), /split/);
    store.transactions.insert([{ ...base, id: 'synced', accountId: 'bank', category: 'Groceries' }]);
    assert.throws(() => hand.remove({ id: 'synced' }), /added by hand/);
    assert.throws(() => hand.change({ ...base, id: 'synced' }), /added by hand/);
    // Someone who doesn't see the account doesn't reach its payments.
    store.save({ ...store.getAll(), accounts: store.getAll().accounts.map(a => ({ ...a, owners: { other: 1 } })) });
    assert.throws(() => asViewer({ id: 'member', role: 'member' }, () => hand.remove({ id: back })), /not found/);
  }));

test('a category chosen in the form stays, whatever the rules say of its words', () =>
  withStore(async store => {
    const categories = createCategorization(store);
    categories.saveRules([{ text: 'market', category: 'Travel' }]);
    const hand = createHandEntry(store, categories, { today });
    const base = {
      accountId: 'wallet',
      date: '2026-03-18',
      amount: '25',
      kind: 'Expense',
      description: 'Market stall',
    };
    const chosen = hand.add({ ...base, category: 'Groceries' }).id;
    const sorted = hand.add(base).id;
    const of = id => store.transactions.get(id).category;
    assert.deepEqual([of(chosen), of(sorted)], ['Groceries', 'Travel']);
    hand.change({ ...base, id: chosen, description: 'Market stall, Saturday' });
    categories.apply();
    assert.equal(of(chosen), 'Groceries');
  }));

test('the sample workspace takes no payments by hand', () =>
  withStore(async store => {
    store.save({ ...emptyWorkspace(), demo: true, accounts: [cash] });
    const hand = createHandEntry(store, createCategorization(store), { today });
    assert.throws(
      () => hand.add({ accountId: 'wallet', date: '2026-03-19', amount: '1', description: 'x' }),
      /sample workspace/,
    );
  }));

test('a photo is a real JPEG, PNG or WebP of at most 5 MB, whatever it says it is', () => {
  assert.equal(readImage({ image: jpeg }).mediaType, 'image/jpeg');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(40)]).toString('base64');
  assert.equal(readImage({ image: png }).mediaType, 'image/png');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]).toString(
    'base64',
  );
  assert.equal(readImage({ image: webp }).mediaType, 'image/webp');
  assert.throws(() => readImage({ image: Buffer.from('<svg onload=alert(1)>').toString('base64') }), /JPEG, PNG/);
  assert.throws(() => readImage({ image: 'not base64!' }), /photo of up to 5 MB/);
  assert.throws(() => readImage({}), /photo of up to 5 MB/);
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(5 * 1024 * 1024)]).toString('base64');
  assert.throws(() => readImage({ image: big }), /up to 5 MB/);
});

test('an answer becomes a draft of only what reads cleanly', () => {
  assert.deepEqual(
    parseReceipt(
      'Here you go: {"merchant":" Corner\\nShop ","date":"2026-03-18","total":"23,40","currency":"eur"}',
      '2026-03-20',
    ),
    { merchant: 'Corner Shop', date: '2026-03-18', total: '23.40', currency: 'EUR' },
  );
  assert.deepEqual(
    parseReceipt('{"merchant":"A","date":"2026-04-30","total":"1.234,50","currency":"XYZ"}', '2026-03-20'),
    {
      merchant: 'A',
      date: null,
      total: null,
      currency: null,
    },
  );
  assert.equal(parseReceipt('{"total":"1200.5","currency":"JPY"}').total, null, 'more decimals than the currency');
  assert.equal(parseReceipt('{"total":1200,"currency":"JPY"}').total, '1200');
  assert.equal(parseReceipt('{"total":"-5"}').total, null);
  assert.equal(parseReceipt('{"date":"2001-01-01"}', '2026-03-20').date, null, 'older than ten years');
  assert.deepEqual(parseReceipt('no json at all'), { merchant: null, date: null, total: null, currency: null });
  assert.deepEqual(parseReceipt('[1,2]'), { merchant: null, date: null, total: null, currency: null });
});

test('a photo goes only after a yes for this provider, a change of model needs a new one, and a day has a limit', () =>
  withStore(async store => {
    let to = { id: 'anthropic', name: 'Anthropic', base: null, model: 'm1', host: 'api.anthropic.com', local: false };
    const sent = [];
    const assistant = {
      destination: () => to,
      complete: async options => {
        if (!options.allowed()) return null;
        sent.push(options);
        return '{"merchant":"Corner Shop","date":"2026-03-18","total":"23.40","currency":"EUR"}';
      },
    };
    const receipts = createReceipts(store, { assistant, today });
    await assert.rejects(receipts.read({ image: jpeg }), /Allow reading receipts/);
    assert.equal(sent.length, 0);
    const { provider } = receipts.status();
    assert.throws(() => receipts.setEnabled(true, 'something else'), /provider changed/);
    assert.equal(receipts.setEnabled(true, provider.key).enabled, true);
    const draft = await receipts.read({ image: jpeg });
    assert.deepEqual(draft, { merchant: 'Corner Shop', date: '2026-03-18', total: '23.40', currency: 'EUR' });
    assert.equal(sent[0].image.mediaType, 'image/jpeg');
    // Nothing of the photo is kept: only the yes and the day's count.
    assert.ok(!JSON.stringify(store.cache.get(RECEIPTS_KEY)).includes(jpeg.slice(0, 20)));
    // Another model is another place: the yes no longer holds.
    to = { ...to, model: 'm2' };
    assert.equal(receipts.status().enabled, false);
    await assert.rejects(receipts.read({ image: jpeg }), /Allow reading receipts/);
    to = { ...to, model: 'm1' };
    assert.equal(receipts.status().left, 39);
    store.cache.put(RECEIPTS_KEY, { ...store.cache.get(RECEIPTS_KEY), count: 40 });
    await assert.rejects(receipts.read({ image: jpeg }), /At most 40 receipts a day/);
    assert.equal(receipts.setEnabled(false).enabled, false);
  }));

test('a restore turns the yes off for everyone in the household', () =>
  withStore(async store => {
    const to = { id: 'ollama', name: 'Ollama', base: 'http://127.0.0.1:11434/v1', model: 'm', host: null, local: true };
    const restored = [];
    store.onRestore = fn => restored.push(fn);
    const receipts = createReceipts(store, { assistant: { destination: () => to }, today });
    const key = receipts.status().provider.key;
    const member = { id: 'sam', role: 'member' };
    asViewer(member, () => receipts.setEnabled(true, key));
    receipts.setEnabled(true, key);
    assert.equal(
      asViewer(member, () => receipts.status().enabled),
      true,
    );
    assert.equal(receipts.status().enabled, true);
    for (const fn of restored) fn();
    assert.equal(
      asViewer(member, () => receipts.status().enabled),
      false,
    );
    assert.equal(receipts.status().enabled, false);
  }));

test('a request stays with the provider it started with: switching provider before the retry stops it, yes or not', () =>
  withStore(async store => {
    const sent = [];
    let failures = 1;
    let attempt = () => {};
    const assistant = createAssistant(store, {
      anthropic: () => ({
        messages: {
          create: async params => {
            sent.push(['anthropic', params.messages[0].content.map?.(part => part.type) ?? 'text']);
            attempt();
            if (failures-- > 0) throw Object.assign(new Error('Overloaded'), { status: 529 });
            return { content: [{ type: 'text', text: '{}' }] };
          },
        },
      }),
      fetchImpl: async () => {
        sent.push(['compatible']);
        return Response.json({ choices: [{ message: { content: '{}' } }] });
      },
    });
    assistant.configure({ id: 'anthropic', key: 'sk-ant-synthetic', active: true });
    // Between the first attempt and its retry, another provider becomes the one in use, and it is allowed.
    attempt = () => assistant.configure({ id: 'ollama', model: 'llama3.2', active: true });
    const image = readImage({ image: jpeg });
    assert.equal(await assistant.complete({ system: 's', user: 'u', image, allowed: () => true }), null);
    assert.deepEqual(sent, [['anthropic', ['image', 'text']]], 'one send, to the provider it started with; no retry');
  }));
