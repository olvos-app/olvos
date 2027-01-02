// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Applies categories to stored transactions: rules, the source's category, merchant code and known merchants
// (shared/cashflow/categories.mjs). Choices made by hand are never overwritten.
import { randomUUID } from 'node:crypto';

import {
  CATEGORIES,
  categorize,
  instantTransfer,
  MAX_SPLITS,
  normaliseText,
  ruleMatches,
  SPENDING_CATEGORIES,
  TRANSFER_CATEGORIES,
} from '../../shared/cashflow/categories.mjs';
import { tagsOf } from '../../shared/cashflow/tags.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, minor, owned, settled, shareOut, spendingParts, toAmount } from '../../shared/core/domain.mjs';
import { addDays, addMonthsClamped, DAY, localDate } from '../../shared/core/period.mjs';
import { titleCase } from '../../shared/core/text.mjs';
import { asServer, currentViewer } from '../access/viewer.mjs';
import { fail, refuse } from '../lib/errors.mjs';
import { isObject, isRecords, kept } from '../lib/kept.mjs';
import { unnamed } from '../sources/cardrows.mjs';
import { findRefunds, findTransfers, matchKey } from './matching.mjs';
import { groupByMerchant, learnPrefixes, matchText, merchantWords, prefixesByAccount, textOf } from './merchants.mjs';
import { findOneOffs } from './oneoffs.mjs';
import { cleanExpectBack } from './paybacks.mjs';

/** A category that means "between my own accounts" turns income/spending into a transfer, and back. */
function withKind(t, category) {
  const kind = t.originalKind ?? t.kind;
  if (TRANSFER_CATEGORIES.has(category) && kind !== 'Transfer') {
    // Money sent to a broker is "moved to investments"; everything else between own accounts is a transfer.
    const next =
      category === 'Investing' && (kind === 'Expense' || kind === 'Contribution') ? 'Contribution' : 'Transfer';
    if (next === kind) {
      // Already money moved to investments: it keeps its kind and drops a Transfer mark.
      const { originalKind: _wrong, ...rest } = t;
      return { ...rest, category, kind };
    }
    return { ...t, category, kind: next, originalKind: kind };
  }
  if (!TRANSFER_CATEGORIES.has(category) && t.originalKind) {
    const { originalKind, ...rest } = t;
    return { ...rest, category, kind: originalKind };
  }
  return { ...t, category };
}

const RULES = kept('categoryRules', 'categories', v => isRecords(v, 'text'));
const MAX_RULES = 500;
const DISMISSED = kept('matchesDismissed', 'categories', v => isObject(v) && Array.isArray(v.keys));
const CONFIRMED = kept('reviewConfirmed', 'categories', v => isObject(v) && typeof v.at === 'string');
/** Whether this is a moment as `addedAt` writes them. */
const isStamp = at =>
  typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(at) && Number.isFinite(Date.parse(at));
const NEW_DAYS = 60; // an old statement imported today isn't news
const SHOWN = 50;
// Real transfers (between own accounts, reported as such by the source) are never recategorised.
const fixedTransfer = t => (t.kind === 'Transfer' || t.kind === 'Contribution') && !t.originalKind;
/** Whether a transaction is waiting in the sorting inbox: no category, not left that way by hand, not a fixed transfer. */
export const isOpen = t => t.category === 'Uncategorized' && !t.categoryManual && !fixedTransfer(t);
const checkMatch = text => {
  if (text.length < 3 || text.length > 80) throw fail('Use 3–80 characters to match.');
  return text;
};

const AMOUNT = /^\d{1,12}(\.\d{1,8})?$/;
/** A rule's optional conditions, checked: a direction, an account, an amount range. Anything else is an error. */
export function conditionsOf(rule) {
  const out = {};
  if (rule?.kind !== undefined && rule.kind !== null && rule.kind !== '') {
    if (!['Expense', 'Income'].includes(rule.kind)) throw fail('A rule matches money in, money out, or both.');
    out.kind = rule.kind;
  }
  if (rule?.accountId) {
    if (typeof rule.accountId !== 'string' || rule.accountId.length > 120) {
      throw fail('Choose an account for the rule.');
    }
    out.accountId = rule.accountId;
  }
  for (const key of ['min', 'max']) {
    const value = rule?.[key];
    if (value === undefined || value === null || value === '') continue;
    const text = String(value).trim().replace(',', '.');
    if (!AMOUNT.test(text)) throw fail('Amounts in a rule are positive numbers, e.g. 50 or 12.99.');
    out[key] = text;
  }
  if (out.min !== undefined && out.max !== undefined && Number(out.min) > Number(out.max)) {
    throw fail('The smallest amount is larger than the largest.');
  }
  return out;
}

/** A rule may also give matching transactions a readable name ("Show as"); the bank's own text stays as it was. */
export function renameOf(rule) {
  const value = typeof rule?.rename === 'string' ? rule.rename.trim() : '';
  if (!value) return {};
  if (value.length > 60 || [...value].some(c => c.charCodeAt(0) < 32)) {
    throw fail('Use up to 60 characters for the name.');
  }
  return { rename: value };
}

/** A rule may also tag what it matches: one tag, up to 40 characters, shown and searched like a tag given by hand. */
export function tagOf(rule) {
  const value = typeof rule?.tag === 'string' ? rule.tag.trim() : '';
  if (!value) return {};
  if (value.length > 40 || [...value].some(c => c.charCodeAt(0) < 32)) {
    throw fail('Use up to 40 characters for the tag.');
  }
  return { tag: value };
}

/** The tags the rules give this transaction: every matching rule's, once each, in rule order. */
export function ruleTagsFor(t, rules) {
  const out = [];
  for (const rule of rules) {
    if (
      typeof rule.tag === 'string' &&
      rule.tag &&
      !out.some(tag => tag.toLocaleLowerCase() === rule.tag.toLocaleLowerCase()) &&
      ruleMatches(t, rule)
    ) {
      out.push(rule.tag);
    }
  }
  return out;
}
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The name a rule gives this transaction, if any rule that matches it renames. */
export function renamedBy(t, rules) {
  return rules.find(rule => rule.rename && ruleMatches(t, rule))?.rename ?? null;
}

const LEARNED = kept('category-learned-v1', 'categories', isObject);
const LEARNED_MOST = 2000;

export function createCategorization(store) {
  const rules = () => store.cache.get(RULES) || [];
  const learned = () => store.cache.get(LEARNED) || {};
  // A match joins two transactions: someone decides on it only when they see both, so half of a pair never changes alone.
  const seesBoth = (...ids) => {
    for (const id of ids) {
      if (!store.transactions.get(String(id)) && asServer(() => store.transactions.get(String(id)))) {
        throw fail('Transaction not found.', 404);
      }
    }
  };
  /** The row another is joined to, by what is stored: someone who can't see that one never undoes or replaces it. */
  const seesPartner = (t, ...named) => {
    const id = t.linkedTo ?? t.refundOf;
    if (!id || !asServer(() => store.transactions.get(id))) return;
    if (!store.transactions.get(id) || (named.length && !named.includes(id))) throw fail('Transaction not found.', 404);
  };
  // Every pay-back of the purchase counts, also those into accounts this viewer doesn't see.
  const checkPayBack = (back, purchase, currency) => {
    const places = currencies[currency] ?? 2;
    const others = asServer(() => store.transactions.all())
      .filter(t => t.refundOf === purchase.id && t.id !== back.id)
      .reduce((sum, t) => sum + minor(t.amount, places), 0n);
    if (others + minor(back.amount, places) > minor(purchase.amount, places)) {
      throw fail('That would pay back more than the purchase cost.');
    }
  };
  /** Money back as its purchase is sorted: the same category, or a part of each when the purchase is split. */
  const sortedAs = (back, purchase, places) => {
    const { splits: _old, refundWas: _was, ...rest } = back;
    const amounts = shareOut(minor(back.amount, places), spendingParts(purchase), places, () => 0n);
    const parts = spendingParts(purchase)
      .map(({ category }, i) => ({ category, amount: amounts[i] }))
      .filter(part => part.amount > 0n)
      .map(part => ({ ...part, amount: toAmount(part.amount, places) }));
    return {
      ...rest,
      refundOf: purchase.id,
      category: purchase.category,
      categoryManual: true,
      ...(purchase.splits && parts.length > 1 ? { splits: parts } : {}),
    };
  };
  /**
   * Save rows; money that paid back one of them follows how it is sorted now. A purchase that turns out to be a move
   * between own accounts makes the money back one too (`refundWas` remembers the link), until it is a purchase again.
   */
  function update(rows, stored = new Map(rows.map(t => [t.id, store.transactions.get(t.id)]))) {
    store.transactions.update(rows);
    const sortedBy = t => JSON.stringify([t.kind, t.category, t.splits ?? null]);
    const moved = new Map(
      rows.filter(t => stored.get(t.id) && sortedBy(stored.get(t.id)) !== sortedBy(t)).map(t => [t.id, t]),
    );
    if (!moved.size) return;
    // As the server: the money may have come back into an account this person doesn't see.
    asServer(() => {
      const currencyOf = new Map(store.accounts().accounts.map(a => [a.id, a.currency]));
      const follow = back => {
        const purchase = moved.get(back.refundOf ?? back.refundWas);
        if (!purchase) return [];
        if (purchase.kind === 'Expense') {
          if (!back.refundOf && back.category !== 'Internal transfer') return [];
          const { originalKind, ...rest } = back;
          const money = back.refundOf ? back : { ...rest, kind: originalKind ?? back.kind };
          return [sortedAs(money, purchase, currencies[currencyOf.get(back.accountId)] ?? 2)];
        }
        if (!back.refundOf) return [];
        const { refundOf, splits: _parts, ...rest } = back;
        return [{ ...withKind(rest, 'Internal transfer'), categoryManual: true, refundWas: refundOf }];
      };
      store.transactions.update(store.transactions.all().flatMap(follow));
    });
  }
  // What's asked about (queues, suggestions, counts) leaves out hidden accounts; rules still apply to every row.
  const shown = () => {
    const hidden = new Set(
      store
        .accounts()
        .accounts.filter(account => account.status === 'hidden')
        .map(account => account.id),
    );
    const all = store.transactions.all();
    return hidden.size ? all.filter(t => !hidden.has(t.accountId)) : all;
  };

  /** Re-categorise every transaction not categorised by hand, for the whole household. Returns how many changed. */
  function apply() {
    return asServer(applyAll);
  }
  /**
   * Merchants a provider sorted, the last resort. A two- or three-word name covers lines starting with it; a single
   * word only lines named that word alone, so a common first word never labels unrelated merchants.
   */
  function learnedLookup(all) {
    const known = new Map(Object.entries(learned()));
    if (!known.size) return () => null;
    const prefixes = prefixesByAccount(all);
    return t => {
      if ((t.originalKind ?? t.kind) !== 'Expense') return null;
      const words = merchantWords(textOf(t), prefixes.get(t.accountId));
      for (let n = Math.min(3, words.length); n >= 2; n--) {
        const found = known.get(words.slice(0, n).join(' '));
        if (found) return found;
      }
      return (words.length === 1 && known.get(words[0])) || null;
    };
  }
  /** A line its bank sent with no merchant at all: nothing in it can be matched or looked up. */
  const nameless = t => !t.counterparty && unnamed(t.description);
  /** An account's category for its nameless spending ("Card purchase"): after everything else, money out only. */
  function accountDefault() {
    const defaults = new Map(
      store
        .accounts()
        .accounts.filter(
          a => SPENDING_CATEGORIES.includes(a.unnamedCategory) && !TRANSFER_CATEGORIES.has(a.unnamedCategory),
        )
        .map(a => [a.id, a.unnamedCategory]),
    );
    if (!defaults.size) return () => null;
    return t => ((t.originalKind ?? t.kind) === 'Expense' && nameless(t) ? (defaults.get(t.accountId) ?? null) : null);
  }
  function applyAll() {
    // Without the saved rules every line would lose the category they gave it: nothing is re-sorted until they are read.
    if (store.cache.unreadable?.(RULES) || store.cache.unreadable?.(LEARNED)) return 0;
    const current = rules();
    const tagging = current.filter(rule => rule.tag);
    const changed = [];
    let recategorised = 0;
    const all = store.transactions.all();
    const fromLearned = learnedLookup(all);
    const fromAccount = accountDefault();
    for (const t of all) {
      let next = t;
      // A category chosen by hand stays; its rule tags still follow the rules.
      if (!t.categoryManual) {
        // The source's own category is kept as the input (sourceCategory), so rules can be undone later.
        const original = 'sourceCategory' in t ? t.sourceCategory : t.category === 'Uncategorized' ? null : t.category;
        const input = { ...t, category: original ?? undefined };
        const sorted = categorize(input, current);
        const category = sorted === 'Uncategorized' ? (fromLearned(input) ?? fromAccount(input) ?? sorted) : sorted;
        if (category !== t.category) recategorised++;
        // Also saved when only sourceCategory is new, or the kind doesn't follow from the category; not counted as a
        // change.
        if (category !== t.category || !('sourceCategory' in t) || withKind(t, category).kind !== t.kind) {
          next = withKind({ ...t, sourceCategory: original }, category);
        }
      } else if (t.category === 'Investing' && t.originalKind === 'Contribution' && t.kind !== 'Contribution') {
        // Chosen by hand as Investing: the category stays, the kind follows it.
        next = withKind(t, t.category);
      }
      const tags = ruleTagsFor(t, tagging);
      if (!sameList(tags, t.ruleTags ?? [])) {
        next = { ...next };
        if (tags.length) next.ruleTags = tags;
        else delete next.ruleTags;
      }
      if (next !== t) changed.push(next);
    }
    update(changed, new Map(all.map(t => [t.id, t])));
    return recategorised;
  }

  /** Remember `category` for every transaction containing `text` (newest rule first), then re-apply. */
  function addRule(text, category) {
    const others = rules().filter(r => r.text.toLowerCase() !== text.toLowerCase());
    store.cache.put(RULES, [{ text, category }, ...others].slice(0, MAX_RULES));
    return apply();
  }

  // A member sorts their own: everything they see that matches gets the category by hand, and no household rule is made.
  const member = () => currentViewer()?.role === 'member';
  // What a member's sorting replaced, by a token that lives a while in memory only, so Undo restores exactly that.
  const sorted = new Map();
  const UNDO_MS = 30 * 60_000;
  const UNDO_KEPT = 10; // for each person
  function sortLike(text, category) {
    const before = store.transactions
      .all()
      .filter(t => !t.categoryManual && !fixedTransfer(t) && ruleMatches(t, { text }) && t.category !== category);
    const changed = before.map(({ splits: _replaced, ...whole }) => ({
      ...withKind(whole, category),
      categoryManual: true,
    }));
    update(changed);
    for (const [key, entry] of sorted) if (Date.now() - entry.at > UNDO_MS) sorted.delete(key);
    const token = randomUUID();
    const viewer = currentViewer()?.id ?? null;
    const mine = [...sorted].filter(([, entry]) => entry.viewer === viewer).map(([key]) => key);
    for (const key of mine.slice(0, Math.max(0, mine.length - UNDO_KEPT + 1))) sorted.delete(key);
    // Only what Undo gives back, not the whole transactions.
    const was = before.map(t => ({
      id: t.id,
      category: t.category,
      kind: t.kind,
      originalKind: t.originalKind,
      splits: t.splits,
      refundOf: t.refundOf,
      linkedTo: t.linkedTo,
    }));
    sorted.set(token, { at: Date.now(), viewer, category, before: was });
    return { ids: changed.map(t => t.id), token };
  }

  /** What a rule for `text` (and any conditions) would cover: how many transactions, how many uncategorised, and examples. */
  function preview(text, category = null, conditions = {}) {
    const matched = store.transactions.all().filter(t => !fixedTransfer(t) && ruleMatches(t, { text, ...conditions }));
    const examples = [...new Set(matched.map(t => t.description))].slice(0, 4);
    return {
      match: text,
      count: matched.length,
      uncategorized: matched.filter(t => t.category === 'Uncategorized').length,
      // Chosen by hand: a rule never overrides these.
      manual: matched.filter(t => t.categoryManual && t.category !== category).length,
      examples,
    };
  }

  return {
    apply,
    /** The saved rules alone: cheap, for every page of transactions (list() also reads every transaction's tags). */
    rules,
    list: () => ({
      categories: CATEGORIES,
      spending: SPENDING_CATEGORIES,
      rules: rules(),
      // The categories are still there to choose from when the rules can't be read; their page says so.
      ...(store.cache.unreadable?.(RULES) ? { unreadable: true } : {}),
      tags: [...new Set(store.transactions.all().flatMap(t => tagsOf(t)))].sort(),
    }),
    /** Similar transactions by `id`'s shared merchant text (a suggested rule) or by `match`, with the rule's cover. */
    similar({ id, match }) {
      let text = String(match ?? '').trim();
      if (!text) {
        const t = store.transactions.get(String(id));
        if (!t) throw fail('Transaction not found.', 404);
        // The words this transaction shares with the rest of its merchant group (all branches), else its own.
        const own = store.transactions.all().filter(x => x.accountId === t.accountId);
        const prefixes = learnPrefixes(own.map(x => x.counterparty || x.description));
        const group = groupByMerchant(own, new Map([[t.accountId, prefixes]])).find(g =>
          g.items.some(x => x.id === t.id),
        );
        text = (group && group.items.length > 1 ? group.match : matchText(t, prefixes)) ?? '';
        if (!text) return { match: '', count: 0, uncategorized: 0, manual: 0, examples: [] };
      }
      return preview(checkMatch(text));
    },
    /** Suggested transfers and refunds that haven't been confirmed or rejected. */
    matches() {
      const all = shown();
      const dismissed = new Set(store.cache.get(DISMISSED)?.keys ?? []);
      const { accounts } = store.accounts();
      const names = new Map(accounts.map(a => [a.id, a.name]));
      const currencyOf = new Map(accounts.map(a => [a.id, a.currency]));
      const repaid = new Set(asServer(() => store.transactions.all()).flatMap(t => t.refundOf ?? []));
      const items = [...findTransfers(all, accounts), ...findRefunds(all, repaid)]
        .filter(m => !dismissed.has(matchKey(m.type, m.out.id, m.in.id)))
        .map(m => ({
          type: m.type,
          outId: m.out.id,
          inId: m.in.id,
          amount: m.out.amount,
          currency: currencyOf.get(m.out.accountId) ?? 'EUR',
          out: { date: m.out.date, description: m.out.description, account: names.get(m.out.accountId) },
          in: { date: m.in.date, description: m.in.description, account: names.get(m.in.accountId) },
        }));
      return { count: items.length, items };
    },
    /** Apply a person's decision. Both transactions are marked by hand, so re-categorising leaves them alone. */
    confirmMatch({ type, outId, inId }) {
      const out = store.transactions.get(String(outId));
      const back = store.transactions.get(String(inId));
      if (!out || !back) throw fail('Transaction not found.', 404);
      // Confirmed already, as by a second tab: what each was before is kept for Undo.
      if (type !== 'refund' && out.linkedTo === back.id && back.linkedTo === out.id) return { confirmed: true };
      if (type !== 'refund' && (out.linkedTo || back.linkedTo)) {
        throw refuse('One of these is already matched with another payment. Nothing was changed.', 'changed');
      }
      if (type === 'refund') {
        seesPartner(back);
        const currency = store.accounts().accounts.find(a => a.id === out.accountId)?.currency;
        checkPayBack(back, out, currency);
        update([{ ...sortedAs(back, out, currencies[currency] ?? 2), categoryBefore: back.category }]);
      } else {
        update(
          [out, back].map(t => ({
            ...withKind(t, 'Internal transfer'),
            categoryManual: true,
            linkedTo: t === out ? back.id : out.id,
            categoryBefore: t.category,
          })),
        );
      }
      return { confirmed: true };
    },
    /** Purchases a pay-back could repay: same currency, the year before, newest first, with what's repaid already. */
    payBackOptions({ id }) {
      const back = store.transactions.get(String(id));
      if (!back) throw fail('Transaction not found.', 404);
      const accounts = store.accounts().accounts;
      const currencyOf = t => accounts.find(a => a.id === t.accountId)?.currency;
      const names = new Map(accounts.map(a => [a.id, a.name]));
      const all = store.transactions.all();
      // Paid back already: booked money only; pending money in shows beside it.
      const repaid = (purchase, except, booked = true) =>
        all
          .filter(t => t.refundOf === purchase.id && t.id !== except && settled(t) === booked)
          .reduce((sum, t) => sum + Number(t.amount), 0);
      const describe = t => ({
        id: t.id,
        date: t.date,
        description: t.description,
        amount: t.amount,
        category: t.category,
        account: names.get(t.accountId),
        currency: currencyOf(t),
        paidBack: repaid(t, back.id).toFixed(currencies[currencyOf(t)] ?? 2),
        pendingBack: repaid(t, back.id, false).toFixed(currencies[currencyOf(t)] ?? 2),
      });
      const linked = back.refundOf ? store.transactions.get(back.refundOf) : null;
      const since = addDays(back.date, -365);
      const items =
        back.kind !== 'Income'
          ? []
          : all
              .filter(
                t =>
                  t.kind === 'Expense' &&
                  !t.pending &&
                  t.date <= back.date &&
                  t.date >= since &&
                  currencyOf(t) === currencyOf(back),
              )
              .sort((a, b) => b.date.localeCompare(a.date) || Number(b.amount) - Number(a.amount))
              .slice(0, 60)
              .map(describe);
      return { linked: linked ? describe(linked) : null, items };
    },
    /** Count money in as paying back (part of) a purchase: less spending in the purchase's category, like a refund. */
    payBack({ id, purchaseId }) {
      const back = store.transactions.get(String(id));
      const purchase = store.transactions.get(String(purchaseId));
      if (!back || !purchase) throw fail('Transaction not found.', 404);
      seesPartner(back);
      if (back.kind !== 'Income') throw fail('Only money in can pay back a purchase.');
      if (purchase.kind !== 'Expense') throw fail('Choose a purchase: money that went out.');
      if (purchase.date > back.date) throw fail('Money can only pay back a purchase made before it came in.');
      const accounts = store.accounts().accounts;
      const currency = accounts.find(a => a.id === purchase.accountId)?.currency;
      if (currency !== accounts.find(a => a.id === back.accountId)?.currency) {
        throw fail('Choose a purchase in the same currency as the money paid back.');
      }
      checkPayBack(back, purchase, currency);
      update([
        {
          ...sortedAs(back, purchase, currencies[currency] ?? 2),
          categoryBefore: back.refundOf ? back.categoryBefore : back.category,
        },
      ]);
      return { saved: true };
    },
    /** Undo a pay-back link: the money is income again, sorted by the rules. */
    unpayBack({ id }) {
      const back = store.transactions.get(String(id));
      if (!back) throw fail('Transaction not found.', 404);
      if (!back.refundOf) return { saved: true };
      seesPartner(back);
      const { refundOf: _refundOf, splits: _parts, categoryManual: _manual, categoryBefore: before, ...rest } = back;
      update([{ ...rest, category: before ?? rest.category }]);
      apply();
      return { saved: true };
    },
    undoMatch({ type, outId, inId }) {
      seesBoth(outId, inId);
      const rows = [outId, inId].map(id => store.transactions.get(String(id))).filter(Boolean);
      for (const t of rows) seesPartner(t, String(outId), String(inId));
      const restore = t => {
        const {
          refundOf: _refundOf,
          linkedTo: _linkedTo,
          categoryManual: _manual,
          categoryBefore: before,
          ...rest
        } = t;
        const { splits: _parts, ...whole } = rest;
        return type === 'refund'
          ? { ...whole, category: before ?? rest.category }
          : withKind(rest, before ?? 'Uncategorized');
      };
      update(rows.filter(t => t.refundOf || t.linkedTo).map(restore));
      return { undone: true };
    },
    dismissMatch({ type, outId, inId }) {
      seesBoth(outId, inId);
      const keys = store.cache.get(DISMISSED)?.keys ?? [];
      store.cache.put(DISMISSED, { keys: [...new Set([...keys, matchKey(type, outId, inId)])].slice(-5000) });
      return { dismissed: true };
    },
    /** Unusually large payments to look at, and the ones already decided. */
    oneOffs({ currency = 'EUR', rates = null } = {}) {
      const { accounts } = store.accounts();
      const names = new Map(accounts.map(a => [a.id, a.name]));
      const row = ({ t, value }) => ({
        id: t.id,
        date: t.date,
        description: t.description,
        kind: t.originalKind ?? t.kind,
        category: t.categoryBefore ?? t.category,
        account: names.get(t.accountId),
        value,
        decision: t.reviewed ?? null,
      });
      const found = findOneOffs(shown(), accounts, { currency, rates });
      const reported = t => ({
        t,
        value:
          Number(
            reportMinor(
              t.amount,
              accounts.find(a => a.id === t.accountId),
              { currency, rates },
            ),
          ) /
          10 ** currencies[currency],
      });
      const pending = found.items
        .filter(i => !i.t.reviewed)
        .slice(0, 30)
        .map(row);
      const decided = shown()
        .filter(t => t.reviewed)
        .map(t => {
          try {
            return row(reported(t));
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      return { threshold: found.threshold, count: pending.length, items: pending, decided };
    },
    /** moved: between own accounts, so neither income nor spending. oneoff: real, but not usual. normal: leave it. */
    decideOneOff({ id, decision }) {
      if (![null, 'moved', 'oneoff', 'normal'].includes(decision ?? null)) throw fail('Choose what this payment is.');
      const t = store.transactions.get(String(id));
      if (!t) throw fail('Transaction not found.', 404);
      // Back to how it was first, so changing a decision never stacks on the last one.
      const { reviewed: was, categoryBefore, ...rest } = t;
      let next = rest;
      if (was === 'moved') {
        const { categoryManual: _manual, ...plain } = rest;
        next = withKind(plain, categoryBefore ?? 'Uncategorized');
      }
      if (decision === 'moved') {
        next = {
          ...withKind(next, 'Internal transfer'),
          categoryManual: true,
          categoryBefore: next.category,
          reviewed: 'moved',
        };
      } else if (decision) {
        next = { ...next, reviewed: decision };
      }
      update([next]);
      return { saved: true };
    },
    /** New transactions to confirm and counts of other decisions; rows decided elsewhere aren't asked again. */
    review({ currency = 'EUR', rates = null } = {}) {
      const confirmedUpTo = store.cache.get(CONFIRMED)?.at ?? '';
      const since = localDate(new Date(Date.now() - NEW_DAYS * DAY));
      const large = this.oneOffs({ currency, rates });
      const asked = new Set(large.items.map(r => r.id));
      const fresh = shown()
        .filter(
          t =>
            t.addedAt > confirmedUpTo &&
            t.date >= since &&
            (t.kind === 'Income' || t.kind === 'Expense') &&
            t.category !== 'Uncategorized' &&
            !t.pending &&
            !t.checked &&
            !t.categoryManual &&
            !t.reviewed &&
            !asked.has(t.id),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
      const { accounts } = store.accounts();
      const byId = new Map(accounts.map(a => [a.id, a]));
      const found = this.matches();
      const matches = found.count;
      const open = shown().filter(isOpen);
      // An old backlog stays one click away, but a number that never moves isn't a call to action.
      const recentlyOpen = open.filter(t => t.date >= since).length;
      return {
        count: fresh.length + large.count + matches + recentlyOpen,
        fresh: fresh.length,
        oneOffs: large.count,
        matches,
        uncategorized: open.length,
        // Which rows each count is, so a question changes when its rows do.
        keys: {
          fresh: fresh.map(t => t.id),
          oneOffs: large.items.map(r => r.id),
          matches: found.items.map(m => matchKey(m.type, m.outId, m.inId)),
          uncategorized: open.map(t => t.id),
          recentlyOpen,
        },
        items: fresh
          .slice(0, SHOWN)
          .map(t => ({ ...t, account: byId.get(t.accountId)?.name, currency: byId.get(t.accountId)?.currency })),
      };
    },
    /** One new transaction looks right, or (`undo`) goes back in the queue. */
    confirm({ id, undo = false }) {
      const t = store.transactions.get(String(id));
      if (!t) throw fail('Transaction not found.', 404);
      const { checked: _checked, ...rest } = t;
      update([undo ? rest : { ...rest, checked: true }]);
      return { saved: true };
    },
    /**
     * New transactions look right, up to the newest one the person was shown (`upTo`, its `addedAt`): one that arrived
     * since stays in the queue. Without it (an app from before), all of them. Returns what to restore, to undo it.
     */
    confirmAll({ upTo } = {}) {
      if (upTo !== undefined && !isStamp(upTo)) throw fail('Say which transactions were shown.');
      const before = store.cache.get(CONFIRMED)?.at ?? '';
      const latest = store.transactions
        .all()
        .reduce((at, t) => (t.addedAt > at && !(t.addedAt > upTo) ? t.addedAt : at), before);
      store.cache.put(CONFIRMED, { at: latest });
      return { before };
    },
    restoreConfirmed({ before }) {
      const at = String(before ?? '');
      if (at && !isStamp(at)) throw fail('Nothing to restore.');
      store.cache.put(CONFIRMED, { at });
      return { saved: true };
    },
    /** How many transactions wait to be sorted (all periods and accounts, like the sorting dialog). */
    openCount: () => shown().filter(isOpen).length,
    /** Uncategorised transactions grouped by merchant, biggest groups first, for sorting them in bulk. */
    groups({ internal = false } = {}) {
      const everything = shown();
      const open = everything.filter(isOpen);
      const currencyOf = new Map(store.accounts().accounts.map(a => [a.id, a.currency]));
      // Prefixes learnt from every transaction, as when a learnt merchant is applied: the same words either way.
      // Lines with no merchant at all are no group of their own ("Bank transaction" names nobody): for the admin
      // they wait as one line per account, further down; a member sorts theirs one by one.
      const setsDefaults = !member();
      const isBlank = t => setsDefaults && t.kind === 'Expense' && nameless(t);
      const groups = groupByMerchant(
        open.filter(t => !isBlank(t)),
        prefixesByAccount(everything),
      )
        .map(g => ({
          match: g.match,
          // Credit transfers (a payment to or from a named party, by the bank's own code) rather than card payments.
          // Or an instant transfer between people, by how these banks write one ("IRIS <name>"; "IRIS ECOM" is a shop).
          transfers:
            g.items.some(t => /^PMNT-(ICDT|RCDT|IRCT|RRCT)/.test(t.bankCode ?? '')) ||
            g.items.some(t => instantTransfer(t.description) || instantTransfer(t.counterparty)),
          spent: g.items.every(t => t.kind === 'Expense'),
          // Names a provider may be asked about: the shared one when two words or more, else each member's own first
          // two words ("casa pepe", "casa del"), since a shared first word alone says nothing.
          asks:
            g.match.includes(' ') || g.whole
              ? [g.match]
              : [...new Set(g.runs.filter(run => run.length >= 2).map(run => run.slice(0, 2).join(' ')))],
          accountIds: [...new Set(g.items.map(t => t.accountId))],
          name: titleCase(g.match),
          ids: g.items.map(t => t.id),
          count: g.items.length,
          examples: [...new Set(g.items.map(t => t.description))].slice(0, 3),
          latest: g.items.reduce((d, t) => (t.date > d ? t.date : d), ''),
          // Each group's amount per currency (its accounts' currencies), money out negative.
          totals: Object.entries(
            g.items.reduce((m, t) => {
              const c = currencyOf.get(t.accountId) || 'EUR';
              return { ...m, [c]: (m[c] || 0) + (t.kind === 'Expense' ? -1 : 1) * Number(t.amount) };
            }, {}),
          ).map(([currency, amount]) => ({ currency, amount: amount.toFixed(currencies[currency] ?? 2) })),
        }))
        .sort((a, b) => b.count - a.count || b.latest.localeCompare(a.latest));
      // Transactions with no merchant name to match (e.g. only codes): sorted one by one.
      const inGroups = new Set(groups.flatMap(g => g.ids));
      // Lines a bank sent with no merchant at all, by account: one choice gives the account a category for them, now
      // and from then on, instead of sorting each by hand.
      const accountName = new Map(store.accounts().accounts.map(a => [a.id, a.name]));
      const blank = open.filter(isBlank);
      const unnamedLines = [...new Set(blank.map(t => t.accountId))]
        .map(accountId => {
          const items = blank.filter(t => t.accountId === accountId);
          const currency = currencyOf.get(accountId) || 'EUR';
          return {
            accountId,
            name: accountName.get(accountId) ?? '',
            count: items.length,
            latest: items.reduce((latest, t) => (t.date > latest ? t.date : latest), ''),
            total: (-items.reduce((sum, t) => sum + Number(t.amount), 0)).toFixed(currencies[currency] ?? 2),
            currency,
          };
        })
        .sort((a, b) => b.count - a.count);
      const inBlank = new Set(blank.map(t => t.id));
      const singles = open
        .filter(t => !inGroups.has(t.id) && !inBlank.has(t.id))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 100)
        .map(t => ({
          id: t.id,
          description: t.description,
          date: t.date,
          amount: ((t.kind === 'Expense' ? -1 : 1) * Number(t.amount)).toFixed(
            currencies[currencyOf.get(t.accountId)] ?? 2,
          ),
          currency: currencyOf.get(t.accountId) || 'EUR',
        }));
      return {
        total: open.length,
        ungrouped: open.length - inGroups.size,
        // The page gets what it shows; which accounts a group sits in and whether it is transfers stay inside.
        groups: internal
          ? groups.map(({ ids: _ids, ...g }) => g)
          : groups.slice(0, 200).map(({ ids: _ids, accountIds: _a, transfers: _t, spent: _s, asks: _k, ...g }) => g),
        singles,
        unnamed: unnamedLines,
      };
    },
    /** Set or clear an account's category for nameless spending (household-wide, like a rule); returns the count. */
    unnamedDefault({ accountId, category }) {
      const clear = category === null || category === undefined || category === '';
      if (
        !clear &&
        !(SPENDING_CATEGORIES.includes(category) && !TRANSFER_CATEGORIES.has(category) && category !== 'Uncategorized')
      ) {
        throw fail('Choose one of the listed spending categories.');
      }
      // As the server's own work: the whole list of accounts is saved back, not one person's view of it.
      return asServer(() => {
        const workspace = store.accounts();
        if (!workspace.accounts.some(a => a.id === accountId)) throw fail('That account is no longer here.');
        const was = new Map(store.transactions.all().map(t => [t.id, t.category]));
        store.saveAccounts({
          ...workspace,
          accounts: workspace.accounts.map(a => {
            if (a.id !== accountId) return a;
            const { unnamedCategory: _was, ...rest } = a;
            return clear ? rest : { ...rest, unnamedCategory: category };
          }),
        });
        // store.onReoriented re-sorts on save where wired; this covers a store without it, counting both.
        apply();
        return { updated: store.transactions.all().filter(t => was.get(t.id) !== t.category).length };
      });
    },
    /** A rule on its own (e.g. a group of similar transactions): every transaction containing `match`. */
    rule({ match, category }) {
      if (!CATEGORIES.includes(category)) throw fail('Choose one of the listed categories.');
      const text = checkMatch(String(match ?? '').trim());
      if (member()) {
        const { ids, token } = sortLike(text, category);
        return { updated: ids.length, ids, token, rule: false };
      }
      // The rule it takes the place of (the same words) and where it stood, and any the limit pushes off the end, so
      // all can be put back.
      const list = rules();
      const at = list.findIndex(r => r.text.toLowerCase() === text.toLowerCase());
      const others = list.filter((_, i) => i !== at);
      return {
        updated: addRule(text, category),
        rule: true,
        replaced: at === -1 ? null : { rule: list[at], at },
        fell: others.slice(MAX_RULES - 1),
      };
    },
    /**
     * Take back what `rule` did. A household rule goes, and the one it replaced returns to its place, unless the rule
     * was changed since. A member's sorting: the transactions still in that category go back to what the rules say.
     */
    unrule({ match, category, ids = null, token = null, replaced = null, fell = [] }) {
      const text = String(match ?? '');
      // A member's sorting with its token: each transaction gets back its category, kind and splits, and keeps whatever
      // else was edited since. One sorted, split or linked again since is left as it is and counted.
      const kept = token ? sorted.get(token) : null;
      if (kept && kept.viewer === (currentViewer()?.id ?? null) && kept.category === category) {
        sorted.delete(token);
        const now = new Map(store.transactions.all().map(t => [t.id, t]));
        const back = kept.before.flatMap(was => {
          const current = now.get(was.id);
          const same =
            current?.categoryManual &&
            current.category === category &&
            !current.splits &&
            current.refundOf === was.refundOf &&
            current.linkedTo === was.linkedTo;
          if (!same) return [];
          const { categoryManual: _manual, originalKind: _kind, ...rest } = current;
          const { originalKind, splits } = was;
          const before = { category: was.category, kind: was.kind };
          return [{ ...rest, ...before, ...(originalKind && { originalKind }), ...(splits && { splits }) }];
        });
        update(back);
        apply();
        return { updated: back.length, changed: kept.before.length - back.length };
      }
      if (Array.isArray(ids)) {
        const sorted = new Set(ids);
        const back = store.transactions
          .all()
          .filter(t => sorted.has(t.id) && t.categoryManual && t.category === category && !t.splits)
          .map(({ categoryManual: _manual, ...rest }) => rest);
        update(back);
        apply();
        return { updated: back.length };
      }
      if (member()) throw refuse('Only the household’s admin changes its rules.', 'admin-only', 403);
      const list = rules();
      const at = list.findIndex(r => r.text.toLowerCase() === text.toLowerCase());
      const now = list[at];
      if (!now || now.category !== category || Object.keys(now).some(k => k !== 'text' && k !== 'category')) {
        throw refuse('That rule was changed since. Change it in Settings, Categories.', 'rule-changed');
      }
      const rest = list.filter((_, i) => i !== at);
      if (replaced?.rule) rest.splice(Math.min(Number(replaced.at) || 0, rest.length), 0, replaced.rule);
      for (const rule of Array.isArray(fell) ? fell : []) {
        if (!rest.some(r => r.text.toLowerCase() === rule.text.toLowerCase())) rest.push(rule);
      }
      store.cache.put(RULES, rest.slice(0, MAX_RULES));
      return { updated: apply() };
    },
    /**
     * Apply merchants a provider sorted (autocategory.mjs), below all rules: only uncategorised money out whose name
     * starts with the learnt words. Runs as the server (no one is signed in during a sync); returns the count.
     */
    learn(pairs) {
      const known = learned();
      const next = { ...known };
      for (const { match, category } of pairs) {
        const text = normaliseText(match).trim();
        if (
          text.length < 3 ||
          text.length > 80 ||
          !SPENDING_CATEGORIES.includes(category) ||
          Object.hasOwn(known, text)
        ) {
          continue;
        }
        next[text] = category;
      }
      const kept = Object.fromEntries(Object.entries(next).slice(-LEARNED_MOST));
      return asServer(() => {
        store.cache.put(LEARNED, kept);
        return applyAll();
      });
    },
    learnedCount: () => Object.keys(learned()).length,
    /** Forget every learnt merchant: what they sorted goes back to having no category. */
    forgetLearned() {
      return asServer(() => {
        store.cache.remove(LEARNED);
        return applyAll();
      });
    },
    /** Set one transaction's category by hand; optionally remember it for every transaction containing `match`. */
    set({ id, category, match }) {
      if (!CATEGORIES.includes(category)) throw fail('Choose one of the listed categories.');
      const t = store.transactions.get(String(id));
      if (!t) throw fail('Transaction not found.', 404);
      const { splits: _replaced, ...whole } = t; // one category replaces any split
      // Checked before the line changes: a refused request changes nothing.
      const typed = String(match ?? '').trim();
      const text = typed && checkMatch(typed);
      // Refused before the line changes, not after, when the rule to save has nowhere to go.
      if (text && !member()) store.cache.mustRead?.(RULES);
      update([{ ...withKind(whole, category), categoryManual: true }]);
      let updated = 1;
      if (text) updated += member() ? sortLike(text, category).ids.length : addRule(text, category);
      return { updated };
    },
    /** Undo a choice made by hand: back to what the rules and the source say. */
    reset({ id }) {
      const t = store.transactions.get(String(id));
      if (!t) throw fail('Transaction not found.', 404);
      const { categoryManual: _manual, ...rest } = t;
      update([rest]);
      apply();
      return { saved: true };
    },
    /** Split, tags and note of one transaction. Only what's given changes; an empty split clears it. */
    details({ id, splits, tags, note, expectBack }) {
      const t = store.transactions.get(String(id));
      if (!t) throw fail('Transaction not found.', 404);
      const next = { ...t };
      if (tags !== undefined) {
        if (Array.isArray(tags) && tags.length > 100) throw fail('Use up to 10 tags.');
        const clean = [];
        for (const tag of Array.isArray(tags) ? tags : []) {
          const text = String(tag).trim().slice(0, 40);
          if (text && !clean.some(x => x.toLowerCase() === text.toLowerCase())) clean.push(text);
        }
        if (clean.length > 10) throw fail('Use up to 10 tags.');
        if (clean.length) next.tags = clean;
        else delete next.tags;
      }
      if (note !== undefined) {
        const text = String(note).trim();
        if (text.length > 500) throw fail('Keep notes to 500 characters.');
        if (text) next.note = text;
        else delete next.note;
      }
      if (expectBack !== undefined) {
        const currency = store.accounts().accounts.find(a => a.id === t.accountId)?.currency;
        const clean = cleanExpectBack(expectBack, t, currency);
        if (clean) next.expectBack = clean;
        else delete next.expectBack;
      }
      // Money back is split as its purchase is, never by itself.
      if (splits !== undefined && !t.refundOf) {
        if (!Array.isArray(splits) || !splits.length) {
          if (next.splits) {
            delete next.splits;
            delete next.categoryManual;
          }
        } else {
          if (t.kind !== 'Expense') throw fail('Only spending can be split.');
          if (splits.length < 2) throw fail('A split needs at least two parts.');
          if (splits.length > MAX_SPLITS) throw fail(`Use up to ${MAX_SPLITS} parts.`);
          const account = store.accounts().accounts.find(a => a.id === t.accountId);
          const places = currencies[account?.currency] ?? 2;
          let sum = 0n;
          const parts = splits.map(p => {
            if (!SPENDING_CATEGORIES.includes(p.category)) throw fail('Use spending categories for each part.');
            let amount;
            try {
              amount = minor(String(p.amount), places);
            } catch {
              throw fail(`Enter an amount for ${p.category}.`);
            }
            if (amount <= 0n) throw fail('Each part needs a positive amount.');
            sum += amount;
            return { category: p.category, amount: String(p.amount) };
          });
          if (sum !== minor(t.amount, places)) throw fail('The parts must add up to the whole amount.');
          next.splits = parts;
          next.category = parts.reduce((big, p) => (Number(p.amount) > Number(big.amount) ? p : big)).category; // the main one
          next.categoryManual = true;
        }
      }
      update([next]);
      if (splits !== undefined && !next.splits) apply(); // back to the automatic category
      return { saved: true };
    },
    /** What a rule with conditions would cover in the history, before it's saved. */
    previewRule(rule, { currency = 'EUR', rates = null, today = localDate() } = {}) {
      const text = checkMatch(String(rule?.text ?? '').trim());
      const category = CATEGORIES.includes(rule?.category) ? rule.category : null;
      const conditions = conditionsOf(rule);
      const result = preview(text, category, conditions);
      // How many would change category with this rule in its place (or first, when new), including ones a narrower
      // rule lets go.
      const all = rules();
      const at = all.findIndex(r => r.text.toLowerCase() === text.toLowerCase());
      const proposed = category ? { ...all[at], text, category, ...conditions } : null;
      if (proposed) {
        for (const key of ['kind', 'accountId', 'min', 'max']) if (!(key in conditions)) delete proposed[key];
      }
      const next =
        at === -1
          ? [...(proposed ? [proposed] : []), ...all]
          : [...all.slice(0, at), ...(proposed ? [proposed] : []), ...all.slice(at + 1)];
      let changes = 0;
      // The money each move carries over the last year, at your share, in the report currency; only accounts you see.
      const { accounts: seen } = store.accounts();
      const byId = new Map(seen.map(a => [a.id, a]));
      const since = addMonthsClamped(today, -12);
      const moved = new Map();
      let unconverted = 0;
      const everything = store.transactions.all();
      const fromLearned = learnedLookup(everything);
      const fromAccount = accountDefault();
      for (const t of everything) {
        if (t.categoryManual || fixedTransfer(t)) continue;
        const original = 'sourceCategory' in t ? t.sourceCategory : t.category === 'Uncategorized' ? null : t.category;
        const input = { ...t, category: original ?? undefined };
        const sorted = categorize(input, next);
        if (
          (sorted === 'Uncategorized' ? (fromLearned(input) ?? fromAccount(input) ?? sorted) : sorted) !== t.category
        ) {
          changes++;
          const account = byId.get(t.accountId);
          if (!account || !settled(t) || t.date < since || t.date > today) continue;
          const to = sorted === 'Uncategorized' ? (fromLearned(input) ?? fromAccount(input) ?? sorted) : sorted;
          const key = `${t.category}\u0000${to}`;
          const move = moved.get(key) ?? { from: t.category, to, count: 0, minor: 0n };
          try {
            move.minor += BigInt(reportMinor(owned(account, t.amount), account, { currency, rates }));
            move.count++;
            moved.set(key, move);
          } catch {
            unconverted++;
          }
        }
      }
      const places = currencies[currency] ?? 2;
      const moves = [...moved.values()]
        .sort((a, b) => (b.minor > a.minor ? 1 : b.minor < a.minor ? -1 : 0))
        .slice(0, 3)
        .map(m => ({ from: m.from, to: m.to, count: m.count, amount: toAmount(m.minor, places) }));
      return { ...result, changes, moves, more: Math.max(0, moved.size - 3), unconverted, currency, since };
    },
    /** Replace the rule list (edit or delete rules in Settings). */
    saveRules(input) {
      const list = (Array.isArray(input) ? input : [])
        .map(r => ({
          text: String(r?.text ?? '').trim(),
          category: String(r?.category ?? ''),
          ...conditionsOf(r),
          ...renameOf(r),
          ...tagOf(r),
        }))
        .filter(r => r.text.length >= 3 && r.text.length <= 80 && CATEGORIES.includes(r.category))
        .slice(0, MAX_RULES);
      store.cache.put(RULES, list);
      return { rules: list, updated: apply() };
    },
  };
}
