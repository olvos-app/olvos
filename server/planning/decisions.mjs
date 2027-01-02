// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Decisions: a question kept with a dated baseline (today's cash path and usual month, frozen), two to four options of
// exact assumptions, what is still unknown, the option chosen and why, and a day to look at it again. Each person keeps
// their own. A decision only reads figures: it never changes a record.
import { randomUUID } from 'node:crypto';

import { minor } from '../../shared/core/domain.mjs';
import { baselineOf } from '../../shared/planning/decisions.mjs';
import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';
import { lineOf } from '../lib/validate.mjs';

export const DECISIONS_KEY = kept('decisions-v1', 'decisions', validateDecisions);
const MAX_DECISIONS = 30;
const MAX_OPTIONS = 4;
const MAX_ONE_OFFS = 10;
const MAX_UNKNOWNS = 10;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[\w-]{1,64}$/;
const CURRENCY = /^[A-Z]{3}$/;

const isDay = value => typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(value));
/** A signed amount as a decimal string with at most two decimals, or '' when empty. */
const amount = (value, message) => {
  if (value === undefined || value === '' || value === null) return '';
  // Up to twelve whole digits: past them, a typo rather than a plan.
  if (typeof value !== 'string' || !/^-?\d{1,12}(\.\d{1,2})?$/.test(value)) throw fail(message);
  return minor(value) === 0n ? '' : value;
};
const finite = n => typeof n === 'number' && Number.isFinite(n);

function checkBaseline(b) {
  if (
    !b ||
    typeof b !== 'object' ||
    !isDay(b.asOf) ||
    !CURRENCY.test(b.currency ?? '') ||
    !Array.isArray(b.path) ||
    b.path.length < 1 ||
    b.path.length > 400 ||
    !b.path.every(finite) ||
    ![b.cash, b.reserve, b.income, b.spending].every(finite) ||
    !(b.runwayCash === null || finite(b.runwayCash)) ||
    ![b.partial, b.unpaced].every(flag => flag === undefined || flag === true)
  ) {
    throw fail('Invalid decisions.');
  }
}

/** One option as a person sends it: a name, monthly changes and dated one-offs, all checked. */
function cleanOption(o, index) {
  if (!o || typeof o !== 'object') throw fail('Invalid option.');
  const oneOffs = o.oneOffs ?? [];
  if (!Array.isArray(oneOffs) || oneOffs.length > MAX_ONE_OFFS) throw fail(`Up to ${MAX_ONE_OFFS} one-off amounts.`);
  return {
    id: typeof o.id === 'string' && ID.test(o.id) ? o.id : randomUUID(),
    name: lineOf(o.name, 60, `Give option ${index + 1} a name of up to 60 characters.`),
    income: amount(o.income, 'Enter the change in monthly income as an amount.'),
    spending: amount(o.spending, 'Enter the change in monthly spending as an amount.'),
    oneOffs: oneOffs.map(x => {
      if (!x || typeof x !== 'object' || !isDay(x.date)) throw fail('Give each one-off amount a date.');
      const value = amount(x.amount, 'Enter each one-off as an amount, negative for money going out.');
      if (!value) throw fail('Enter each one-off as an amount, negative for money going out.');
      return {
        date: x.date,
        amount: value,
        note: lineOf(x.note, 80, 'Keep a note to 80 characters.', { optional: true }),
      };
    }),
  };
}

/** The parts a person edits, checked; the baseline and dates are the server's. */
function cleanEdits(input) {
  const options = input.options;
  if (!Array.isArray(options) || options.length < 2 || options.length > MAX_OPTIONS) {
    throw fail(`Weigh two to ${MAX_OPTIONS} options.`);
  }
  const cleaned = options.map(cleanOption);
  if (new Set(cleaned.map(o => o.id)).size !== cleaned.length) throw fail('Invalid option.');
  const unknowns = input.unknowns ?? [];
  if (!Array.isArray(unknowns) || unknowns.length > MAX_UNKNOWNS) throw fail(`Up to ${MAX_UNKNOWNS} unknowns.`);
  const chosen = input.chosen ?? null;
  if (chosen !== null && (typeof chosen !== 'object' || !cleaned.some(o => o.id === chosen.option))) {
    throw fail('Choose one of the options.');
  }
  if (input.reviewOn !== undefined && input.reviewOn !== null && !isDay(input.reviewOn)) {
    throw fail('Choose a day to look at it again.');
  }
  return {
    question: lineOf(input.question, 140, 'Ask the question in up to 140 characters.'),
    options: cleaned,
    unknowns: unknowns
      .map(u => lineOf(u, 140, 'Keep each unknown to 140 characters.', { optional: true }))
      .filter(Boolean),
    chosen: chosen && {
      option: chosen.option,
      why: lineOf(chosen.why, 280, 'Keep the reason to 280 characters.', { optional: true }),
    },
    reviewOn: input.reviewOn ?? null,
  };
}

/** A stored list is well-formed (also checked when a backup is restored): each decision exactly as saving leaves it. */
export function validateDecisions(value) {
  if (!Array.isArray(value) || value.length > MAX_DECISIONS) throw fail('Invalid decisions.');
  if (new Set(value.map(d => d?.id)).size !== value.length) throw fail('Invalid decisions.');
  for (const d of value) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !ID.test(d.id)) throw fail('Invalid decisions.');
    if (typeof d.createdAt !== 'string' || Number.isNaN(Date.parse(d.createdAt))) throw fail('Invalid decisions.');
    if (d.chosen !== null && (typeof d.chosen?.at !== 'string' || Number.isNaN(Date.parse(d.chosen.at)))) {
      throw fail('Invalid decisions.');
    }
    if (d.reviewedOn !== undefined && !isDay(d.reviewedOn)) throw fail('Invalid decisions.');
    checkBaseline(d.baseline);
    const edits = cleanEdits(d);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (
      !same(edits.question, d.question) ||
      !same(edits.options, d.options) ||
      !same(edits.unknowns, d.unknowns) ||
      !same(edits.reviewOn, d.reviewOn) ||
      !same(edits.chosen, d.chosen && { option: d.chosen.option, why: d.chosen.why })
    ) {
      throw fail('Invalid decisions.');
    }
  }
  return value;
}

/**
 * @param {object} store
 * @param {{ cashNow: (query: { currency: string, today: string }) => Promise<{ forecast: object | null,
 *   runway: object | null }>, now?: () => Date }} options
 */
export function createDecisions(store, { cashNow, now = () => new Date() }) {
  const read = () => store.cache.get(DECISIONS_KEY) ?? [];
  const write = list => store.cache.put(DECISIONS_KEY, validateDecisions(list));
  const find = id => {
    const decision = read().find(d => d.id === id);
    if (!decision) throw fail('That decision is gone.', 404);
    return decision;
  };
  /** Today where the person is: a day or so from the server's. */
  const isNow = day => isDay(day) && Math.abs(Date.parse(day) - now().getTime()) <= 2 * 86_400_000;
  const baseline = async (currency, today) => {
    if (!CURRENCY.test(currency ?? '')) throw fail('Choose a currency.');
    if (!isNow(today)) throw fail('Send the day.');
    const b = baselineOf({ ...(await cashNow({ currency, today })), today, currency });
    if (!b) throw fail('A decision needs cash and some history of income or spending to weigh against.');
    return b;
  };
  return {
    list() {
      return { decisions: read() };
    },
    /** A new question, with today's figures frozen as its baseline and two options to start from. */
    async create({ question, currency, today, options } = {}) {
      if (read().length >= MAX_DECISIONS) throw fail(`Up to ${MAX_DECISIONS} decisions; remove one first.`);
      const edits = cleanEdits({
        question,
        options: options ?? [{ name: 'As things are' }, { name: 'The change' }],
      });
      const frozen = await baseline(currency, today);
      // Read again after the wait: anything saved meanwhile stays.
      const list = read();
      if (list.length >= MAX_DECISIONS) throw fail(`Up to ${MAX_DECISIONS} decisions; remove one first.`);
      const decision = { id: randomUUID(), createdAt: now().toISOString(), ...edits, baseline: frozen };
      write([...list, decision]);
      return { decisions: read(), saved: decision.id };
    },
    /** Save what a person changed; the baseline stays as it was frozen. */
    save(input = {}) {
      const before = find(input.id);
      const edits = cleanEdits(input);
      const chosen =
        edits.chosen &&
        (before.chosen?.option === edits.chosen.option
          ? { ...edits.chosen, at: before.chosen.at }
          : { ...edits.chosen, at: now().toISOString() });
      // A new day to look again starts a new review.
      const { reviewedOn, ...kept } = before;
      const next = {
        ...kept,
        ...edits,
        chosen,
        ...(reviewedOn && edits.reviewOn === before.reviewOn ? { reviewedOn } : {}),
      };
      write(read().map(d => (d.id === next.id ? next : d)));
      return { decisions: read(), saved: next.id };
    },
    /** Freeze today's figures as the baseline again, in its own currency: the options' amounts are in it too. */
    async rebase({ id, today } = {}) {
      const frozen = await baseline(find(id).baseline.currency, today);
      // Read again after the wait, so an edit saved meanwhile is kept.
      const next = { ...find(id), baseline: frozen };
      write(read().map(d => (d.id === id ? next : d)));
      return { decisions: read(), saved: id };
    },
    /** Looked at again on its day: it leaves the inbox until another day is set. */
    reviewed({ id, today } = {}) {
      // The person's own day, which can only be a day either side of the server's.
      if (!isNow(today)) throw fail('Send the day.');
      const before = find(id);
      write(read().map(d => (d.id === id ? { ...before, reviewedOn: today } : d)));
      return { decisions: read() };
    },
    remove({ id } = {}) {
      find(id);
      write(read().filter(d => d.id !== id));
      return { decisions: read() };
    },
    /** Decisions whose day to look again has come and that haven't been looked at since. */
    due(today) {
      return read().filter(d => d.reviewOn && d.reviewOn <= today && !(d.reviewedOn && d.reviewedOn >= d.reviewOn));
    },
  };
}
