// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Beneficiaries (docs/beneficiaries.md): people someone in the household names, who can read a summary of that
// person's money after a waiting period they are told about and can stop. The admin and every member keep their own
// list, wait and letter. Read-only: no sign-in, no credentials, no changes. Kept in the sign-in store with the release
// codes (as hashes), never in backups or exports.
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { DAY } from '../../shared/core/period.mjs';
import { createReadTools } from '../assistant/readtools.mjs';
import { addressKey } from '../lib/address.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept, orNone } from '../lib/kept.mjs';
import { checkPassword, hashPassword } from './people.mjs';
import { asViewer, currentViewer } from './viewer.mjs';

export const BENEFICIARIES_KEY = kept(
  'beneficiaries',
  'beneficiaries',
  v => isObject(v) && orNone(v.people, isRecords) && orNone(v.requests, isObject),
  { prefix: true, apart: true },
);
const ADMIN = 'admin';
/** Where one person's beneficiaries are kept: the admin's under the first key, a member's beside it. */
export const beneficiariesKey = holder => (holder === ADMIN ? BENEFICIARIES_KEY : `${BENEFICIARIES_KEY}:${holder}`);
/** How long a summary stays open once the wait has passed. */
const OPEN_DAYS = 30;
const MAX_PEOPLE = 5;
const MAX_LETTER = 8000;
export const PARTS = ['accounts', 'investments', 'debts', 'recurring', 'letter', 'kit'];
// The continuity kit: where things are and who to call, short enough to print. Never a password or a code.
const KIT = {
  documents: { max: 30, fields: { what: 80, where: 200 } },
  contacts: { max: 20, fields: { name: 60, role: 60, reach: 120 } },
};
const MAX_BACKUPS_NOTE = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAIT = { min: 7, max: 90, usual: 14 };
const IDLE = { min: 60, max: 365 };
/** Days before an inactivity start when the person is warned. */
const WARN_DAYS = [14, 7, 1];
// 31 letters and digits, none easily taken for another (no 0/O, 1/I/L): 24 of them are about 119 bits.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'.split('');
const CODE_LENGTH = 24;
const TRIES_PER_HOUR = 5; // wrong ones, per address (an IPv6 address by its /64)
// Wrong ones from every address together: a short brake against a flood. The right code is never held back.
const TRIES_IN_ALL = 30; // in ten minutes, then a minute's pause
const MAX_ADDRESSES = 10_000;
// Compared against when no code matches, so how long an answer takes says nothing about whether one did.
const NOBODY = hashPassword('nobody-is-named-here');
// A release code has about 119 random bits, so a plain digest finds its slot safely: then one slow check, whoever's it is.
const lookupOf = plain => createHash('sha256').update(`olvos-release:${plain}`).digest('hex');

/** A new release code, shown once, in groups of four. */
export function newCode(bytes = randomBytes) {
  const out = [];
  // Rejection sampling keeps every character equally likely (31 doesn't divide 256).
  while (out.length < CODE_LENGTH) {
    for (const byte of bytes(CODE_LENGTH)) {
      if (byte < 248 && out.length < CODE_LENGTH) out.push(ALPHABET[byte % ALPHABET.length]);
    }
  }
  return out.join('').replace(/(.{4})(?!$)/g, '$1-');
}
/** A code as typed (any case, spaces or dashes) in the form it is kept as, or null. */
export function codeOf(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const plain = value.toUpperCase().replace(/[\s-]/g, '');
  return plain.length === CODE_LENGTH && [...plain].every(c => ALPHABET.includes(c)) ? plain : null;
}

const blank = () => ({
  people: [],
  letter: '',
  kit: { documents: [], contacts: [], backups: '', checkedAt: null },
  waitDays: WAIT.usual,
  idleDays: null,
  seenAt: null,
  warned: [],
  requests: {},
  unsent: [], // notices no channel has taken yet
});
/** A kit as typed: rows trimmed, empty rows dropped, every field within its length. Throws on anything else. */
export function cleanKit(input) {
  if (!input || typeof input !== 'object') throw fail('The kit could not be read.');
  const out = {};
  for (const [list, { max, fields }] of Object.entries(KIT)) {
    const rows = input[list] ?? [];
    if (!Array.isArray(rows)) throw fail('The kit could not be read.');
    const kept = [];
    const ids = new Set();
    for (const row of rows) {
      const clean = {};
      for (const [field, limit] of Object.entries(fields)) {
        const value = typeof row?.[field] === 'string' ? row[field].trim() : '';
        if (value.length > limit) throw fail(`Keep each entry under ${limit} characters.`);
        clean[field] = value;
      }
      if (Object.values(clean).some(Boolean)) {
        // A row keeps the id it was given only when it is one of ours and not already taken.
        const id = typeof row?.id === 'string' && UUID.test(row.id) && !ids.has(row.id) ? row.id : randomUUID();
        ids.add(id);
        kept.push({ id, ...clean });
      }
    }
    if (kept.length > max) throw fail(`List at most ${max} ${list}.`);
    out[list] = kept;
  }
  const backups = typeof input.backups === 'string' ? input.backups.trim() : '';
  if (backups.length > MAX_BACKUPS_NOTE) throw fail(`Keep the backup note under ${MAX_BACKUPS_NOTE} characters.`);
  out.backups = backups;
  return out;
}
/** A notice to send, with the people whose wait it is about. */
const newNotice = (kind, values, people = []) => ({ id: randomUUID(), kind, values, people });
const kitFilled = kit => kit.documents.length > 0 || kit.contacts.length > 0 || kit.backups !== '';

const wholeIn = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;

/**
 * @param {object} store
 * @param {{
 *   now?: () => number,
 *   signInOn: () => boolean,
 *   announce?: (kind: string, values: object) => Promise<number>,
 *   members?: () => { id: string, name: string }[],
 * }} options `announce` gets `holder` (a member's name; none for the admin) and says how many
 *   channels took it; `members` lists the household's
 *   members, whose lists count as long as they are in it
 */
export function createBeneficiaries(
  store,
  { now = () => Date.now(), signInOn, announce = async () => 0, members = () => [], tools = createReadTools(store) },
) {
  // Every call acts for the person signed in; with no one (sign-in off, the server's own work) that is the admin.
  const me = () => currentViewer()?.id ?? ADMIN;
  const holders = () => [ADMIN, ...members().map(member => member.id)];
  const holderName = holder =>
    holder === ADMIN ? null : (members().find(member => member.id === holder)?.name ?? null);
  const state = (holder = me()) => ({ ...blank(), ...store.auth.get(beneficiariesKey(holder)) });
  const write = (value, holder = me()) => store.auth.put(beneficiariesKey(holder), value);
  // In the activity record a member's entries carry who they are, so they see their own.
  const record = (kind, detail, holder = me()) => {
    const person = holderName(holder);
    store.activity.record(kind, { ...detail, ...(person ? { person, personId: holder } : {}) });
  };
  const tries = new Map();
  let refusedRecent = [];
  let toldRefusedAt = 0;
  let refusedUnsent = false;
  const sending = new Set(); // ids of the notices on their way, so a tick doesn't send one twice
  const lastSeenWrite = new Map();

  /** Where a person's request stands: none, waiting until `opensAt`, open until `until`, or closed (start again). */
  function stage(request, at = now()) {
    if (!request) return 'none';
    if (at < request.opensAt) return 'waiting';
    return at < request.opensAt + OPEN_DAYS * DAY ? 'open' : 'closed';
  }
  const visible = saved => ({
    available: signInOn(),
    letter: saved.letter,
    kit: { ...saved.kit, checkedAt: saved.kit.checkedAt ? new Date(saved.kit.checkedAt).toISOString() : null },
    waitDays: saved.waitDays,
    idleDays: saved.idleDays,
    people: saved.people.map(p => {
      const request = saved.requests[p.id];
      const now_ = stage(request);
      return {
        id: p.id,
        name: p.name,
        sees: p.sees,
        createdAt: p.createdAt,
        request:
          now_ === 'waiting' || now_ === 'open'
            ? { stage: now_, at: new Date(request.at).toISOString(), opensAt: new Date(request.opensAt).toISOString() }
            : null,
      };
    }),
  });
  const ready = () => {
    if (!signInOn()) throw fail('Set up sign-in first: without it, anyone who reaches Olvos already sees everything.');
  };
  const cleanSees = sees => {
    if (!Array.isArray(sees) || !sees.length || sees.some(part => !PARTS.includes(part))) {
      throw fail('Choose what they will see.');
    }
    return PARTS.filter(part => sees.includes(part));
  };
  const cleanName = name => {
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 60) throw fail('Give them a name of up to 60 characters.');
    return label;
  };
  const begin = (saved, person, at, reason) => {
    saved.requests[person.id] = { at, opensAt: at + saved.waitDays * DAY, reason, reminded: [] };
  };

  /** Whether at least one channel took the notice. */
  async function tell(kind, values, holder = null) {
    try {
      const whose = holder && holderName(holder);
      return (await announce(kind, whose ? { ...values, holder: whose } : values)) > 0;
    } catch {
      return false;
    }
  }
  /** Whether a notice still says something: a wait that was stopped or has passed needs none. */
  const stillDue = (saved, { kind, values, people = [] }) =>
    kind === 'idle' ? now() < values.startsAt : people.some(id => stage(saved.requests[id], now()) === 'waiting');
  /** Sends what hasn't reached anyone yet. A notice no channel takes is kept, and tried again on the next tick. */
  async function sendUnsent(holder) {
    for (const notice of state(holder).unsent) {
      if (sending.has(notice.id) || !stillDue(state(holder), notice)) continue;
      const { kind, values } = notice;
      const days = kind === 'idle' ? Math.min(values.days, Math.ceil((values.startsAt - now()) / DAY)) : null;
      sending.add(notice.id);
      try {
        if (!(await tell(kind, days === null ? values : { ...values, days }, holder))) continue;
        // Read again: someone may have asked, or stopped it, while it was on its way.
        const saved = state(holder);
        write({ ...saved, unsent: saved.unsent.filter(other => other.id !== notice.id) }, holder);
      } finally {
        sending.delete(notice.id);
      }
    }
  }
  async function tellRefused() {
    refusedUnsent = !(await tell('refused', {}));
  }

  // Wrong release codes count against their address and briefly against the household-wide limit.
  function checkTries(address) {
    const at = now();
    refusedRecent = refusedRecent.filter(t => t > at - 10 * 60_000);
    const mine = (tries.get(address) ?? []).filter(t => t > at - 3_600_000);
    if (mine.length) tries.set(address, mine);
    else tries.delete(address);
    const flooded = refusedRecent.length >= TRIES_IN_ALL && at - refusedRecent.at(-1) < 60_000;
    if (mine.length >= TRIES_PER_HOUR || flooded) throw fail('Too many tries. Try again later.', 429);
  }
  async function refused(address) {
    const at = now();
    if (!tries.has(address) && tries.size >= MAX_ADDRESSES) tries.delete(tries.keys().next().value);
    tries.set(address, [...(tries.get(address) ?? []), at]);
    refusedRecent.push(at);
    store.activity.record('release_refused', { from: address });
    // At most once an hour, so wrong tries can't be used to flood anyone's phone. Whose code it was meant to be isn't
    // known, so the household is told.
    if (at - toldRefusedAt > 3_600_000) {
      toldRefusedAt = at;
      await tellRefused();
    }
    return fail('That release code isn’t one Olvos knows.', 403);
  }
  async function personOf(code, client) {
    if (!signInOn()) throw fail('Not found.', 404);
    // Anything not shaped like a code is no try at all: the shape is public, and it doesn't count against anyone.
    const plain = codeOf(code);
    if (!plain) throw fail('A release code has 24 letters and digits.');
    const address = addressKey(client);
    // Found by its digest among everyone's, then one slow check against it (or against no one).
    const lookup = lookupOf(plain);
    let found = null;
    for (const holder of holders()) {
      const saved = state(holder);
      const person = saved.people.find(p => p.lookup === lookup);
      if (person && !found) found = { holder, saved, person };
    }
    // The limits are for wrong codes: a right one always gets through, however many wrong ones are tried meanwhile.
    // (Whether it matched shows in the answer anyway, so skipping them for it tells no one anything.)
    // A digest of a code this long is proof enough: the slow check would only let a holder keep the server busy.
    if (found) return found;
    checkTries(address);
    // Codes made before the digest was kept are checked the slow way, each time, and gain their digest once matched.
    for (const holder of holders()) {
      const saved = state(holder);
      for (const person of saved.people.filter(p => !p.lookup)) {
        if (checkPassword(plain, person.code) && !found) {
          person.lookup = lookup;
          write(saved, holder);
          found = { holder, saved, person };
        }
      }
    }
    if (!checkPassword(plain, found?.person.code ?? NOBODY) || !found) throw await refused(address);
    return found;
  }

  function summary(person, saved, holder) {
    // Their own view: their accounts and their part of joint ones, never anyone else's own.
    const viewer = { id: holder, role: holder === ADMIN ? 'admin' : 'member', mode: 'me' };
    return asViewer(viewer, () => {
      const sees = new Set(person.sees);
      const out = { name: person.name, at: new Date(now()).toISOString() };
      const byId = new Map(store.accounts().accounts.map(a => [a.id, a]));
      const listed = sees.has('accounts') || sees.has('debts') ? tools.call('accounts', {}).accounts : [];
      const row = account => ({
        institution: byId.get(account.id)?.institution ?? null,
        name: account.name,
        kind: account.kind,
        currency: account.currency,
        // Their part of a joint account, as everywhere in Olvos.
        balance: account.ownedBalance,
        asOf: byId.get(account.id)?.asOf ?? null,
      });
      if (sees.has('accounts')) out.accounts = listed.filter(a => a.kind !== 'Debt').map(row);
      if (sees.has('debts')) out.debts = listed.filter(a => a.kind === 'Debt').map(row);
      if (sees.has('investments')) {
        const names = new Map(
          listed.length ? listed.map(a => [a.id, a.name]) : [...byId].map(([id, a]) => [id, a.name]),
        );
        const { holdings, currency } = tools.call('holdings', {});
        out.investments = holdings.map(h => ({
          account: names.get(h.accountId) ?? null,
          name: h.name,
          symbol: h.symbol,
          value: h.value,
          currency,
        }));
      }
      if (sees.has('recurring')) {
        const { items } = tools.call('upcoming_bills', {});
        out.recurring = items.map(item => ({
          name: item.name,
          next: item.date,
          amount: item.amount,
          currency: item.currency,
        }));
      }
      if (sees.has('letter')) out.letter = saved.letter;
      if (sees.has('kit') && kitFilled(saved.kit)) {
        const { documents, contacts, backups, checkedAt } = saved.kit;
        out.kit = {
          documents: documents.map(({ what, where }) => ({ what, where })),
          contacts: contacts.map(({ name, role, reach }) => ({ name, role, reach })),
          backups,
          checkedAt: checkedAt ? new Date(checkedAt).toISOString() : null,
        };
      }
      return out;
    });
  }

  return {
    /** For Settings, the signed-in person's own: never a code or its hash. */
    settings() {
      store.auth.mustRead(beneficiariesKey(me()));
      return visible(state());
    },
    /** Their letter, waiting period and inactivity start. */
    save(input = {}) {
      ready();
      const saved = state();
      if (input.letter !== undefined) {
        if (typeof input.letter !== 'string' || input.letter.length > MAX_LETTER) {
          throw fail(`Keep the letter under ${MAX_LETTER} characters.`);
        }
        saved.letter = input.letter;
      }
      if (input.kit !== undefined) {
        // Saving it is looking at it: the kit counts as checked today.
        saved.kit = { ...cleanKit(input.kit), checkedAt: now() };
      }
      if (input.waitDays !== undefined) {
        if (!wholeIn(input.waitDays, WAIT)) throw fail(`Choose a wait of ${WAIT.min} to ${WAIT.max} days.`);
        saved.waitDays = input.waitDays;
      }
      if (input.idleDays !== undefined) {
        if (input.idleDays !== null && !wholeIn(input.idleDays, IDLE)) {
          throw fail(`Choose ${IDLE.min} to ${IDLE.max} days, or none.`);
        }
        saved.idleDays = input.idleDays;
        saved.warned = [];
      }
      saved.seenAt ??= now();
      write(saved);
      return visible(saved);
    },
    /** The kit was looked at and is still right. */
    checkKit() {
      ready();
      const saved = state();
      if (!kitFilled(saved.kit)) throw fail('Fill in the kit first.');
      saved.kit = { ...saved.kit, checkedAt: now() };
      write(saved);
      return visible(saved);
    },
    /** When the signed-in person's kit was last checked, if it has anything in it; for the inbox. */
    kitChecked() {
      // Without sign-in the kit isn't offered, so nothing is asked about it.
      if (!signInOn()) return null;
      const saved = state();
      return kitFilled(saved.kit) ? { checkedAt: saved.kit.checkedAt } : null;
    },
    /** Names someone; their release code is in the answer and nowhere else. */
    add({ name, sees } = {}) {
      ready();
      const saved = state();
      const label = cleanName(name);
      if (saved.people.length >= MAX_PEOPLE) throw fail(`Name at most ${MAX_PEOPLE} people.`);
      if (saved.people.some(p => p.name.toLowerCase() === label.toLowerCase())) throw fail('Someone has that name.');
      const code = newCode();
      const person = {
        id: randomUUID(),
        name: label,
        sees: cleanSees(sees),
        code: hashPassword(codeOf(code)),
        lookup: lookupOf(codeOf(code)),
        createdAt: new Date(now()).toISOString(),
      };
      saved.people.push(person);
      saved.seenAt ??= now();
      write(saved);
      record('beneficiary_added', { name: label });
      return { ...visible(saved), code, id: person.id };
    },
    change({ id, sees } = {}) {
      const saved = state();
      const person = saved.people.find(p => p.id === id);
      if (!person) throw fail('That person isn’t named.', 404);
      person.sees = cleanSees(sees);
      write(saved);
      return visible(saved);
    },
    /** A new code; the old one stops working at once, and any request made with it ends. */
    renew({ id } = {}) {
      ready();
      const saved = state();
      const person = saved.people.find(p => p.id === id);
      if (!person) throw fail('That person isn’t named.', 404);
      const code = newCode();
      person.code = hashPassword(codeOf(code));
      person.lookup = lookupOf(codeOf(code));
      delete saved.requests[id];
      write(saved);
      record('beneficiary_code', { name: person.name });
      return { ...visible(saved), code, id };
    },
    remove({ id } = {}) {
      const saved = state();
      const person = saved.people.find(p => p.id === id);
      if (!person) throw fail('That person isn’t named.', 404);
      saved.people = saved.people.filter(p => p.id !== id);
      delete saved.requests[id];
      write(saved);
      record('beneficiary_removed', { name: person.name });
      return visible(saved);
    },
    /** Stops every waiting or open request for the signed-in person's summary. */
    stop() {
      const saved = state();
      const stopped = Object.keys(saved.requests).filter(id => ['waiting', 'open'].includes(stage(saved.requests[id])));
      saved.requests = {};
      saved.seenAt = now();
      saved.warned = [];
      saved.unsent = [];
      write(saved);
      if (stopped.length) record('release_stopped', { count: stopped.length });
      return visible(saved);
    },
    /** Someone opened Olvos: their inactivity start counts from now. Written at most hourly per person. */
    seen(holder = me()) {
      if (!holders().includes(holder) || now() - (lastSeenWrite.get(holder) ?? 0) < 3_600_000) return;
      const saved = store.auth.get(beneficiariesKey(holder));
      if (!saved) return;
      lastSeenWrite.set(holder, now());
      const unsent = (saved.unsent ?? []).filter(notice => notice.kind !== 'idle');
      write({ ...saved, seenAt: now(), warned: [], unsent }, holder);
    },
    /** A member left the household: their beneficiaries, codes and letter go with them. */
    forget(holder) {
      if (holder === ADMIN) return;
      store.auth.delete(beneficiariesKey(holder));
      lastSeenWrite.delete(holder);
    },
    /** Used by a beneficiary: starts the wait, or (once it has passed) opens the summary. */
    async request({ code } = {}, client = 'unknown') {
      const { holder, saved, person } = await personOf(code, client);
      const at = now();
      const current = stage(saved.requests[person.id], at);
      if (current === 'none' || current === 'closed') {
        begin(saved, person, at, 'code');
        const { opensAt } = saved.requests[person.id];
        saved.unsent.push(newNotice('requested', { name: person.name, opensAt }, [person.id]));
        write(saved, holder);
        record('release_requested', { name: person.name, from: client }, holder);
        await sendUnsent(holder);
        return { stage: 'waiting', opensAt: new Date(opensAt).toISOString() };
      }
      const request = saved.requests[person.id];
      if (current === 'waiting') return { stage: 'waiting', opensAt: new Date(request.opensAt).toISOString() };
      record('release_read', { name: person.name, from: client }, holder);
      return {
        stage: 'open',
        until: new Date(request.opensAt + OPEN_DAYS * DAY).toISOString(),
        summary: summary(person, saved, holder),
      };
    },
    /** Reminders during a wait, and the inactivity start; run with the other scheduled work. */
    async tick() {
      if (!signInOn()) return;
      if (refusedUnsent) await tellRefused();
      for (const holder of holders()) await tickFor(holder);
    },
    /** For every page: who is waiting to read the signed-in person's summary, so Stop is always one press away. */
    waiting() {
      return visible(state())
        .people.filter(p => p.request)
        .map(p => ({ id: p.id, name: p.name, ...p.request }));
    },
  };

  async function tickFor(holder) {
    const saved = store.auth.get(beneficiariesKey(holder));
    if (!saved) return;
    const next = { ...blank(), ...saved };
    const at = now();
    // Everything due is marked and written first, then told: a request arriving meanwhile isn't written over.
    const kept = next.unsent.filter(unsent => stillDue(next, unsent));
    const due = [];
    for (const person of next.people) {
      const request = next.requests[person.id];
      if (stage(request, at) !== 'waiting') continue;
      // Halfway through, and the day before it opens; after a pause in the server's work, one reminder, not two.
      const marks = [
        ['half', request.at + (request.opensAt - request.at) / 2],
        ['last', request.opensAt - DAY],
      ].filter(([mark, when]) => at >= when && !request.reminded.includes(mark));
      if (marks.length) {
        request.reminded.push(...marks.map(([mark]) => mark));
        due.push(newNotice('reminder', { name: person.name, opensAt: request.opensAt }, [person.id]));
      }
    }
    if (next.idleDays && next.seenAt && next.people.length) {
      const startsAt = next.seenAt + next.idleDays * DAY;
      // Only the nearest warning due: missed earlier ones aren't sent all at once.
      const warnings = WARN_DAYS.filter(
        days => at >= startsAt - days * DAY && at < startsAt && !next.warned.includes(days),
      );
      if (warnings.length) {
        next.warned.push(...warnings);
        due.push(newNotice('idle', { days: Math.min(...warnings), startsAt }));
      }
      if (at >= startsAt) {
        const started = [];
        for (const person of next.people) {
          if (['waiting', 'open'].includes(stage(next.requests[person.id], at))) continue;
          begin(next, person, at, 'idle');
          record('release_requested', { name: person.name, from: 'inactivity' }, holder);
          started.push(person);
        }
        // One notice for everyone the wait started for.
        if (started.length) {
          const names = started.map(person => person.name).join(', ');
          const ids = started.map(person => person.id);
          due.push(newNotice('requested', { name: names, opensAt: at + next.waitDays * DAY }, ids));
        }
        // Counted again from here: a closed summary doesn't start another wait at once.
        next.seenAt = at;
        next.warned = [];
      }
    }
    // A later notice of the same kind about the same people says it better than one that never got out.
    const about = ({ kind, people = [] }) => `${kind}:${people.join()}`;
    const said = new Set(due.map(about));
    next.unsent = [...kept.filter(unsent => !said.has(about(unsent))), ...due];
    if (due.length || next.unsent.length !== (saved.unsent ?? []).length) write(next, holder);
    await sendUnsent(holder);
  }
}
