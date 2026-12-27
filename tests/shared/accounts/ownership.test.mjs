// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Whose an account is: what each person and the household see, and at which share.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  accountsFor,
  householdShare,
  ownersOf,
  ownersProblem,
  viewerShare,
  visibleIds,
  withoutPerson,
} from '../../../shared/core/ownership.mjs';

const admin = { id: 'admin', role: 'admin', mode: 'me' };
const adminAll = { id: 'admin', role: 'admin', mode: 'household' };
const sam = { id: 'sam', role: 'member', mode: 'me' };
const samAll = { id: 'sam', role: 'member', mode: 'household' };

const whole = { id: 'a', name: 'Checking' };
const half = { id: 'b', name: 'Flat', share: 50 };
const joint = { id: 'c', name: 'Joint', owners: { admin: 50, sam: 50 } };
const samsOwn = { id: 'd', name: 'Sam ISA', owners: { sam: 100 } };
const partly = { id: 'e', name: 'With a friend', owners: { sam: 30 } };
const accounts = [whole, half, joint, samsOwn, partly];

test('an account without owners belongs to the admin at its share', () => {
  assert.deepEqual(ownersOf(whole), { admin: 100 });
  assert.deepEqual(ownersOf(half), { admin: 50 });
  assert.equal(householdShare(half), 50);
  assert.equal(householdShare(joint), 100);
  assert.equal(householdShare(partly), 30);
});

test('each person sees their own and joint accounts at their share', () => {
  assert.deepEqual(
    accountsFor(accounts, sam).map(a => [a.id, a.share]),
    [
      ['c', 50],
      ['d', undefined],
      ['e', 30],
    ],
  );
  assert.deepEqual(
    accountsFor(accounts, admin).map(a => [a.id, a.share]),
    [
      ['a', undefined],
      ['b', 50],
      ['c', 50],
    ],
  );
  assert.deepEqual([...visibleIds(accounts, sam)], ['c', 'd', 'e']);
});

test('only the admin has a household view, with each account at the household share', () => {
  assert.deepEqual(
    accountsFor(accounts, adminAll).map(a => [a.id, a.share]),
    [
      ['a', undefined],
      ['b', 50],
      ['c', undefined],
      ['d', undefined],
      ['e', 30],
    ],
  );
  assert.deepEqual(accountsFor(accounts, samAll), accountsFor(accounts, sam));
  assert.equal(viewerShare(samsOwn, admin), 0);
});

test('without a viewer (the server’s own jobs) every account is there, untouched', () => {
  assert.equal(accountsFor(accounts, null), accounts);
  assert.equal(visibleIds(accounts, null).size, accounts.length);
});

test('owners are people from the household with shares that add up to at most 100%', () => {
  assert.equal(ownersProblem(undefined), null);
  assert.equal(ownersProblem({ admin: 60, sam: 40 }, ['admin', 'sam']), null);
  assert.match(ownersProblem({}), /has to own/);
  assert.match(ownersProblem({ admin: 60, sam: 50 }), /more than 100/);
  assert.match(ownersProblem({ admin: 0 }), /above 0/);
  assert.match(ownersProblem({ admin: 50, ghost: 50 }, ['admin', 'sam']), /from the household/);
  assert.match(ownersProblem([]), /who owns/);
});

test('a person leaving the household passes their part to the admin', () => {
  assert.deepEqual(withoutPerson(joint, 'sam').owners, { admin: 100 });
  assert.deepEqual(withoutPerson(samsOwn, 'sam').owners, { admin: 100 });
  assert.deepEqual(withoutPerson(partly, 'sam').owners, { admin: 30 });
  assert.equal(withoutPerson(half, 'sam'), half);
});
