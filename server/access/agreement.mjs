// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household agreement: which spending is shared and how it splits, a shared reserve, and who reviews which open
// questions. One copy for the household; any change is a proposal everyone else accepts. Its figures come only from
// the household's joint accounts (owned by everyone in it), so they are the same for each person and never show
// anyone's own payments; agreeing who reviews something gives nobody a view of it.
import { counts } from '../../shared/accounts/accountstatus.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import { currencies, minor, settled, spendingParts, toAmount } from '../../shared/core/domain.mjs';
import { ownersOf } from '../../shared/core/ownership.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept, orNone } from '../lib/kept.mjs';
import { ADMIN } from './people.mjs';
import { asServer, currentViewer } from './viewer.mjs';

export const AGREEMENT_KEY = kept(
  'household-agreement-v1',
  'agreement',
  v => isObject(v) && orNone(v.shared, isObject),
);
export const REVIEW_GROUPS = ['transactions', 'plans', 'data'];
const MAX_CATEGORIES = 40;
const MAX_ACCOUNTS = 10;
// Parts are kept to a hundredth of a percent and must add up to exactly 100.
const WHOLE = 10_000;

const blank = () => ({
  shared: { categories: [], split: 'equal', parts: {} },
  reserve: null,
  reviews: {},
  agreedAt: null,
  proposal: null,
});

/** A percent in hundredths: what parts are checked and counted in. */
const hundredths = percent => Math.round(percent * 100);

/** `value × percent / 100`, in minor units, rounded half away from zero (shares of money keep their cents). */
function partOf(value, percent) {
  const scaled = value * BigInt(hundredths(percent));
  const half = BigInt(WHOLE / 2);
  return scaled < 0n ? -((-scaled + half) / BigInt(WHOLE)) : (scaled + half) / BigInt(WHOLE);
}

/**
 * `total` split by `weights` in whole minor units that add up to it exactly: each takes its rounded-down part, and the
 * units left go one each to the largest remainders, the first in the household first on a tie.
 */
export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) return weights.map(() => 0n);
  const sign = total < 0n ? -1n : 1n;
  const whole = total * sign;
  const parts = weights.map(w => (whole * w) / sum);
  const order = weights
    .map((w, i) => ({ i, rest: (whole * w) % sum }))
    .sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : a.i - b.i));
  let left = whole - parts.reduce((a, b) => a + b, 0n);
  for (const { i } of order) {
    if (left <= 0n) break;
    parts[i] += 1n;
    left -= 1n;
  }
  return parts.map(p => p * sign);
}

/** An account that can hold the household's reserve: money held, counting today, and owned by everyone in it. */
export const reserveAccount = (account, ids, day) =>
  account.kind !== 'Debt' && counts(account, day) && ids.every(id => (ownersOf(account)[id] ?? 0) > 0);

/** A proposal's terms, checked against the household's people and the accounts that can hold a reserve. */
export function cleanTerms(input, people, reserveIds = new Set()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('The agreement could not be read.');
  const shared = input.shared ?? {};
  const categories = Array.isArray(shared.categories) ? shared.categories : [];
  if (categories.length > MAX_CATEGORIES) throw fail(`Share at most ${MAX_CATEGORIES} categories.`);
  const names = [];
  for (const name of categories) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) throw fail('Choose categories by name.');
    if (!names.includes(name.trim())) names.push(name.trim());
  }
  const split = shared.split === 'custom' ? 'custom' : 'equal';
  const parts = {};
  if (split === 'custom') {
    const given = shared.parts && typeof shared.parts === 'object' && !Array.isArray(shared.parts) ? shared.parts : {};
    if (Object.keys(given).some(id => !people.includes(id))) throw fail('Choose people from the household.');
    for (const id of people) {
      const part = given[id];
      if (!(typeof part === 'number' && Number.isFinite(part) && part >= 0 && part <= 100)) {
        throw fail('Give everyone a part from 0 to 100%.');
      }
      parts[id] = hundredths(part) / 100;
    }
    const total = Object.values(parts).reduce((sum, part) => sum + hundredths(part), 0);
    if (total !== WHOLE) throw fail('The parts add up to 100%.');
  }
  let reserve = null;
  if (input.reserve) {
    const { amount, currency, accountIds } = input.reserve;
    if (typeof currency !== 'string' || !Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
    let value;
    try {
      value = toAmount(minor(String(amount), currencies[currency]), currencies[currency]);
    } catch {
      throw fail('The reserve is an amount above 0.');
    }
    if (!(Number(value) > 0)) throw fail('The reserve is an amount above 0.');
    const ids = Array.isArray(accountIds) ? [...new Set(accountIds)] : [];
    // Only accounts everyone in the household owns: a reserve is shared, never one person's own account.
    if (!ids.length || ids.length > MAX_ACCOUNTS || ids.some(id => !reserveIds.has(id))) {
      throw fail('Choose joint accounts everyone in the household owns to hold the reserve.');
    }
    reserve = { amount: value, currency, accountIds: ids };
  }
  const reviews = {};
  for (const group of REVIEW_GROUPS) {
    const who = input.reviews?.[group];
    if (who === null || who === undefined || who === '') continue;
    if (!people.includes(who)) throw fail('Choose people from the household.');
    reviews[group] = who;
  }
  return { shared: { categories: names, split, parts }, reserve, reviews };
}

/** Whether a custom split still names exactly the household's people, adding up to 100. */
const partsFit = (shared, ids) =>
  shared.split !== 'custom' ||
  (ids.every(id => Object.hasOwn(shared.parts, id)) &&
    Object.keys(shared.parts).every(id => ids.includes(id)) &&
    Object.values(shared.parts).reduce((sum, part) => sum + hundredths(part), 0) === WHOLE);

/** Whether terms mention someone: a part of their own, or a review. */
const mentions = (terms, id) =>
  Object.hasOwn(terms.shared.parts ?? {}, id) || Object.values(terms.reviews ?? {}).includes(id);

const terms = saved => ({ shared: saved.shared, reserve: saved.reserve, reviews: saved.reviews });

/**
 * @param {object} store
 * @param {{ household: () => { available: boolean, people: { id: string, name: string | null, joined?: boolean }[] },
 *   now?: () => number, today?: () => string }} options
 */
export function createAgreement(store, { household, now = () => Date.now(), today = () => localDate() }) {
  const read = () => ({ ...blank(), ...(store.cache.get(AGREEMENT_KEY) ?? {}) });
  const write = value => store.cache.put(AGREEMENT_KEY, value);
  const me = () => currentViewer()?.id ?? ADMIN;
  // Only people who have joined take part: an invite nobody used yet neither agrees nor reviews.
  const members = () => {
    const found = household();
    return { available: found.available, people: found.people.filter(p => p.joined !== false) };
  };
  const ready = () => {
    const found = members();
    if (!found.available || found.people.length < 2) throw fail('A household agreement needs two people or more.', 409);
    return found.people.map(p => p.id);
  };
  /** A proposal whose proposer left is dropped; one that everyone in the household has accepted becomes the agreement. */
  function settle(saved, ids) {
    const proposal = saved.proposal;
    if (!proposal) return saved;
    if (!ids.includes(proposal.by)) return { ...saved, proposal: null };
    if (ids.every(id => proposal.accepted.includes(id))) {
      return { ...saved, ...proposal.terms, agreedAt: proposal.at, proposal: null };
    }
    return saved;
  }
  /** The stored agreement, settled against today's household and kept so. */
  function current(ids) {
    const saved = read();
    const next = settle(saved, ids);
    if (next !== saved) write(next);
    return next;
  }

  /**
   * This month's shared spending on the household's joint accounts, each part of it, and the reserve. Read as the
   * household, not as the reader: everyone in it owns these accounts, so everyone gets the same figures, and a refund
   * of a shared purchase counts wherever it was paid back to. Nothing of anyone's own accounts is returned.
   */
  function figures(saved, ids, { currency, rates }) {
    const day = today();
    const mine = me();
    const { accounts, rows } = asServer(() => ({
      accounts: store.accounts().accounts,
      rows: store.transactions.all(),
    }));
    const byId = new Map(accounts.map(a => [a.id, a]));
    const joint = new Set(
      accounts.filter(a => counts(a, day) && ids.every(id => (ownersOf(a)[id] ?? 0) > 0)).map(a => a.id),
    );
    const month = day.slice(0, 7);
    const shared = new Set(saved.shared.categories);
    const fits = partsFit(saved.shared, ids);
    const share = id =>
      saved.shared.split === 'custom' ? (saved.shared.parts[id] ?? 0) : ids.includes(id) ? 100 / ids.length : 0;
    const rowById = new Map(rows.map(t => [t.id, t]));
    let spent = 0n;
    let paid = 0n;
    let unknown = false;
    if (shared.size) {
      for (const t of rows) {
        if (!t.date.startsWith(month) || !settled(t)) continue;
        if (t.kind !== 'Expense' && !t.refundOf) continue;
        // A refund counts where its purchase was paid from, as everywhere else in Olvos.
        const from = t.refundOf ? rowById.get(t.refundOf)?.accountId : t.accountId;
        if (!joint.has(from)) continue;
        const account = byId.get(t.accountId);
        const parts = t.refundOf ? [{ category: t.category, amount: t.amount }] : spendingParts(t);
        for (const part of parts.filter(p => shared.has(p.category))) {
          try {
            const value = convertMinor(part.amount, account.currency, currency, rates) * (t.refundOf ? -1n : 1n);
            spent += value;
            paid += partOf(value, ownersOf(byId.get(from))[mine] ?? 0);
          } catch {
            unknown = true;
          }
        }
      }
    }
    const amount = value => (unknown ? null : toAmount(value, currencies[currency]));
    // Each part in whole cents, adding up to the shared total exactly.
    const weights = ids.map(id =>
      saved.shared.split === 'custom' ? BigInt(hundredths(saved.shared.parts[id] ?? 0)) : 1n,
    );
    const yourPart = fits && ids.includes(mine) ? allocate(spent, weights)[ids.indexOf(mine)] : null;
    let reserve = null;
    if (saved.reserve) {
      const held = saved.reserve.accountIds.map(id => byId.get(id));
      let total = 0n;
      // An account that left the household's joint ones (sold, made someone's own) leaves the reserve unknown.
      let known = held.length > 0 && held.every(account => account && reserveAccount(account, ids, day));
      for (const account of known ? held : []) {
        if (account.balanceUnknown) {
          known = false;
          continue;
        }
        try {
          const whole = convertMinor(account.amount, account.currency, saved.reserve.currency, rates);
          const inHousehold = Object.values(ownersOf(account)).reduce((sum, part) => sum + part, 0);
          total += partOf(whole, inHousehold);
        } catch {
          known = false;
        }
      }
      reserve = {
        target: saved.reserve.amount,
        currency: saved.reserve.currency,
        held: known ? toAmount(total, currencies[saved.reserve.currency]) : null,
      };
    }
    return {
      month,
      currency,
      spent: shared.size ? amount(spent) : null,
      yourPart: shared.size && yourPart !== null ? amount(yourPart) : null,
      youPaid: shared.size ? amount(paid) : null,
      share: share(mine),
      reserve,
    };
  }
  /** The accounts that can hold the reserve: the same list for everyone, since everyone owns them. */
  const reserveAccounts = ids => {
    const day = today();
    return asServer(() => store.accounts().accounts).filter(a => reserveAccount(a, ids, day));
  };

  return {
    /** The agreement, the open proposal, and the reader's figures; `available` false when there is no household. */
    get({ currency = 'EUR', rates = null } = {}) {
      const found = members();
      if (!found.available || found.people.length < 2) return { available: false };
      const ids = found.people.map(p => p.id);
      const saved = current(ids);
      return {
        available: true,
        me: me(),
        people: found.people.map(p => ({ id: p.id, name: p.name })),
        ...terms(saved),
        agreedAt: saved.agreedAt,
        proposal: saved.proposal,
        // A custom split that no longer names exactly the household (someone joined or left) needs new parts.
        partsFit: partsFit(saved.shared, ids),
        // Where a reserve can be held: accounts everyone in the household owns, that hold money and count today.
        jointAccounts: reserveAccounts(ids).map(a => ({ id: a.id, name: a.name, currency: a.currency })),
        figures: figures(saved, ids, { currency: Object.hasOwn(currencies, currency) ? currency : 'EUR', rates }),
      };
    },
    /** Proposes new terms; the proposer has accepted them, and they apply once everyone else has too. */
    propose(input) {
      const ids = ready();
      const clean = cleanTerms(input, ids, new Set(reserveAccounts(ids).map(a => a.id)));
      const saved = current(ids);
      // Each proposal has its own moment, so an answer always names the one that was seen.
      const at = Math.max(now(), (saved.proposal?.at ?? 0) + 1, (saved.agreedAt ?? 0) + 1);
      write(settle({ ...saved, proposal: { by: me(), at, terms: clean, accepted: [me()] } }, ids));
      return this.get(input);
    },
    /** Accepts or declines the open proposal; `at` names the one the person saw, so a newer one is never answered. */
    answer({ accept, at, currency, rates } = {}) {
      const ids = ready();
      const saved = current(ids);
      if (!saved.proposal || saved.proposal.at !== at) throw fail('That proposal has changed; look at it again.', 409);
      if (accept !== true) {
        write({ ...saved, proposal: null });
      } else if (!saved.proposal.accepted.includes(me())) {
        const proposal = { ...saved.proposal, accepted: [...saved.proposal.accepted, me()] };
        write(settle({ ...saved, proposal }, ids));
      }
      return this.get({ currency, rates });
    },
    /** Whether the reader has a proposal to answer, for the inbox. */
    waiting() {
      const found = members();
      if (!found.available || found.people.length < 2) return null;
      const proposal = current(found.people.map(p => p.id)).proposal;
      if (!proposal || proposal.accepted.includes(me())) return null;
      return { by: found.people.find(p => p.id === proposal.by)?.name ?? null, at: proposal.at };
    },
    /** Whether the agreed parts no longer fit the household, for the inbox: anyone can propose new ones. */
    partsOff() {
      const found = members();
      if (!found.available || found.people.length < 2) return false;
      const ids = found.people.map(p => p.id);
      const saved = current(ids);
      return saved.agreedAt !== null && !saved.proposal && !partsFit(saved.shared, ids);
    },
    /**
     * Someone left the household: they review nothing and their part goes (the others are asked for new parts). An open
     * proposal that gave them a part or a review is dropped, and so is their own.
     */
    forget(id) {
      if (!store.cache.get(AGREEMENT_KEY)) return;
      const saved = read();
      const reviews = Object.fromEntries(Object.entries(saved.reviews ?? {}).filter(([, who]) => who !== id));
      const { [id]: _gone, ...parts } = saved.shared.parts ?? {};
      const proposal =
        saved.proposal && (saved.proposal.by === id || mentions(saved.proposal.terms, id)) ? null : saved.proposal;
      const ids = members()
        .people.map(p => p.id)
        .filter(other => other !== id);
      write(settle({ ...saved, shared: { ...saved.shared, parts }, reviews, proposal }, ids));
    },
    /** Who reviews an inbox group, as agreed, when it is someone other than the reader: their name, or null. */
    reviewer(group) {
      const found = members();
      if (!found.available || found.people.length < 2) return null;
      const who = read().reviews?.[group];
      if (!who || who === me() || !found.people.some(p => p.id === who)) return null;
      return { id: who, name: found.people.find(p => p.id === who).name };
    },
  };
}
