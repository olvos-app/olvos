// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The questions Olvos asks: which need an answer now, and dismissing or snoozing them per person.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { createRecurring } from '../../../server/cashflow/recurring.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createLots } from '../../../server/investments/lots.mjs';
import { createDataHealth } from '../../../server/operations/datahealth.mjs';
import { createInbox, INBOX_KEY, validateInboxState } from '../../../server/operations/inbox.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const account = {
  id: 'a',
  name: 'Synthetic bank',
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '100.00',
  asOf: '2026-01-01',
  fx: '1',
  fxDate: '2026-01-01',
};
const recent = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
const row = (id, extra = {}) => ({
  id,
  accountId: 'a',
  date: recent,
  description: `Shop ${id}`,
  amount: '20.00',
  kind: 'Expense',
  category: 'Uncategorized',
  ...extra,
});
const withRates = { latest: async () => ({ rates: { EUR: 1, USD: 1.1 } }) };
const noRates = { latest: async () => Promise.reject(Error('offline')) };

async function withInbox(
  run,
  { accounts = [account], transactions = [], fx = withRates, beneficiaries = null, agreement = null } = {},
) {
  await withStore(async store => {
    let day = new Date().toISOString().slice(0, 10);
    store.save({ ...emptyWorkspace(), accounts, transactions });
    const categories = createCategorization(store);
    const dataHealth = createDataHealth(store, {
      categories,
      analytics: createAnalytics(store),
      lots: createLots(store),
      fx,
    });
    const inbox = createInbox(store, {
      categories,
      dataHealth,
      fx,
      recurring: createRecurring(store),
      beneficiaries,
      agreement,
      today: () => day,
    });
    await run({ store, inbox, setDay: next => (day = next), day: () => day });
  });
}

test('an empty workspace says it cannot check, rather than that nothing needs you', () =>
  withInbox(
    async ({ inbox }) => {
      const answer = await inbox.list();
      assert.deepEqual(answer.items, []);
      assert.equal(answer.count, 0);
      assert.deepEqual(
        answer.unknown.map(u => u.key),
        ['nothingConnected', 'rates'],
      );
    },
    { accounts: [], fx: noRates },
  ));

test('recent uncategorised payments are one question that touches spending, and needs you now', () =>
  withInbox(
    async ({ inbox }) => {
      const answer = await inbox.list();
      const item = answer.items.find(i => i.key === 'uncategorized');
      assert.ok(item);
      assert.equal(item.group, 'transactions');
      assert.deepEqual(item.params, { count: 2 });
      assert.deepEqual(item.figures, ['moneyOut']);
      assert.equal(item.route, '#/cash-flow?review=sort');
      assert.equal(item.wait, false);
      assert.equal(answer.count, answer.items.filter(i => !i.wait).length);
      assert.deepEqual(answer.unknown, []);
    },
    { transactions: [row('one'), row('two')] },
  ));

test('an old uncategorised backlog can wait', () =>
  withInbox(
    async ({ inbox }) => {
      const item = (await inbox.list()).items.find(i => i.key === 'uncategorized');
      assert.equal(item.wait, true);
    },
    { transactions: [row('old', { date: '2020-01-01' })] },
  ));

test('a dismissed question stays away until its rows change', () =>
  withInbox(
    async ({ store, inbox }) => {
      const first = (await inbox.list()).items.find(i => i.key === 'uncategorized');
      await inbox.respond({ id: first.id, mode: 'dismiss' });
      const after = await inbox.list();
      assert.equal(
        after.items.find(i => i.key === 'uncategorized'),
        undefined,
      );
      assert.equal(after.hidden, 1);
      store.transactions.insert([row('two')], { fresh: true });
      const changed = (await inbox.list()).items.find(i => i.key === 'uncategorized');
      assert.ok(changed, 'a new row makes it a new question');
      assert.notEqual(changed.id, first.id);
      assert.deepEqual(store.cache.get(INBOX_KEY).responses, [], 'the old response is dropped once it is stale');
    },
    { transactions: [row('one')] },
  ));

test('a snoozed question comes back on its date, and restore brings it back at once', () =>
  withInbox(
    async ({ inbox, setDay, day }) => {
      const start = day();
      const item = (await inbox.list()).items.find(i => i.key === 'uncategorized');
      const open = async () => (await inbox.list()).items.filter(i => i.key === 'uncategorized').length;
      await inbox.respond({ id: item.id, mode: 'snooze', days: 3 });
      assert.equal(await open(), 0);
      const back = new Date(`${start}T00:00:00Z`);
      back.setUTCDate(back.getUTCDate() + 2);
      setDay(back.toISOString().slice(0, 10));
      assert.equal(await open(), 0, 'still snoozed the day before');
      back.setUTCDate(back.getUTCDate() + 1);
      setDay(back.toISOString().slice(0, 10));
      assert.equal(await open(), 1, 'back on its date');
      await inbox.respond({ id: item.id, mode: 'dismiss' });
      await inbox.respond({ id: item.id, mode: 'restore' });
      assert.equal(await open(), 1);
    },
    { transactions: [row('one')] },
  ));

test('responses are checked, and a question that is gone cannot be answered', () =>
  withInbox(
    async ({ inbox }) => {
      await assert.rejects(inbox.respond({ id: 'uncategorized:nope', mode: 'dismiss' }), /no longer open/);
      await assert.rejects(inbox.respond({ id: 'x', mode: 'snooze', days: 0 }), /1 to 30/);
      await assert.rejects(inbox.respond({ id: 'x', mode: 'snooze', days: 31 }), /1 to 30/);
      await assert.rejects(inbox.respond({ id: 'x', mode: 'dismiss', days: 2 }), /1 to 30/);
      await assert.rejects(inbox.respond({ id: 'x', mode: 'later' }), /Choose/);
      assert.throws(() => validateInboxState({ responses: [{ id: 'a' }, { id: 'a' }] }));
      assert.throws(() => validateInboxState({ responses: [{ id: 'a', until: 'soon' }] }));
      assert.throws(() => validateInboxState({ responses: [], extra: 1 }));
      validateInboxState({ responses: [{ id: 'a' }, { id: 'b', until: '2026-12-20' }] });
    },
    { transactions: [row('one')] },
  ));

test("a household member's dismissals are their own", () =>
  withInbox(
    async ({ inbox }) => {
      const member = fn => asViewer({ id: 'm1', role: 'member', mode: 'me' }, fn);
      const theirs = async () => (await member(() => inbox.list())).items.filter(i => i.key === 'uncategorized');
      const [item] = await theirs();
      await member(() => inbox.respond({ id: item.id, mode: 'dismiss' }));
      assert.deepEqual(await theirs(), []);
      assert.ok(
        (await inbox.list()).items.some(i => i.key === 'uncategorized'),
        'the admin still sees it',
      );
    },
    { accounts: [{ ...account, owners: { admin: 50, m1: 50 } }], transactions: [row('one')] },
  ));

const ago = days => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const bill = (n, amount) =>
  row(`stream-${n}`, {
    date: ago(3 + n * 30),
    description: 'Streamly subscription',
    amount,
    category: 'Subscriptions',
  });

test('a recurring payment that now costs more is a question; one that costs less can wait', async () => {
  await withInbox(
    async ({ inbox }) => {
      const item = (await inbox.list()).items.find(i => i.key === 'priceUp');
      assert.ok(item);
      assert.equal(item.wait, false);
      assert.deepEqual(item.params, {
        name: item.params.name,
        from: '10.00',
        to: '12.00',
        currency: 'EUR',
        percent: 20,
      });
      // Review opens that payment itself, not the section around it.
      assert.match(item.route, /section=insights&bill=[^&]+/);
    },
    { transactions: [bill(0, '12.00'), bill(1, '10.00'), bill(2, '10.00'), bill(3, '10.00'), bill(4, '10.00')] },
  );
  await withInbox(
    async ({ inbox }) => {
      const item = (await inbox.list()).items.find(i => i.key === 'priceDown');
      assert.ok(item);
      assert.equal(item.wait, true);
    },
    { transactions: [bill(0, '8.00'), bill(1, '10.00'), bill(2, '10.00'), bill(3, '10.00'), bill(4, '10.00')] },
  );
});

test('money expected back by a day that has passed is a question until it is all back', () =>
  withInbox(
    async ({ inbox, store, setDay }) => {
      setDay('2026-11-30');
      const item = (await inbox.list()).items.find(i => i.key === 'payBackLate');
      assert.deepEqual(item.params, { name: 'Shop dinner', left: '30.00', currency: 'EUR' });
      assert.equal(item.route, '#/cash-flow?section=owed');
      assert.equal(item.wait, false);
      setDay('2026-11-20');
      assert.equal(
        (await inbox.list()).items.find(i => i.key === 'payBackLate'),
        undefined,
        'not late on its day',
      );
      setDay('2026-11-30');
      store.transactions.update([{ ...store.transactions.get('back'), amount: '50.00' }]);
      assert.equal(
        (await inbox.list()).items.find(i => i.key === 'payBackLate'),
        undefined,
        'all back',
      );
    },
    {
      transactions: [
        row('dinner', {
          date: '2026-11-10',
          amount: '50.00',
          category: 'Food & drink',
          expectBack: { amount: '50.00', by: '2026-11-20' },
        }),
        row('back', { date: '2026-11-12', kind: 'Income', category: 'Food & drink', refundOf: 'dinner' }),
      ],
    },
  ));

test('a contract that ends soon is a question a month before, and for a week after it ends', async () => {
  await withInbox(async ({ store, inbox, setDay }) => {
    const recurring = createRecurring(store);
    const bill = recurring.add({
      name: 'Mobile plan',
      amount: '20',
      currency: 'EUR',
      cadence: 'monthly',
      start: '2026-10-25',
    });
    recurring.edit({ id: bill.id, ends: '2026-11-10' });
    const ends = async () => (await inbox.list()).items.find(i => i.key.startsWith('contract'));
    setDay('2026-10-05');
    assert.equal(await ends(), undefined, 'more than a month ahead');
    setDay('2026-10-20');
    const soon = await ends();
    assert.equal(soon.key, 'contractEnds');
    assert.equal(soon.wait, false);
    assert.deepEqual(soon.params, { name: 'Mobile plan', date: '2026-11-10' });
    assert.match(soon.route, /section=insights/);
    assert.match(soon.route, new RegExp(`bill=${encodeURIComponent(bill.id)}`));
    setDay('2026-11-14');
    const passed = await ends();
    assert.equal(passed.key, 'contractEnded');
    assert.equal(passed.id, soon.id, 'the same question, so a dismissal holds');
    setDay('2026-11-20');
    assert.equal(await ends(), undefined, 'a week after, it goes');
  });
});

test('an ended contract is still asked about after its payments stop', async () => {
  const stopped = n =>
    row(`trial-${n}`, {
      date: ago(50 + n * 30),
      description: 'Trialy plan',
      amount: '9.00',
      category: 'Subscriptions',
    });
  await withInbox(
    async ({ store, inbox, day }) => {
      const recurring = createRecurring(store);
      const read = () =>
        recurring.current({
          transactions: store.transactions.all(),
          accounts: store.accounts().accounts,
          currency: 'EUR',
          rates: { EUR: 1 },
          today: day(),
        });
      const found = read().items.find(i => i.name.startsWith('Trialy'));
      assert.equal(found.active, false, 'its payments stopped');
      recurring.edit({ id: found.id, ends: ago(3) });
      const item = (await inbox.list()).items.find(i => i.key === 'contractEnded');
      assert.ok(item);
      recurring.edit({ id: found.id, ends: ago(-10) });
      assert.equal(
        (await inbox.list()).items.some(i => i.key.startsWith('contract')),
        false,
        'a stopped bill whose end is still ahead is not asked about',
      );
    },
    { transactions: [stopped(0), stopped(1), stopped(2), stopped(3)] },
  );
});

test('a continuity kit not looked at for a year is asked about, and can wait', async () => {
  let kit = null;
  const beneficiaries = { kitChecked: () => kit };
  await withInbox(
    async ({ inbox, setDay }) => {
      setDay('2027-03-01');
      assert.equal(
        (await inbox.list()).items.find(i => i.key === 'kitStale'),
        undefined,
        'nothing while it is empty',
      );
      kit = { checkedAt: Date.parse('2026-06-01T10:00:00Z') };
      assert.equal(
        (await inbox.list()).items.find(i => i.key === 'kitStale'),
        undefined,
        'checked under a year ago',
      );
      kit = { checkedAt: new Date(2026, 2, 1).getTime() };
      const item = (await inbox.list()).items.find(i => i.key === 'kitStale');
      assert.deepEqual(item.params, { date: '2026-03-01' });
      assert.equal(item.group, 'plans');
      assert.equal(item.route, '#/settings/beneficiaries');
      assert.equal(item.wait, true);
    },
    { beneficiaries },
  );
});

test('a proposed household agreement is a question; what someone else reviews can wait, and says who', async () => {
  let waiting = null;
  const agreement = {
    waiting: () => waiting,
    partsOff: () => false,
    reviewer: group => (['transactions', 'plans'].includes(group) ? { id: 'sam', name: 'Sam' } : null),
  };
  await withInbox(
    async ({ inbox }) => {
      let answer = await inbox.list();
      assert.equal(
        answer.items.find(i => i.key === 'agreementProposed'),
        undefined,
      );
      const sort = answer.items.find(i => i.key === 'uncategorized');
      assert.equal(sort.wait, true, 'Sam reviews payments, as agreed');
      assert.equal(sort.reviewer, 'Sam');
      assert.equal(answer.count, answer.items.filter(i => !i.wait).length);
      waiting = { by: 'Sam', at: 1 };
      answer = await inbox.list();
      const item = answer.items.find(i => i.key === 'agreementProposed');
      assert.deepEqual(item.params, { name: 'Sam' });
      assert.equal(item.wait, false);
      assert.equal(item.route, '#/settings/agreement');
      assert.equal(item.reviewer, undefined, 'only this person can answer it, whoever reviews plans');
    },
    { transactions: [row('one')], agreement },
  );
});

test('an answer is kept while something couldn’t be checked, and goes once its question is gone', () => {
  let rates = withRates;
  return withInbox(
    async ({ store, inbox }) => {
      const { id } = (await inbox.list()).items.find(i => i.key === 'uncategorized');
      await inbox.respond({ id, mode: 'dismiss' });
      store.save({ ...emptyWorkspace(), accounts: [account], transactions: [] });
      rates = noRates;
      assert.ok((await inbox.list()).unknown.some(item => item.key === 'rates'));
      assert.equal(store.cache.get(INBOX_KEY).responses.length, 1);
      rates = withRates;
      await inbox.list();
      assert.equal(store.cache.get(INBOX_KEY).responses.length, 0);
    },
    { transactions: [row('one')], fx: { latest: () => rates.latest() } },
  );
});

test('an overdraft asks about a debt kept by hand in its currency, once, and only while something is owed', () => {
  const line = { ...account, id: 'o', kind: 'Debt', type: 'overdraft', overdraftOf: 'a', amount: '50.00' };
  const byHand = { ...account, id: 'h', name: 'My overdraft', kind: 'Debt', amount: '50.00' };
  const asked = async accounts => {
    let found;
    await withInbox(
      async ({ inbox }) => {
        const find = async () => (await inbox.list()).items.find(i => i.key === 'overdraftTwice');
        found = await find();
        if (!found) return;
        await inbox.respond({ id: found.id, mode: 'dismiss' });
        assert.equal(await find(), undefined, 'a dismissed one stays away');
      },
      { accounts },
    );
    return found;
  };
  return (async () => {
    const item = await asked([{ ...account, amount: '0.00' }, line, byHand]);
    assert.deepEqual([item.params, item.figures, item.wait], [{ name: 'Synthetic bank' }, ['netWorth'], false]);
    assert.equal(await asked([{ ...account, amount: '0.00' }, line]), undefined);
    assert.equal(await asked([account, { ...line, amount: '0.00' }, byHand]), undefined);
    assert.equal(await asked([{ ...account, amount: '0.00' }, line, { ...byHand, currency: 'USD' }]), undefined);
    assert.equal(await asked([{ ...account, amount: '0.00' }, line, { ...byHand, loan: {} }]), undefined, 'a loan');
  })();
});

test('a dismissed overdraft question stays dismissed when the account goes below zero again', () => {
  const line = { ...account, id: 'o', kind: 'Debt', type: 'overdraft', overdraftOf: 'a', amount: '50.00' };
  const byHand = { ...account, id: 'h', name: 'Owed to a friend', kind: 'Debt', amount: '50.00' };
  return withInbox(
    async ({ store, inbox }) => {
      const find = async () => (await inbox.list()).items.find(i => i.key === 'overdraftTwice');
      const owe = amount => {
        const w = store.accounts();
        store.saveAccounts({ ...w, accounts: w.accounts.map(a => (a.id === 'o' ? { ...a, amount } : a)) });
      };
      await inbox.respond({ id: (await find()).id, mode: 'dismiss' });
      owe('0.00');
      assert.equal(await find(), undefined);
      owe('20.00');
      assert.equal(await find(), undefined);
    },
    { accounts: [{ ...account, amount: '0.00' }, line, byHand] },
  );
});
