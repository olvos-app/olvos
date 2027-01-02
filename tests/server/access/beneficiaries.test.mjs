// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Beneficiaries (docs/beneficiaries.md): a release code only starts a wait the admin is told about and can stop; the
// summary is read-only, holds only what was chosen, and nothing of it reaches backups.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BENEFICIARIES_KEY, codeOf, createBeneficiaries, newCode } from '../../../server/access/beneficiaries.mjs';
import { hashPassword } from '../../../server/access/people.mjs';
import { asViewer } from '../../../server/access/viewer.mjs';
import { loadConfig } from '../../../server/config.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { addressKey } from '../../../server/lib/address.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { client } from '../../lib/http.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

const DAY = 86_400_000;
// Upcoming bills are read against today's date, so a monthly bill's days follow it: the next one falls within a month.
const recentMonths = () =>
  [3, 2, 1, 0].map(back => {
    const day = new Date(Date.now() - 5 * DAY);
    day.setUTCDate(Math.min(day.getUTCDate(), 28));
    day.setUTCMonth(day.getUTCMonth() - back);
    return day.toISOString().slice(0, 10);
  });
const START = Date.UTC(2026, 2, 2, 9);

async function withStore(run) {
  await inStore(async store => {
    await run(store);
  });
}
function setUp(store, { signIn = true, members = [] } = {}) {
  let at = START;
  const told = [];
  const service = createBeneficiaries(store, {
    now: () => at,
    signInOn: () => signIn,
    members: () => members,
    announce: async (kind, values) => told.push({ kind, ...values }),
  });
  return { service, told, later: ms => (at += ms), now: () => at };
}
const workspace = () => ({
  ...emptyWorkspace(),
  accounts: [
    {
      id: 'a1',
      name: 'Everyday',
      institution: 'Example Bank',
      kind: 'Cash',
      currency: 'EUR',
      amount: '1200.50',
      asOf: '2026-03-01',
      fx: '1',
      fxDate: '2026-03-01',
    },
    {
      id: 'd1',
      name: 'Home loan',
      institution: 'Example Lender',
      kind: 'Debt',
      currency: 'EUR',
      amount: '80000.00',
      asOf: '2026-03-01',
      fx: '1',
      fxDate: '2026-03-01',
    },
  ],
});

test('release codes: 24 plain letters and digits, typed in any case or grouping', () => {
  const codes = new Set(Array.from({ length: 200 }, () => newCode()));
  assert.equal(codes.size, 200);
  for (const code of codes) {
    assert.match(code, /^([A-HJ-KM-NP-Z2-9]{4}-){5}[A-HJ-KM-NP-Z2-9]{4}$/);
    assert.equal(codeOf(code.toLowerCase().replaceAll('-', ' ')), code.replaceAll('-', ''));
  }
  for (const bad of ['', 'ABCD', 'O'.repeat(24), 'I'.repeat(24), 7, null, 'A'.repeat(70)]) {
    assert.equal(codeOf(bad), null);
  }
});

test('without sign-in nothing is offered, and a code is never even looked at', async () => {
  await withStore(async store => {
    const { service } = setUp(store, { signIn: false });
    assert.equal(service.settings().available, false);
    assert.throws(() => service.add({ name: 'Sam', sees: ['accounts'] }), /sign-in/);
    await assert.rejects(service.request({ code: newCode() }, 'x'), { status: 404 });
  });
});

test('a code starts a wait the admin is told about; Stop ends it; after the wait only the chosen parts open', async () => {
  await withStore(async store => {
    store.save(workspace());
    const { service, told, later } = setUp(store);
    service.save({ letter: 'The papers are in the blue folder.', waitDays: 14 });
    const { code, id } = service.add({ name: 'Sam', sees: ['accounts', 'debts', 'letter'] });
    assert.ok(!JSON.stringify(service.settings()).includes(codeOf(code)), 'Settings never show the code again');
    // A wrong code shows nothing and tells the admin.
    await assert.rejects(service.request({ code: newCode() }, '10.0.0.9'), { status: 403 });
    assert.equal(told.at(-1).kind, 'refused');
    // The right one starts the wait: nothing to read yet.
    let answer = await service.request({ code }, '10.0.0.9');
    assert.equal(answer.stage, 'waiting');
    assert.equal(answer.summary, undefined);
    assert.equal(answer.opensAt, new Date(START + 14 * DAY).toISOString());
    assert.deepEqual(told.at(-1), { kind: 'requested', name: 'Sam', opensAt: START + 14 * DAY });
    assert.equal(service.waiting()[0].name, 'Sam');
    // Asking again doesn't move the date.
    later(DAY);
    assert.equal((await service.request({ code }, '10.0.0.9')).opensAt, answer.opensAt);
    // The admin stops it; the next try starts a whole new wait.
    service.stop();
    assert.deepEqual(service.waiting(), []);
    answer = await service.request({ code }, '10.0.0.9');
    assert.equal(answer.opensAt, new Date(START + DAY + 14 * DAY).toISOString());
    later(14 * DAY);
    answer = await service.request({ code }, '10.0.0.9');
    assert.equal(answer.stage, 'open');
    assert.deepEqual(answer.summary.accounts, [
      {
        institution: 'Example Bank',
        name: 'Everyday',
        kind: 'Cash',
        currency: 'EUR',
        balance: '1200.50',
        asOf: '2026-03-01',
      },
    ]);
    assert.equal(answer.summary.debts[0].name, 'Home loan');
    assert.equal(answer.summary.letter, 'The papers are in the blue folder.');
    assert.equal(answer.summary.investments, undefined, 'only what was chosen');
    assert.equal(answer.summary.recurring, undefined);
    // Thirty days later it closes, and the code starts a new wait.
    later(31 * DAY);
    assert.equal((await service.request({ code }, '10.0.0.9')).stage, 'waiting');
    // A new code: the old one stops at once, and its request with it.
    const renewed = service.renew({ id });
    await assert.rejects(service.request({ code }, '10.0.0.8'), { status: 403 });
    assert.equal((await service.request({ code: renewed.code }, '10.0.0.8')).stage, 'waiting');
    // Removed: nothing left to open.
    service.remove({ id });
    await assert.rejects(service.request({ code: renewed.code }, '10.0.0.7'), { status: 403 });
  });
});

test('wrong codes are limited per address and briefly in all, and the right code always gets through', async () => {
  await withStore(async store => {
    const { service, told, later } = setUp(store);
    const { code } = service.add({ name: 'Sam', sees: ['accounts'] });
    // Not shaped like a code: refused plainly, and not counted.
    for (let i = 0; i < 10; i++) await assert.rejects(service.request({ code: 'hello' }, 'a'), { status: 400 });
    for (let i = 0; i < 5; i++) await assert.rejects(service.request({ code: newCode() }, 'a'), { status: 403 });
    await assert.rejects(service.request({ code: newCode() }, 'a'), { status: 429 }, 'that address waits');
    // The right code is never held back by wrong ones, from the same address or from a flood.
    assert.equal((await service.request({ code }, 'a')).stage, 'waiting');
    // An IPv6 address counts with its /64.
    for (let i = 0; i < 5; i++) {
      await assert.rejects(service.request({ code: newCode() }, `2001:db8:1:2::${i + 1}`), { status: 403 });
    }
    await assert.rejects(service.request({ code: newCode() }, '2001:db8:1:2::99'), { status: 429 });
    assert.equal(told.filter(t => t.kind === 'refused').length, 1, 'told at most hourly');
    // A flood from many addresses pauses everyone for a minute, no more.
    for (let i = 0; i < 20; i++) await assert.rejects(service.request({ code: newCode() }, `b${i}`), { status: 403 });
    await assert.rejects(service.request({ code: newCode() }, 'c'), { status: 429 });
    assert.equal((await service.request({ code }, 'c')).stage, 'waiting');
    later(61_000);
    await assert.rejects(service.request({ code: newCode() }, 'c'), { status: 403 });
    assert.equal(store.activity.list().filter(e => e.kind === 'release_refused').length, 31);
  });
});

test('reminders during the wait, and an inactivity start that still needs the code', async () => {
  await withStore(async store => {
    const { service, told, later } = setUp(store);
    const { code } = service.add({ name: 'Sam', sees: ['accounts'] });
    await service.request({ code }, 'a');
    later(7 * DAY);
    await service.tick();
    await service.tick();
    assert.deepEqual(told.filter(t => t.kind === 'reminder').length, 1, 'halfway, once');
    later(6 * DAY);
    await service.tick();
    assert.deepEqual(told.filter(t => t.kind === 'reminder').length, 2, 'and the day before');
    service.stop();
    // Inactivity: warned 14, 7 and 1 days before; opening Olvos (seen) starts the count again.
    service.save({ idleDays: 60 });
    told.length = 0;
    later(46 * DAY);
    await service.tick();
    assert.deepEqual(
      told.map(t => [t.kind, t.days]),
      [['idle', 14]],
    );
    service.seen();
    later(50 * DAY);
    await service.tick();
    assert.deepEqual(
      told.map(t => t.kind),
      ['idle', 'idle'],
      'counted from the visit',
    );
    later(10 * DAY);
    await service.tick();
    assert.equal(told.at(-1).kind, 'requested');
    assert.equal(service.waiting()[0].stage, 'waiting');
    // Started, and open after the wait, but only the code reads it.
    later(14 * DAY);
    assert.equal(service.waiting()[0].stage, 'open');
    await assert.rejects(service.request({ code: newCode() }, 'z'), { status: 403 });
    assert.equal((await service.request({ code }, 'y')).summary.name, 'Sam');
  });
});

test('the release route works without a session, refuses without sign-in, and nothing reaches a backup', async () => {
  await withStore(async store => {
    store.save(workspace());
    const config = loadConfig({ OLVOS_URL: 'https://olvos.example.com', OLVOS_PASSWORD: 'synthetic horse battery' });
    const fx = createFX(store);
    const call = client(createHandler(store, null, createSources(store, { fx }), fx, config));
    const login = await call('/api/auth/login', { body: { password: 'synthetic horse battery' } });
    const cookie = login.cookie.split(';')[0];
    // Only the admin's session can name someone.
    assert.equal((await call('/api/beneficiaries/add', { body: { name: 'Sam', sees: ['accounts'] } })).status, 401);
    assert.equal(
      (await call('/api/beneficiaries/save', { body: { letter: 'Blue folder, top shelf.' }, cookie })).status,
      200,
    );
    const added = await call('/api/beneficiaries/add', { body: { name: 'Sam', sees: ['accounts'] }, cookie });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const { code } = added.json;
    // No session needed for the release code; it only starts the wait.
    const asked = await call('/api/release', { body: { code } });
    assert.equal(asked.status, 200, JSON.stringify(asked.json));
    assert.equal(asked.json.stage, 'waiting');
    assert.equal((await call('/api/release', { body: { code: newCode() } })).status, 403);
    assert.equal((await call('/api/release')).status, 404, 'only a JSON POST');
    assert.equal((await call('/api/beneficiaries/waiting', { cookie })).json.waiting[0].name, 'Sam');
    const snapshot = JSON.stringify(store.backup.snapshot(true));
    const kept = store.auth.get('beneficiaries');
    assert.ok(kept.people[0].code.hash && !JSON.stringify(kept).includes(codeOf(code)), 'only a hash is kept');
    for (const secret of ['Sam', 'Blue folder', kept.people[0].code.hash, kept.people[0].code.salt]) {
      assert.ok(!snapshot.includes(secret), `kept out of backups: ${secret}`);
    }
    // A body that isn't an object is no code, not a fault.
    assert.equal((await call('/api/release', { body: null })).status, 400);
    assert.equal((await call('/api/beneficiaries/stop', { body: {}, cookie })).status, 200);
    assert.deepEqual((await call('/api/beneficiaries/waiting', { cookie })).json.waiting, []);
  });
  await withStore(async store => {
    const call = client(createHandler(store));
    assert.equal((await call('/api/release', { body: { code: newCode() }, host: '127.0.0.1:5173' })).status, 404);
  });
});

test('the summary is the admin’s own: a member’s own accounts, holdings and bills never show', async () => {
  await withStore(async store => {
    const months = recentMonths();
    const bill = (id, accountId, description) =>
      months.map((date, i) => ({
        id: `${id}${i}`,
        accountId,
        date,
        description,
        amount: '12.99',
        kind: 'Expense',
        category: 'Subscriptions',
      }));
    const base = workspace();
    store.save({
      ...base,
      accounts: [
        ...base.accounts,
        { ...base.accounts[0], id: 'm1a', name: 'Their own savings', owners: { m1: 100 } },
        { ...base.accounts[0], id: 'j1', name: 'Shared account', owners: { admin: 50, m1: 50 } },
      ],
      transactions: [...bill('s', 'a1', 'Example Streaming'), ...bill('g', 'm1a', 'Example Gym')],
    });
    const { service, later } = setUp(store);
    service.save({ waitDays: 7 });
    const { code } = service.add({ name: 'Sam', sees: ['accounts', 'recurring'] });
    await service.request({ code }, 'a');
    later(8 * DAY);
    const { summary } = await service.request({ code }, 'a');
    const names = summary.accounts.map(a => a.name);
    assert.ok(names.includes('Everyday') && names.includes('Shared account'), names.join());
    assert.ok(!names.includes('Their own savings'));
    const bills = summary.recurring.map(r => r.name).join();
    assert.ok(/Streaming/.test(bills) && !/Gym/.test(bills), bills);
  });
});

test('a member names their own: their list, wait, Stop and summary are theirs alone', async () => {
  await withStore(async store => {
    const months = recentMonths();
    const bill = (id, accountId, description) =>
      months.map((date, i) => ({
        id: `${id}${i}`,
        accountId,
        date,
        description,
        amount: '12.99',
        kind: 'Expense',
        category: 'Subscriptions',
      }));
    const base = workspace();
    store.save({
      ...base,
      accounts: [
        ...base.accounts,
        { ...base.accounts[0], id: 'm1a', name: 'Their own savings', owners: { m1: 100 } },
        { ...base.accounts[0], id: 'j1', name: 'Shared account', owners: { admin: 50, m1: 50 } },
      ],
      transactions: [...bill('s', 'a1', 'Example Streaming'), ...bill('g', 'm1a', 'Example Gym')],
    });
    const members = [{ id: 'm1', name: 'Alex' }];
    const { service, told, later } = setUp(store, { members });
    const asMember = fn => asViewer({ id: 'm1', role: 'member', mode: 'me' }, fn);
    service.save({ waitDays: 7 });
    const admins = service.add({ name: 'Sam', sees: ['accounts'] });
    // The same name is fine on another person's list.
    asMember(() => service.save({ waitDays: 7 }));
    const mine = asMember(() => service.add({ name: 'Sam', sees: ['accounts', 'recurring'] }));
    assert.deepEqual(
      service.settings().people.map(p => p.id),
      [admins.id],
    );
    assert.deepEqual(
      asMember(() => service.settings().people.map(p => p.id)),
      [mine.id],
    );
    // The member's code starts the member's wait; the household is told whose it is.
    await service.request({ code: mine.code }, 'a');
    assert.equal(told.at(-1).kind, 'requested');
    assert.equal(told.at(-1).holder, 'Alex');
    assert.deepEqual(service.waiting(), []);
    assert.equal(asMember(() => service.waiting()).length, 1);
    // The admin's Stop is the admin's: the member's wait goes on.
    service.stop();
    assert.equal(asMember(() => service.waiting()).length, 1);
    assert.ok(
      store.activity.list().some(e => e.kind === 'release_requested' && e.person === 'Alex' && e.personId === 'm1'),
    );
    // Someone else's person is not theirs to change, renew, remove or see.
    for (const action of ['change', 'renew', 'remove']) {
      assert.throws(() => asMember(() => service[action]({ id: admins.id, sees: ['letter'] })), { status: 404 });
    }
    assert.equal(service.settings().people.length, 1);
    later(8 * DAY);
    const { summary } = await service.request({ code: mine.code }, 'a');
    const names = summary.accounts.map(a => a.name);
    assert.ok(names.includes('Their own savings') && names.includes('Shared account'), names.join());
    assert.ok(!names.includes('Everyday'));
    const bills = summary.recurring.map(r => r.name).join();
    assert.ok(/Gym/.test(bills) && !/Streaming/.test(bills), bills);
    // The admin's code still opens only the admin's wait.
    assert.equal((await service.request({ code: admins.code }, 'b')).stage, 'waiting');
    assert.equal(told.at(-1).holder, undefined);
    // Their member's list goes when they leave the household; their code then opens nothing.
    service.forget('m1');
    members.length = 0;
    await assert.rejects(service.request({ code: mine.code }, 'c'), { status: 403 });
  });
});

test('a joint account shows the person’s own part, and an unknown balance stays unknown', () =>
  withStore(async store => {
    const member = { id: 'synthetic-member', role: 'member', mode: 'me' };
    const joint = (id, kind, amount, more = {}) => ({
      id,
      kind,
      amount,
      name: id,
      institution: 'Synthetic Bank',
      currency: 'EUR',
      asOf: '2026-03-01',
      fx: '1',
      fxDate: '2026-03-01',
      owners: { admin: 75, 'synthetic-member': 25 },
      ...more,
    });
    store.save({
      ...emptyWorkspace(),
      accounts: [
        joint('cash', 'Cash', '1000.00'),
        joint('unread', 'Cash', '0.00', { balanceUnknown: true }),
        joint('loan', 'Debt', '4000.00'),
      ],
    });
    const { service, later } = setUp(store, { members: [{ id: member.id, name: 'Synthetic Member' }] });
    const { code } = asViewer(member, () => {
      service.save({ waitDays: 7 });
      return service.add({ name: 'Synthetic Beneficiary', sees: ['accounts', 'debts'] });
    });
    await service.request({ code });
    later(8 * DAY);
    const { summary } = await service.request({ code });
    assert.deepEqual(
      summary.accounts.map(a => [a.name, a.balance]),
      [
        ['cash', '250.00'],
        ['unread', null],
      ],
    );
    assert.equal(summary.debts[0].balance, '1000.00');
  }));

test('a code kept before its digest still works once, and gains the digest', async () => {
  await withStore(async store => {
    const { service } = setUp(store);
    const code = newCode();
    store.auth.put(BENEFICIARIES_KEY, {
      people: [
        {
          id: 'old',
          name: 'Sam',
          sees: ['letter'],
          code: hashPassword(codeOf(code)),
          createdAt: new Date(START).toISOString(),
        },
      ],
      letter: 'Hello',
      waitDays: 7,
      idleDays: null,
      seenAt: START,
      warned: [],
      requests: {},
    });
    assert.equal((await service.request({ code }, 'a')).stage, 'waiting');
    assert.match(store.auth.get(BENEFICIARIES_KEY).people[0].lookup, /^[0-9a-f]{64}$/);
    assert.equal((await service.request({ code }, 'a')).stage, 'waiting');
  });
});

test('the continuity kit: kept tidy, checked when saved, shown to whoever may see it, and asked about after a year', async () => {
  await withStore(async store => {
    store.save(workspace());
    const { service, later } = setUp(store);
    assert.deepEqual(service.settings().kit, { documents: [], contacts: [], backups: '', checkedAt: null });
    assert.equal(service.kitChecked(), null, 'nothing to check while it is empty');
    assert.throws(() => service.checkKit(), /Fill in the kit first/);
    const saved = service.save({
      kit: {
        documents: [
          { what: ' Will ', where: 'Blue folder, desk drawer' },
          { what: '', where: '' },
        ],
        contacts: [{ name: 'Alex Example', role: 'Lawyer', reach: 'alex@example.com' }],
        backups: 'Backup disk in the hall cupboard; its password is in the sealed envelope.',
      },
    });
    // Rows trimmed, empty ones dropped, each with an id; saving is checking.
    assert.equal(saved.kit.documents.length, 1);
    assert.equal(saved.kit.documents[0].what, 'Will');
    assert.ok(saved.kit.documents[0].id);
    assert.equal(saved.kit.checkedAt, new Date(START).toISOString());
    assert.throws(() => service.save({ kit: { documents: [{ what: 'x'.repeat(81), where: '' }] } }), /under 80/);
    assert.throws(() => service.save({ kit: { contacts: 'Alex' } }), /could not be read/);
    assert.throws(
      () => service.save({ kit: { documents: Array.from({ length: 31 }, (_, i) => ({ what: `d${i}`, where: '' })) } }),
      /at most 30 documents/,
    );

    // A row's own id is kept; one that isn't ours, or is already taken, is replaced.
    const ours = saved.kit.documents[0].id;
    const again = service.save({
      kit: {
        documents: [
          { id: ours, what: 'Will', where: 'Blue folder, desk drawer' },
          { id: ours, what: 'Deeds', where: 'Bank safe' },
          { id: 'x'.repeat(5000), what: 'Insurance', where: 'Email' },
        ],
        contacts: saved.kit.contacts,
        backups: saved.kit.backups,
      },
    });
    assert.equal(again.kit.documents[0].id, ours);
    assert.notEqual(again.kit.documents[1].id, ours);
    assert.match(again.kit.documents[2].id, /^[0-9a-f-]{36}$/);
    service.save({
      kit: { documents: [again.kit.documents[0]], contacts: saved.kit.contacts, backups: saved.kit.backups },
    });

    // A beneficiary sees it only when it is one of their parts, without row ids.
    const withKit = service.add({ name: 'Sam', sees: ['kit'] });
    const without = service.add({ name: 'Kim', sees: ['letter'] });
    service.save({ waitDays: 7 });
    await service.request({ code: withKit.code }, '10.0.0.9');
    await service.request({ code: without.code }, '10.0.0.8');
    later(7 * DAY);
    const open = await service.request({ code: withKit.code }, '10.0.0.9');
    assert.deepEqual(open.summary.kit, {
      documents: [{ what: 'Will', where: 'Blue folder, desk drawer' }],
      contacts: [{ name: 'Alex Example', role: 'Lawyer', reach: 'alex@example.com' }],
      backups: 'Backup disk in the hall cupboard; its password is in the sealed envelope.',
      checkedAt: new Date(START).toISOString(),
    });
    assert.equal((await service.request({ code: without.code }, '10.0.0.8')).summary.kit, undefined);

    // "Still right" moves the date on.
    later(DAY);
    assert.equal(service.checkKit().kit.checkedAt, new Date(START + 8 * DAY).toISOString());
    assert.deepEqual(service.kitChecked(), { checkedAt: START + 8 * DAY });
    // With sign-in turned off since, the kit isn't offered, so the inbox doesn't ask about it.
    assert.equal(setUp(store, { signIn: false }).service.kitChecked(), null);
  });
});

test('a notice no channel took is kept and tried again until one does, or until it says nothing any more', async () => {
  await withStore(async store => {
    let at = START;
    let reachable = false;
    const tried = [];
    const make = () =>
      createBeneficiaries(store, {
        now: () => at,
        signInOn: () => true,
        announce: async (kind, values) => {
          tried.push([kind, values.days ?? values.name ?? null]);
          return reachable ? 1 : 0;
        },
      });
    const service = make();
    service.save({ waitDays: 14, idleDays: 60 });
    const { code } = service.add({ name: 'Sam', sees: ['accounts'] });
    const { code: other } = service.add({ name: 'Alex', sees: ['accounts'] });
    await service.request({ code }, '10.0.0.9');
    await service.tick();
    // Kept through a restart, sent once when a channel answers, and not again.
    reachable = true;
    await make().tick();
    await service.tick();
    assert.deepEqual(tried, Array(3).fill(['requested', 'Sam']));

    // Stopped before anyone could be told: there is nothing left to say.
    reachable = false;
    await service.request({ code: other }, '10.0.0.9');
    service.stop();
    tried.length = 0;
    reachable = true;
    await service.tick();
    assert.deepEqual(tried, []);

    // An inactivity warning says the days left when it gets through.
    reachable = false;
    at += 46 * DAY;
    await service.tick();
    reachable = true;
    at += 3 * DAY;
    await service.tick();
    assert.deepEqual(tried, [
      ['idle', 14],
      ['idle', 11],
    ]);

    // Wrong codes too: the household hears of them once a channel answers.
    tried.length = 0;
    reachable = false;
    await assert.rejects(service.request({ code: newCode() }, '10.0.0.9'), { status: 403 });
    reachable = true;
    await service.tick();
    await service.tick();
    assert.deepEqual(tried, Array(2).fill(['refused', null]));
  });
});

test('wrong tries count per IPv6 network, however its addresses are written', () => {
  assert.equal(addressKey('2001:db8::1'), addressKey('2001:db8:0:0:ffff::2'));
  assert.equal(addressKey('2001:0DB8::1%en0'), addressKey('2001:db8::9'));
  assert.notEqual(addressKey('2001:db8::1'), addressKey('2001:db8:0:1::1'));
  assert.equal(addressKey('::ffff:10.0.0.9'), '10.0.0.9');
});
