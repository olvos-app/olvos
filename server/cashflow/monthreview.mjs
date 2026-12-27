// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly reviews: what to check before calling a month done, and a per-person record whose figures and digest show
// later changes. It closes nothing. Notes a person writes are never sent anywhere.
import { createHash } from 'node:crypto';

import { hashFor } from '../../shared/app/routes.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { DAY, localDate, monthEnd } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { kept } from '../lib/kept.mjs';

export const MONTH_REVIEWS_KEY = kept('month-reviews-v1', 'monthReviews', validateMonthReviews);
const MAX_REVIEWS = 240; // twenty years of months
const MAX_NOTE = 500;
const FIGURES = ['income', 'spending', 'saved', 'count'];

const monthOf = value => {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < '1970-01' || value > '2100-12') {
    throw fail('Choose a month to review.');
  }
  return value;
};
const noteOf = value => {
  const text = typeof value === 'string' ? value.replace(/[^\S\n]+/g, ' ').trim() : '';
  if (text.length > MAX_NOTE) throw fail(`Write a note of up to ${MAX_NOTE} characters.`);
  return text;
};
const figuresOk = f => f && typeof f === 'object' && !Array.isArray(f) && FIGURES.every(key => Number.isFinite(f[key]));

/** A stored list is well-formed (also checked when a backup is restored). */
export function validateMonthReviews(value) {
  const bad = () => fail('Invalid month reviews.');
  if (!Array.isArray(value) || value.length > MAX_REVIEWS) throw bad();
  const months = new Set();
  for (const record of value) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw bad();
    try {
      if (monthOf(record.month) !== record.month || noteOf(record.note) !== record.note) throw bad();
    } catch {
      throw bad();
    }
    if (months.has(record.month)) throw bad();
    months.add(record.month);
    if (typeof record.closedAt !== 'string' || Number.isNaN(Date.parse(record.closedAt))) throw bad();
    if (!Object.hasOwn(currencies, record.currency) || !figuresOk(record.figures)) throw bad();
    if (typeof record.digest !== 'string' || !/^[0-9a-f]{64}$/.test(record.digest)) throw bad();
    if (record.rule !== undefined && record.rule !== RULE) throw bad();
  }
  return value;
}

const MOST_UNUSUAL = 5;
/** How a review's figures are counted: booked transactions only. A review without it counted pending ones too. */
const RULE = 'settled';
/**
 * Categories at least 1.5× usual by a twentieth of all usual spending, biggest jump first. Judged only once the
 * month is over (a bill a day early would flag) and after two earlier whole months of history.
 */
export function unusualCategories(changes, { since = '' } = {}) {
  if (!(changes?.usual > 0) || changes.soFar) return [];
  const compared = changes.compared ?? [];
  if (compared.length < 2 || compared.some(period => period.from < since)) return [];
  return changes.categories
    .filter(c => c.usual !== null && c.change >= Math.max(c.usual * 0.5, changes.usual * 0.05))
    .sort((a, b) => b.change - a.change)
    .slice(0, MOST_UNUSUAL)
    .map(({ name, current, usual }) => ({
      name,
      current: Math.round(current * 100) / 100,
      // Refunds can outweigh spending in the months before: usual is then nothing, never less.
      usual: Math.max(0, Math.round(usual * 100) / 100),
    }));
}

/** A digest of a month's transactions: every field in a fixed order, so any change to what a review saw changes it. */
export function monthDigest(rows) {
  const ordered = value =>
    Array.isArray(value)
      ? value.map(ordered)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(key => [key, ordered(value[key])]),
          )
        : value;
  const lines = rows.map(t => JSON.stringify(ordered(t))).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/**
 * `month(month, currency, day)` gives a month as cash flow counts it, judged on `day`; `health(currency)` the data
 * checks' issues. Both may be async.
 */
export function createMonthReview(store, { month: monthData, health, now = () => new Date() }) {
  const read = () => store.cache.get(MONTH_REVIEWS_KEY) ?? [];
  const write = list =>
    store.cache.put(MONTH_REVIEWS_KEY, validateMonthReviews([...list].sort((a, b) => a.month.localeCompare(b.month))));
  const currencyOf = value => {
    if (!Object.hasOwn(currencies, value ?? 'EUR')) throw fail('Choose a supported reporting currency.');
    return value ?? 'EUR';
  };
  // The page's own day, so page and answer agree at a month's edges; believed only within a day of the server's.
  const today = given => {
    const here = localDate(now());
    const near =
      typeof given === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(given) &&
      Math.abs(Date.parse(given) - Date.parse(here)) <= DAY;
    return near ? given : here;
  };
  const known = (month, day) => {
    if (monthOf(month) > day.slice(0, 7)) throw fail('That month hasn’t started yet.');
    return month;
  };
  const round = figures => Object.fromEntries(FIGURES.map(key => [key, Math.round(figures[key] * 100) / 100]));

  async function get({ month, currency, today: given } = {}) {
    const code = currencyOf(currency);
    const day = today(given);
    const of = known(month ?? day.slice(0, 7), day);
    // What was planned is compared only once the month is over, so it's worked out only then.
    const [data, checks] = await Promise.all([monthData(of, code, day, { plan: monthEnd(of) < day }), health(code)]);
    const record = read().find(r => r.month === of) ?? null;
    // Against the review, in the review's own currency (a display currency change isn't a change). Both the digest
    // and the figures alone (a corrected exchange rate) can move a reviewed month.
    let changed = null;
    if (record) {
      const then = record.currency === code ? data : await monthData(of, record.currency, day);
      const current = round(then.figures);
      const figures = FIGURES.filter(key => current[key] !== record.figures[key]).map(key => ({
        id: key,
        was: record.figures[key],
        now: current[key],
      }));
      const transactions = record.digest !== monthDigest(data.rows);
      if (transactions || figures.length) {
        // Reviewed before only booked transactions counted: a figure that moved may have moved for that alone.
        const oldRule = record.rule !== RULE && figures.length > 0;
        changed = { currency: record.currency, transactions, figures, ...(oldRule ? { oldRule } : {}) };
      }
    }
    return {
      month: of,
      // A month still running can be looked at, but its figures aren't final.
      ended: monthEnd(of) < day,
      currency: code,
      figures: round(data.figures),
      pending: data.pending ?? { income: 0, spending: 0 },
      steps: {
        uncategorized: data.uncategorized,
        // Where unsorted transactions are sorted.
        sortRoute: hashFor('cash-flow', '', { review: 'sort' }),
        attention: checks.issues.filter(issue => issue.severity === 'attention').length,
        // Checks that couldn't run say nothing either way: counted apart, never read as fine.
        unchecked: checks.issues.filter(issue => issue.id.endsWith(':unavailable')).length,
        issues: checks.issues.map(({ id, severity, title, detail, key, params, action }) => ({
          id,
          severity,
          title,
          detail,
          key,
          params,
          action,
        })),
        // Categories that ran well above usual: something to look at, never a fault.
        unusual: data.unusual ?? [],
      },
      // Planned and what happened, once the month is over: a month still running has no final answer to compare.
      plan: monthEnd(of) < day ? (data.plan ?? null) : null,
      record: record && {
        closedAt: record.closedAt,
        note: record.note,
        currency: record.currency,
        figures: record.figures,
      },
      changed,
      // The months that have a review, newest first, for moving between them.
      reviewed: read()
        .map(r => r.month)
        .reverse(),
      // The same months with when each was reviewed and its note, for a year at a glance.
      history: read()
        .map(r => ({ month: r.month, closedAt: r.closedAt, note: r.note }))
        .reverse(),
    };
  }

  return {
    get,
    /** Mark a month as reviewed (again, after a change: the record takes the month as it is now). */
    async close({ month, note, currency, today: given } = {}) {
      const code = currencyOf(currency);
      const day = today(given);
      const of = known(month, day);
      const text = noteOf(note);
      const data = await monthData(of, code, day);
      const list = read().filter(r => r.month !== of);
      if (list.length >= MAX_REVIEWS) throw fail(`Up to ${MAX_REVIEWS} reviewed months; take one back first.`);
      write([
        ...list,
        {
          month: of,
          closedAt: now().toISOString(),
          note: text,
          currency: code,
          figures: round(data.figures),
          digest: monthDigest(data.rows),
          rule: RULE,
        },
      ]);
      return get({ month: of, currency: code, today: given });
    },
    /** Take a review back. Nothing else changes. */
    async reopen({ month, currency, today: given } = {}) {
      const of = known(month, today(given));
      write(read().filter(r => r.month !== of));
      return get({ month: of, currency, today: given });
    },
  };
}
