// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household's people: the admin signs in with the server's password or SSO; members set theirs from a one-time
// invite. Kept with the sign-in secrets, never in backups: after a restore, members are invited again.
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

import { DAY } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

export const PEOPLE_KEY = kept('people', 'household', holds('people', 'id', 'name'), { apart: true });
export const ADMIN = 'admin';
const INVITE_MS = DAY;
const MAX_MEMBERS = 12;
const MIN_PASSWORD = 12;
const hashId = value => createHash('sha256').update(value).digest('hex');

/** A password as stored: a random salt and the scrypt hash of the password with it. */
export function hashPassword(password, salt = randomBytes(16).toString('base64')) {
  return { salt, hash: scryptSync(password, salt, 32).toString('base64') };
}
export function checkPassword(password, stored) {
  if (!stored?.salt || !stored?.hash || typeof password !== 'string') return false;
  const expected = Buffer.from(stored.hash, 'base64');
  const actual = scryptSync(password, stored.salt, expected.length);
  return timingSafeEqual(actual, expected);
}

export function createPeople(store, { now = () => Date.now(), adminPassword = null } = {}) {
  const all = () => store.auth.get(PEOPLE_KEY)?.people ?? [];
  const write = people => store.auth.put(PEOPLE_KEY, { people });
  const visible = p => ({ id: p.id, name: p.name, role: p.role, createdAt: p.createdAt, joined: Boolean(p.password) });

  /** Every link given to this person stops working (the index holds each link's hash). */
  function revokeInvites(personId) {
    const prefix = `invite-of:${personId}:`;
    for (const entry of store.auth.list(prefix)) store.auth.delete(`invite:${entry.id.slice(prefix.length)}`);
    store.auth.deletePrefix(prefix);
  }

  /** A link for a member to set their password; it works once, for a day. Any earlier link stops working. */
  function invite(personId) {
    revokeInvites(personId);
    const token = randomBytes(24).toString('base64url');
    store.auth.put(`invite:${hashId(token)}`, { personId }, now() + INVITE_MS);
    store.auth.put(`invite-of:${personId}:${hashId(token)}`, { at: now() }, now() + INVITE_MS);
    return token;
  }

  return {
    list: () => all().map(visible),
    get: id => all().find(p => p.id === id) ?? null,
    /** Add a member by name; returns them and the invite token to pass on. */
    add({ name } = {}) {
      const label = typeof name === 'string' ? name.trim() : '';
      if (!label || label.length > 60) throw fail('Give them a name of up to 60 characters.');
      const people = all();
      if (people.length >= MAX_MEMBERS) throw fail(`A household has at most ${MAX_MEMBERS} members.`);
      if (people.some(p => p.name.toLowerCase() === label.toLowerCase())) {
        throw fail('Someone in the household has that name.');
      }
      const person = { id: randomUUID(), name: label, role: 'member', createdAt: new Date(now()).toISOString() };
      write([...people, person]);
      return { person: visible(person), token: invite(person.id) };
    },
    /** A new invite link; their password is cleared, so the old one stops working. */
    reinvite({ id } = {}) {
      const people = all();
      const person = people.find(p => p.id === id);
      if (!person) throw fail('That person is not in the household.', 404);
      // Their sessions end for good: those made before carry the old generation.
      write(people.map(p => (p.id === id ? { ...p, password: undefined, totp: undefined, gen: (p.gen ?? 0) + 1 } : p)));
      return { person: visible({ ...person, password: undefined }), token: invite(id) };
    },
    remove({ id } = {}) {
      const people = all();
      if (!people.some(p => p.id === id)) throw fail('That person is not in the household.', 404);
      write(people.filter(p => p.id !== id));
      revokeInvites(id);
      return { removed: true };
    },
    /** The member an unexpired invite is for, or null. */
    invited(token) {
      if (typeof token !== 'string' || !token) return null;
      const found = store.auth.get(`invite:${hashId(token)}`);
      const person = found && all().find(p => p.id === found.personId);
      return person ? visible(person) : null;
    },
    /** Set a member's password from their invite; the invite is used up. Returns the member. */
    accept({ token, password } = {}) {
      const id = `invite:${hashId(String(token ?? ''))}`;
      const found = store.auth.get(id);
      const people = all();
      const person = found && people.find(p => p.id === found.personId);
      if (!person) throw fail('This invite link has expired or was already used. Ask for a new one.', 410);
      if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
        throw fail(`Choose a password of at least ${MIN_PASSWORD} characters.`);
      }
      // Signing in finds the person by their password, so no two people may share one. Saying so tells them someone
      // uses it: that counts as a failed sign-in (auth.mjs) and uses up the link, so one invite is one guess at most.
      if (
        (adminPassword && password === adminPassword) ||
        people.some(p => p.id !== person.id && checkPassword(password, p.password))
      ) {
        store.auth.delete(id);
        throw Object.assign(
          fail('Someone in the household uses that password. Ask for a new invite and choose another.'),
          { taken: true },
        );
      }
      write(people.map(p => (p.id === person.id ? { ...p, password: hashPassword(password) } : p)));
      store.auth.delete(id);
      store.auth.deletePrefix(`invite-of:${person.id}:`);
      return visible({ ...person, password: true });
    },
    /** The member whose password this is, or null. */
    byPassword(password) {
      if (typeof password !== 'string' || !password) return null;
      return all().find(p => p.password && checkPassword(password, p.password)) ?? null;
    },
    /** A member's own two-factor state (sealed secret, recovery hashes), or a change to it. */
    factor: id => all().find(p => p.id === id)?.totp ?? null,
    setFactor(id, value) {
      write(all().map(p => (p.id === id ? { ...p, totp: value ?? undefined } : p)));
    },
  };
}
