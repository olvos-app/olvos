// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sorts uncategorised merchants with the person's AI provider, once they switch it on for that provider; answers are
// kept as learnt merchants below all rules.
// Only merchant names leave the server (no word with a digit, never an amount, date, account or balance), and never
// for money in, transfers to people, members' or hidden accounts, or the sample.
import { createHash } from 'node:crypto';

import { SPENDING_CATEGORIES, TRANSFER_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { asServer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept, orNone } from '../lib/kept.mjs';

const KEY = kept('auto-category-v1', 'assistant', v => isObject(v) && orNone(v.asked, Array.isArray));
const BATCH = 60; // merchants in one question
const ASKED_KEPT = 2000; // merchants remembered as asked, so the same unknown one isn't asked on every sync
const DAILY = 12; // questions a day at most, whatever sets them off

const CHOICES = SPENDING_CATEGORIES.filter(c => c !== 'Uncategorized' && !TRANSFER_CATEGORIES.has(c));
const SYSTEM = [
  'You sort merchant names from bank and card statements into spending categories for a personal finance app.',
  'Each line is "<number>. <merchant name>": money spent at that merchant. The names come from banks in many',
  'countries and languages, shortened and in lower case.',
  'Answer with one JSON object only, no prose: {"<number>": "<category>", ...}.',
  'Use exactly these category names and no others:',
  CHOICES.join(', '),
  'Leave a line out when its name says nothing about what it is.',
].join('\n');

/** The provider's answer as { number: category }, whatever it wrapped the JSON in; {} when there is none. */
export function parseAnswer(text) {
  const start = String(text ?? '').indexOf('{');
  const end = String(text ?? '').lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Where names would go, as one value: the provider, its address and its model. A change of any is a new place. */
const destinationKey = to =>
  createHash('sha256')
    .update(JSON.stringify([to.id, to.base ?? null, to.model ?? null]))
    .digest('base64url');
/** Whether a saved yes is for this destination; an earlier version saved it unhashed. */
const allows = (saved, to) =>
  saved === to.key || createHash('sha256').update(String(saved)).digest('base64url') === to.key;

export function createAutoCategory({ store, categories, assistant, now = () => new Date() }) {
  // `allowedFor`: the destination the person said yes to, saved by the switch alone. A saved `enabled` isn't a yes.
  const read = () => {
    const { enabled: _old, ...state } = store.cache.get(KEY) || {};
    return { allowedFor: null, asked: [], last: null, day: null, ...state };
  };
  let running = null;
  let forgotten = 0; // counts each "forget", so a run under way then keeps nothing
  let sending = null; // stops the question under way when the yes is withdrawn

  /** The provider that would be asked, with its name for Settings; null when none is ready. */
  const destination = () => {
    const to = assistant.destination();
    return to ? { id: to.id, name: to.name, key: destinationKey(to), host: to.host, local: to.local } : null;
  };
  /** Whether names may go now. A yes for any other destination, or with none, is withdrawn for good. */
  const allowed = () => {
    const state = read();
    if (state.allowedFor === null) return false;
    const to = destination();
    if (to && allows(state.allowedFor, to)) return true;
    store.cache.put(KEY, { ...state, allowedFor: null });
    sending?.abort();
    return false;
  };
  assistant.onChange?.(allowed);
  // A restored backup brings back whatever switch it held: it starts off, and nothing under way goes on.
  store.onRestore?.(() => {
    if (read().allowedFor !== null) store.cache.put(KEY, { ...read(), allowedFor: null });
    sending?.abort();
  });
  const status = () => {
    const enabled = allowed();
    const { last } = read();
    const to = destination();
    return { enabled, available: Boolean(to), provider: to, last, learned: categories.learnedCount() };
  };
  const off = () => !allowed() || asServer(() => store.accounts().demo);

  /** Every merchant that may be sent now. Read again before a retry, as accounts can change hands in between. */
  function eligible() {
    // As the server, whoever's sync set it off. Only the admin's own accounts are read, so no member's or joint
    // account's merchants are sent; only names whose every line is money spent.
    return asServer(() => {
      const shared = new Set(
        store
          .accounts()
          .accounts.filter(a => !a.owners)
          .map(a => a.id),
      );
      return new Set(
        categories
          .groups({ internal: true })
          .groups.filter(g => !g.transfers && g.spent && g.accountIds.every(id => shared.has(id)))
          .flatMap(g => g.asks),
      );
    });
  }
  function waiting(force) {
    const asked = new Set(read().asked);
    const all = [...eligible()].map(match => ({ match }));
    const fresh = all.filter(g => !asked.has(g.match));
    return (force ? [...fresh, ...all.filter(g => asked.has(g.match))] : fresh).slice(0, BATCH);
  }

  async function sortOnce(force) {
    if (off()) return { status: 'off', sorted: 0, asked: 0 };
    const today = localDate(now());
    const before = read();
    const spent = before.day?.date === today ? before.day.count : 0;
    if (spent >= DAILY) return { status: 'later', sorted: 0, asked: 0 };
    const batch = waiting(force);
    if (!batch.length) return { status: 'nothing', sorted: 0, asked: 0 };
    const generation = store.generation();
    const epoch = forgotten;
    store.cache.put(KEY, { ...before, day: { date: today, count: spent + 1 } });
    sending = new AbortController();
    let answer;
    try {
      answer = await assistant.complete({
        system: SYSTEM,
        user: batch.map((group, i) => `${i + 1}. ${group.match}`).join('\n'),
        maxTokens: 1500,
        timeout: 45_000,
        signal: sending.signal,
        // Before each send, the first and the retry: still on, and every name still one that may go.
        allowed: () => {
          if (off()) return false;
          const still = eligible();
          return batch.every(group => still.has(group.match));
        },
      });
    } catch (error) {
      if (off()) return { status: 'off', sorted: 0, asked: 0 };
      throw error;
    } finally {
      sending = null;
    }
    // The switch, the provider or the workspace itself may have changed while it answered: then nothing is kept.
    if (off() || store.generation() !== generation || forgotten !== epoch) {
      return { status: 'off', sorted: 0, asked: 0 };
    }
    const picked = parseAnswer(answer);
    const answered = batch.filter((_, i) => Object.hasOwn(picked, String(i + 1)));
    // No answer at all is the provider failing, not sixty merchants nobody can name: they are asked again later.
    if (!answered.length) return { status: 'failed', sorted: 0, asked: batch.length };
    const pairs = batch.flatMap((group, i) => {
      const category = picked[String(i + 1)];
      return CHOICES.includes(category) ? [{ match: group.match, category }] : [];
    });
    const sorted = pairs.length ? categories.learn(pairs) : 0;
    const state = read();
    store.cache.put(KEY, {
      ...state,
      // The whole batch: a line it left out is one it couldn't place, and isn't put to it again on every sync.
      asked: [...new Set([...state.asked, ...batch.map(g => g.match)])].slice(-ASKED_KEPT),
      last: { at: now().toISOString(), asked: batch.length, sorted },
    });
    return { status: 'done', sorted, asked: batch.length };
  }

  return {
    status,
    /**
     * Yes holds for the destination the person saw (`shown`, from the status) while it is still the one in use; a
     * change of provider, address or model needs a new yes. No stops a question under way.
     */
    setEnabled(enabled, shown) {
      if (enabled) {
        const to = destination();
        if (!to) throw fail('Set up a provider first.', 409);
        if (shown !== to.key) throw fail('The provider changed. Check it, then switch this on again.', 409);
        store.cache.put(KEY, { ...read(), allowedFor: to.key });
      } else {
        store.cache.put(KEY, { ...read(), allowedFor: null });
        sending?.abort();
      }
      return status();
    },
    /** Forget every learnt merchant, and that they were asked about. */
    forget() {
      forgotten++;
      categories.forgetLearned();
      store.cache.put(KEY, { ...read(), asked: [], last: null });
      return status();
    },
    /** Sort what waits, one run at a time; a forced run during another follows it. The caller handles failures. */
    run({ force = false } = {}) {
      if (running) {
        if (!force) return running;
        return running.catch(() => {}).then(() => this.run({ force: true }));
      }
      running = sortOnce(force).finally(() => {
        running = null;
      });
      return running;
    },
  };
}
