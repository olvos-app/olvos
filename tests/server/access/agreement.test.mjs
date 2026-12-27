// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household agreement: any change is a proposal everyone accepts; its figures come only from joint accounts the
// reader sees; agreeing who reviews something hides nothing and shows nothing more.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allocate, cleanTerms, createAgreement } from '../../../server/access/agreement.mjs';
import { asViewer } from '../../../server/access/viewer.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

const ADMIN = { id: 'admin', role: 'admin', mode: 'me' };
const SAM = { id: 'sam', role: 'member', mode: 'me' };
const KIM = { id: 'kim', role: 'member', mode: 'me' };
const people = [
  { id: 'admin', name: null },
  { id: 'sam', name: 'Sam' },
];
const account = (id, owners, amount = '1000.00', extra = {}) => ({
  id,
  name: id,
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount,
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
  owners,
  ...extra,
});
const spend = (id, accountId, category, amount, date = '2026-03-10', extra = {}) => ({
  id,
  accountId,
  date,
  description: `Shop ${id}`,
  amount,
  kind: 'Expense',
  category,
  ...extra,
});

async function withAgreement(run, { household = people } = {}) {
  await withStore(async store => {
    let at = Date.UTC(2026, 2, 15);
    let members = household;
    store.save({
      ...emptyWorkspace(),
      accounts: [
        account('joint', { admin: 50, sam: 50 }),
        account('mine', { admin: 100 }, '200.00'),
        account('theirs', { sam: 100 }, '300.00'),
      ],
      transactions: [
        spend('t1', 'joint', 'Groceries', '100.00'),
        spend('t2', 'joint', 'Dining', '40.00'),
        spend('t3', 'mine', 'Groceries', '70.00'),
        spend('t4', 'theirs', 'Groceries', '90.00'),
        spend('t5', 'joint', 'Groceries', '20.00', '2026-02-10'),
        { ...spend('t6', 'joint', 'Groceries', '10.00'), kind: 'Income', refundOf: 't1' },
      ],
    });
    const agreement = createAgreement(store, {
      household: () => ({ available: true, people: members }),
      now: () => at,
      today: () => '2026-03-20',
    });
    await run({ agreement, store, later: () => (at += 1000), setPeople: list => (members = list) });
  });
}

const terms = {
  shared: { categories: ['Groceries', 'Groceries ', 'Housing'], split: 'custom', parts: { admin: 60, sam: 40 } },
  reserve: { amount: '1500', currency: 'EUR', accountIds: ['joint'] },
  reviews: { transactions: 'sam', plans: 'admin' },
};

test('terms are checked: categories by name, parts for everyone adding up to 100, a real reserve, people only', () => {
  const ids = ['admin', 'sam'];
  const JOINT = new Set(['joint']);
  assert.deepEqual(cleanTerms(terms, ids, JOINT), {
    shared: { categories: ['Groceries', 'Housing'], split: 'custom', parts: { admin: 60, sam: 40 } },
    reserve: { amount: '1500.00', currency: 'EUR', accountIds: ['joint'] },
    reviews: { transactions: 'sam', plans: 'admin' },
  });
  assert.deepEqual(cleanTerms({ shared: { split: 'equal', parts: { sam: 5 } } }, ids).shared.parts, {});
  const bad = changes => () => cleanTerms({ ...terms, ...changes }, ids, JOINT);
  assert.throws(bad({ shared: { ...terms.shared, parts: { admin: 60, sam: 30 } } }), /add up to 100/);
  assert.throws(bad({ shared: { ...terms.shared, parts: { admin: 60 } } }), /everyone a part/);
  assert.throws(bad({ shared: { ...terms.shared, parts: { admin: 60, sam: 40, kim: 0 } } }), /from the household/);
  assert.throws(bad({ reserve: { amount: '-5', currency: 'EUR', accountIds: [] } }), /above 0/);
  assert.throws(bad({ reserve: { amount: '5', currency: 'XYZ', accountIds: [] } }), /currency/);
  assert.throws(bad({ reviews: { plans: 'kim' } }), /from the household/);
  assert.throws(() => cleanTerms(null, ids), /could not be read/);
});

test('a proposal applies only once everyone has accepted it; a decline drops it; an old one cannot be answered', () =>
  withAgreement(({ agreement, later }) => {
    const proposed = asViewer(ADMIN, () => agreement.propose(terms));
    assert.equal(proposed.agreedAt, null, 'not agreed yet');
    assert.deepEqual(proposed.shared.categories, []);
    assert.deepEqual(proposed.proposal.accepted, ['admin']);
    assert.equal(
      asViewer(ADMIN, () => agreement.waiting()),
      null,
      'the proposer has nothing to answer',
    );
    assert.deepEqual(
      asViewer(SAM, () => agreement.waiting()),
      { by: null, at: proposed.proposal.at },
      "the admin's name is null",
    );
    // A newer proposal replaces it; answering the one seen before is refused.
    later();
    const newer = asViewer(ADMIN, () => agreement.propose({ ...terms, reviews: {} }));
    assert.throws(
      () => asViewer(SAM, () => agreement.answer({ accept: true, at: proposed.proposal.at })),
      /has changed/,
    );
    const agreed = asViewer(SAM, () => agreement.answer({ accept: true, at: newer.proposal.at }));
    assert.equal(agreed.proposal, null);
    assert.equal(agreed.agreedAt, newer.proposal.at);
    assert.deepEqual(agreed.shared.categories, ['Groceries', 'Housing']);
    // Sam proposes a change; the admin declines and nothing changes.
    later();
    const change = asViewer(SAM, () => agreement.propose({ ...terms, shared: { categories: ['Dining'] } }));
    assert.equal(asViewer(ADMIN, () => agreement.waiting()).by, 'Sam');
    const declined = asViewer(ADMIN, () => agreement.answer({ accept: false, at: change.proposal.at }));
    assert.equal(declined.proposal, null);
    assert.deepEqual(declined.shared.categories, ['Groceries', 'Housing']);
  }));

test('figures come only from joint accounts: this month, shared categories, refunds less, each at their part', () =>
  withAgreement(({ agreement, later }) => {
    const { proposal } = asViewer(ADMIN, () => agreement.propose(terms));
    later();
    asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at }));
    const mine = asViewer(ADMIN, () => agreement.get({ currency: 'EUR' })).figures;
    // Joint groceries this month: 100 less a 10 refund. Own accounts, other categories and February stay out.
    assert.equal(mine.spent, '90.00');
    assert.equal(mine.yourPart, '54.00', '60% agreed');
    assert.equal(mine.youPaid, '45.00', 'half of the joint account is the admin’s');
    assert.equal(mine.share, 60);
    assert.deepEqual(mine.reserve, { target: '1500.00', currency: 'EUR', held: '1000.00' });
    const theirs = asViewer(SAM, () => agreement.get({ currency: 'EUR' }));
    assert.equal(theirs.figures.yourPart, '36.00');
    assert.equal(theirs.figures.youPaid, '45.00');
    assert.deepEqual(
      theirs.jointAccounts.map(a => a.id),
      ['joint'],
      'only joint accounts are offered',
    );
    const text = JSON.stringify(theirs);
    assert.ok(!text.includes('"mine"') && !text.includes('"theirs"'), 'own accounts never appear');
    // Without a rate, the figure is unknown, never a guess.
    assert.equal(asViewer(ADMIN, () => agreement.get({ currency: 'USD' })).figures.spent, null);
  }));

test('a reserve is only ever in accounts everyone owns; one that stops being joint leaves it unknown', () =>
  withAgreement(async ({ agreement, later, store }) => {
    for (const accountIds of [['mine'], ['theirs'], ['joint', 'mine'], [], ['nowhere']]) {
      const reserve = { amount: '500', currency: 'EUR', accountIds };
      assert.throws(
        () => asViewer(ADMIN, () => agreement.propose({ ...terms, reserve })),
        /joint accounts everyone in the household owns/,
        JSON.stringify(accountIds),
      );
    }
    const { proposal } = asViewer(ADMIN, () =>
      agreement.propose({ ...terms, reserve: { amount: '500', currency: 'EUR', accountIds: ['joint'] } }),
    );
    later();
    asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at }));
    assert.equal(asViewer(SAM, () => agreement.get()).figures.reserve.held, '1000.00');
    assert.deepEqual(
      asViewer(SAM, () => agreement.get()).figures.reserve,
      asViewer(ADMIN, () => agreement.get()).figures.reserve,
    );
    // The joint account becomes the admin's own: the reserve is unknown, and it is offered no more.
    const now = store.getAll();
    store.save({ ...now, accounts: now.accounts.map(a => (a.id === 'joint' ? { ...a, owners: { admin: 100 } } : a)) });
    assert.equal(asViewer(ADMIN, () => agreement.get()).figures.reserve.held, null);
    assert.deepEqual(asViewer(ADMIN, () => agreement.get()).jointAccounts, []);
  }));

test('a shared total splits into whole cents that add up exactly, the same total for every reader', async () => {
  assert.deepEqual(allocate(1000000n, [1n, 1n, 1n]), [333334n, 333333n, 333333n]);
  assert.deepEqual(allocate(-100n, [1n, 1n, 1n]), [-34n, -33n, -33n]);
  assert.deepEqual(allocate(1n, [1n, 1n, 1n, 1n, 1n, 1n, 1n]), [1n, 0n, 0n, 0n, 0n, 0n, 0n]);
  assert.deepEqual(allocate(1001n, [3334n, 3333n, 3333n]), [334n, 334n, 333n]);
  for (const total of [1n, 99n, 1000000n, 7n]) {
    for (const weights of [
      [1n, 1n, 1n],
      [5000n, 2500n, 2500n],
      [1n, 1n, 1n, 1n, 1n, 1n],
    ]) {
      assert.equal(
        allocate(total, weights).reduce((a, b) => a + b, 0n),
        total,
      );
    }
  }
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [account('joint', { admin: 34, sam: 33, kim: 33 }), account('mine', { admin: 100 }, '200.00')],
      transactions: [
        spend('a', 'joint', 'Groceries', '10000.00'),
        // A refund of the shared purchase paid back to the admin's own account still makes it cheaper for everyone.
        { ...spend('b', 'mine', 'Groceries', '30.00'), kind: 'Income', refundOf: 'a' },
      ],
    });
    const three = [...people, { id: 'kim', name: 'Kim' }];
    const agreement = createAgreement(store, {
      household: () => ({ available: true, people: three }),
      today: () => '2026-03-20',
    });
    const { proposal } = asViewer(ADMIN, () =>
      agreement.propose({ shared: { categories: ['Groceries'], split: 'equal' }, reserve: null, reviews: {} }),
    );
    asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at }));
    asViewer(KIM, () => agreement.answer({ accept: true, at: proposal.at }));
    const read = [ADMIN, SAM, KIM].map(viewer => asViewer(viewer, () => agreement.get({ currency: 'EUR' })).figures);
    assert.deepEqual(
      read.map(f => f.spent),
      ['9970.00', '9970.00', '9970.00'],
    );
    assert.deepEqual(
      read.map(f => f.yourPart),
      ['3323.34', '3323.33', '3323.33'],
    );
    // Nothing of the admin's own account reaches the others.
    assert.ok(!JSON.stringify(asViewer(SAM, () => agreement.get({ currency: 'EUR' }))).includes('"mine"'));
  });
});

test('who reviews what: someone else’s groups are theirs, and someone who leaves takes nothing with them', () =>
  withAgreement(
    ({ agreement, later, setPeople }) => {
      const three = { ...terms, reserve: null, shared: { ...terms.shared, parts: { admin: 50, sam: 30, kim: 20 } } };
      const { proposal } = asViewer(ADMIN, () => agreement.propose(three));
      later();
      asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at }));
      assert.equal(asViewer(SAM, () => agreement.get()).agreedAt, null, 'Kim has not answered');
      asViewer(KIM, () => agreement.answer({ accept: true, at: proposal.at }));
      assert.ok(asViewer(KIM, () => agreement.get()).agreedAt);
      assert.deepEqual(
        asViewer(ADMIN, () => agreement.reviewer('transactions')),
        { id: 'sam', name: 'Sam' },
      );
      assert.equal(
        asViewer(SAM, () => agreement.reviewer('transactions')),
        null,
        'their own',
      );
      assert.deepEqual(
        asViewer(SAM, () => agreement.reviewer('plans')),
        { id: 'admin', name: null },
      );
      assert.equal(
        asViewer(SAM, () => agreement.reviewer('data')),
        null,
      );
      // Sam leaves.
      setPeople([people[0], { id: 'kim', name: 'Kim' }]);
      agreement.forget('sam');
      assert.equal(
        asViewer(ADMIN, () => agreement.reviewer('transactions')),
        null,
      );
      assert.deepEqual(asViewer(ADMIN, () => agreement.get()).shared.parts, { admin: 50, kim: 20 });
    },
    { household: [...people, { id: 'kim', name: 'Kim' }] },
  ));

test('one person is no household: nothing offered, nothing asked', () =>
  withAgreement(
    ({ agreement }) => {
      assert.deepEqual(agreement.get(), { available: false });
      assert.throws(() => agreement.propose(terms), /two people or more/);
      assert.equal(agreement.waiting(), null);
      assert.equal(agreement.reviewer('transactions'), null);
    },
    { household: [people[0]] },
  ));

test('an invite nobody used yet takes no part: not counted, not asked, not a reviewer', () =>
  withAgreement(
    ({ agreement }) => {
      const answer = asViewer(ADMIN, () => agreement.propose({ ...terms, reviews: {} }));
      assert.deepEqual(
        answer.people.map(p => p.id),
        ['admin', 'sam'],
      );
      assert.throws(
        () => asViewer(ADMIN, () => agreement.propose({ ...terms, reviews: { plans: 'kim' } })),
        /household/,
      );
    },
    { household: [...people, { id: 'kim', name: 'Kim', joined: false }] },
  ));

test('someone leaving settles a proposal everyone left accepted, and drops one that gave them a part', () =>
  withAgreement(
    ({ agreement, later, setPeople }) => {
      const plain = { shared: { categories: ['Groceries'], split: 'equal' }, reserve: null, reviews: {} };
      const first = asViewer(ADMIN, () => agreement.propose(plain));
      asViewer(SAM, () => agreement.answer({ accept: true, at: first.proposal.at }));
      // Kim never answers, then leaves: the proposal everyone left accepted applies.
      setPeople(people);
      agreement.forget('kim');
      assert.ok(asViewer(ADMIN, () => agreement.get()).agreedAt);
      // A proposal that gives Kim a part is dropped when Kim leaves.
      setPeople([...people, { id: 'kim', name: 'Kim' }]);
      later();
      const parts = { ...plain, shared: { ...plain.shared, split: 'custom', parts: { admin: 40, sam: 30, kim: 30 } } };
      asViewer(ADMIN, () => agreement.propose(parts));
      setPeople(people);
      agreement.forget('kim');
      assert.equal(asViewer(ADMIN, () => agreement.get()).proposal, null);
    },
    { household: [...people, { id: 'kim', name: 'Kim' }] },
  ));

test('parts that no longer fit the household are said, and equal thirds keep every cent', () =>
  withAgreement(
    ({ agreement, later, setPeople }) => {
      const thirds = {
        shared: { categories: ['Groceries'], split: 'custom', parts: { admin: 33.34, sam: 33.33, kim: 33.33 } },
        reserve: null,
        reviews: {},
      };
      assert.throws(
        () =>
          cleanTerms({ ...thirds, shared: { ...thirds.shared, parts: { admin: 33.33, sam: 33.33, kim: 33.33 } } }, [
            'admin',
            'sam',
            'kim',
          ]),
        /add up to 100/,
      );
      const { proposal } = asViewer(ADMIN, () => agreement.propose(thirds));
      later();
      asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at }));
      asViewer(KIM, () => agreement.answer({ accept: true, at: proposal.at }));
      assert.equal(asViewer(ADMIN, () => agreement.get()).partsFit, true);
      assert.equal(agreement.partsOff(), false);
      setPeople(people);
      agreement.forget('kim');
      assert.equal(asViewer(ADMIN, () => agreement.get()).partsFit, false);
      assert.equal(
        asViewer(SAM, () => agreement.partsOff()),
        true,
      );
    },
    { household: [...people, { id: 'kim', name: 'Kim' }] },
  ));

test('only the household’s joint accounts count: not hidden ones, a refund where its purchase was, no debt as reserve', async () => {
  await withStore(store => {
    store.save({
      ...emptyWorkspace(),
      accounts: [
        account('joint', { admin: 50, sam: 50 }),
        account('hidden', { admin: 50, sam: 50 }, '500.00', { status: 'hidden' }),
        account('card', { admin: 50, sam: 50 }, '300.00', { kind: 'Debt' }),
        account('mine', { admin: 100 }),
      ],
      transactions: [
        spend('a', 'joint', 'Groceries', '100.01'),
        spend('b', 'hidden', 'Groceries', '50.00'),
        spend('c', 'mine', 'Groceries', '30.00'),
        { ...spend('d', 'joint', 'Groceries', '30.00'), kind: 'Income', refundOf: 'c' },
      ],
    });
    const agreement = createAgreement(store, {
      household: () => ({ available: true, people }),
      today: () => '2026-03-20',
    });
    const { proposal } = asViewer(ADMIN, () =>
      agreement.propose({
        shared: { categories: ['Groceries'], split: 'equal' },
        reserve: { amount: '100', currency: 'EUR', accountIds: ['joint'] },
        reviews: {},
      }),
    );
    assert.throws(
      () =>
        asViewer(ADMIN, () =>
          agreement.propose({ shared: {}, reserve: { amount: '1', currency: 'EUR', accountIds: ['card'] } }),
        ),
      /joint accounts/,
      'a card is no reserve',
    );
    const agreed = asViewer(SAM, () => agreement.answer({ accept: true, at: proposal.at, currency: 'EUR' }));
    // 100.01 on the joint account; the hidden account and the refund of an own purchase don't count.
    assert.equal(agreed.figures.spent, '100.01');
    assert.equal(agreed.figures.yourPart, '50.00');
    assert.equal(
      asViewer(ADMIN, () => agreement.get({ currency: 'EUR' })).figures.yourPart,
      '50.01',
      'every cent kept',
    );
    assert.equal(agreed.figures.reserve.held, '1000.00');
    assert.deepEqual(
      agreed.jointAccounts.map(a => a.id),
      ['joint'],
    );
  });
});
