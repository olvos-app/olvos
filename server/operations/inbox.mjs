// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One finite list of open questions, gathered from the reviews that already exist, with each person's dismiss and snooze.
import { createHash } from 'node:crypto';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import { hashFor } from '../../shared/app/routes.mjs';
import { dateValid } from '../../shared/core/domain.mjs';
import { addDays, daysBetween, localDate } from '../../shared/core/period.mjs';
import { asServer } from '../access/viewer.mjs';
import { owedBack } from '../cashflow/paybacks.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

export const INBOX_KEY = kept('inbox-v1', 'inbox', holds('responses', 'id'));
const MAX_RESPONSES = 500;

// Which headline figures each kind of question can move, by the ids the explain panels use.
const FIGURES = {
  new: ['moneyIn', 'moneyOut'],
  oneOffs: ['usual'],
  matches: ['moneyIn', 'moneyOut'],
  uncategorized: ['moneyOut'],
  priceUp: ['moneyOut'],
  priceDown: ['moneyOut'],
  contractEnds: ['moneyOut'],
  sources: ['netWorth'],
  prices: ['netWorth', 'investments'],
  fx: ['netWorth'],
  coverage: ['netWorth'],
  lots: ['investments'],
};
// A price change is news while its first new payment is recent.
const PRICE_DAYS = 45;
// A contract's end is raised this many days before it, and kept this many after.
const ENDS_DAYS = 30;
const ENDS_AFTER = 7;
// A continuity kit is asked about once it hasn't been looked at for a year.
const KIT_DAYS = 365;
// Areas the transaction groups already cover, so the same question isn't asked twice.
const COVERED = new Set(['transfers', 'categories']);

/** A short stable id for a set of rows: when the rows change, the question is a new one. */
const digest = (group, ids) =>
  `${group}:${createHash('sha256')
    .update([...ids].sort().join('\n'))
    .digest('hex')
    .slice(0, 16)}`;

export function validateInboxState(value) {
  const responses = value?.responses;
  if (!value || typeof value !== 'object' || Object.keys(value).some(key => key !== 'responses')) {
    throw fail('Invalid inbox state.');
  }
  if (!Array.isArray(responses) || responses.length > MAX_RESPONSES) throw fail('Invalid inbox state.');
  const ids = new Set();
  for (const response of responses) {
    if (
      !response ||
      typeof response !== 'object' ||
      Object.keys(response).some(key => !['id', 'until'].includes(key)) ||
      typeof response.id !== 'string' ||
      !response.id ||
      response.id.length > 200 ||
      ids.has(response.id) ||
      (response.until !== undefined && !dateValid(response.until))
    ) {
      throw fail('Invalid inbox state.');
    }
    ids.add(response.id);
  }
}

export function createInbox(
  store,
  {
    categories,
    dataHealth,
    fx,
    recurring = null,
    decisions = null,
    beneficiaries = null,
    agreement = null,
    today = () => localDate(),
  },
) {
  const saved = () => store.cache.get(INBOX_KEY) ?? { responses: [] };

  async function gather(currency) {
    const items = [];
    const unknown = [];
    const accounts = store.accounts().accounts;
    if (!accounts.length) unknown.push({ key: 'nothingConnected' });
    const rates = (await fx.latest().catch(() => null))?.rates ?? null;
    if (!rates) unknown.push({ key: 'rates' });

    const review = categories.review({ currency, rates });
    const keys = review.keys;
    const add = (group, key, ids, params, route, wait) => {
      if (ids.length) items.push({ id: digest(key, ids), group, key, params, figures: FIGURES[key], route, wait });
    };
    add(
      'transactions',
      'new',
      keys.fresh,
      { count: review.fresh },
      hashFor('cash-flow', '', { review: 'review' }),
      true,
    );
    add(
      'transactions',
      'oneOffs',
      keys.oneOffs,
      { count: review.oneOffs },
      hashFor('cash-flow', '', { review: 'oneoffs' }),
      false,
    );
    add(
      'transactions',
      'matches',
      keys.matches,
      { count: review.matches },
      hashFor('cash-flow', '', { review: 'matches' }),
      false,
    );
    // An old backlog can wait; uncategorised payments from the last weeks change this month's spending now.
    add(
      'transactions',
      'uncategorized',
      keys.uncategorized,
      { count: review.uncategorized },
      hashFor('cash-flow', '', { review: 'sort' }),
      keys.recentlyOpen === 0,
    );

    // A recurring payment that now costs more needs a look; one that costs less can wait.
    const bills = recurring?.current({
      transactions: store.transactions.all(),
      accounts,
      currency,
      rates,
      today: today(),
    });
    for (const bill of bills?.items ?? []) {
      if (!bill.active || !bill.change || daysBetween(bill.last, today()) > PRICE_DAYS) continue;
      const up = bill.change.percent > 0;
      items.push({
        id: digest(up ? 'priceUp' : 'priceDown', [bill.id, bill.change.from, bill.change.to, bill.last]),
        group: 'transactions',
        key: up ? 'priceUp' : 'priceDown',
        params: {
          name: bill.name,
          from: bill.change.from,
          to: bill.change.to,
          currency: bill.currency,
          percent: Math.round(Math.abs(bill.change.percent)),
        },
        figures: FIGURES[up ? 'priceUp' : 'priceDown'],
        // Straight to the payment whose price changed, as a bill due on Overview opens it.
        route: hashFor('cash-flow', '', { section: 'insights', bill: bill.id }),
        wait: !up,
      });
    }

    // Money expected back by a day that has passed, and not all back yet.
    const paidBack = asServer(() => store.transactions.all()).filter(t => t.refundOf);
    for (const item of owedBack(store.transactions.all(), accounts, today(), paidBack).items.filter(i => i.late)) {
      items.push({
        id: digest('payBackLate', [item.id, item.by, item.left]),
        group: 'transactions',
        key: 'payBackLate',
        params: { name: item.description, left: item.left, currency: item.currency },
        figures: [],
        route: hashFor('cash-flow', '', { section: 'owed' }),
        wait: false,
      });
    }

    // An overdraft its bank reports, and a debt kept by hand that may be the same one: only the person can tell.
    // An answer is kept while the account is back in credit, or each new overdraft would ask again.
    const resting = [];
    for (const line of accounts.filter(a => a.overdraftOf && counts(a))) {
      const byHand = accounts.filter(
        a =>
          a.kind === 'Debt' &&
          !a.source &&
          !a.overdraftOf &&
          !a.loan &&
          !['loan', 'credit_card'].includes(a.type) &&
          a.currency === line.currency &&
          counts(a),
      );
      const on = accounts.find(a => a.id === line.overdraftOf);
      if (!on || !byHand.length) continue;
      const id = digest('overdraftTwice', [line.id, ...byHand.map(a => a.id)]);
      if (Number(line.amount) === 0) {
        resting.push(id);
        continue;
      }
      items.push({
        id,
        group: 'data',
        key: 'overdraftTwice',
        params: { name: on.name },
        figures: ['netWorth'],
        route: hashFor('assets'),
        wait: false,
      });
    }

    // A contract or offer a person said ends soon: a month to decide, and a week after it to notice it passed.
    for (const bill of bills?.items ?? []) {
      if (!bill.ends) continue;
      const left = daysBetween(today(), bill.ends);
      // Payments stopping when it ended is the point of asking, so an ended one is raised even when they have.
      if (left > ENDS_DAYS || left < -ENDS_AFTER || (left >= 0 && !bill.active)) continue;
      items.push({
        id: digest('contractEnds', [bill.id, bill.ends]),
        group: 'transactions',
        key: left < 0 ? 'contractEnded' : 'contractEnds',
        params: { name: bill.name, date: bill.ends },
        figures: FIGURES.contractEnds,
        route: hashFor('cash-flow', '', { section: 'insights', bill: bill.id }),
        wait: false,
      });
    }

    // A decision whose day to look at it again has come: what was expected, against what happened since.
    for (const decision of decisions?.due(today()) ?? []) {
      items.push({
        id: digest('decision', [decision.id, decision.reviewOn]),
        group: 'plans',
        key: 'decision',
        params: { question: decision.question },
        figures: [],
        route: hashFor('planning', 'decisions'),
        wait: false,
      });
    }

    // The continuity kit: what helps people left behind is only as good as when it was last checked.
    const kit = beneficiaries?.kitChecked();
    if (kit) {
      const checked = kit.checkedAt ? localDate(new Date(kit.checkedAt)) : null;
      if (!checked || daysBetween(checked, today()) >= KIT_DAYS) {
        items.push({
          id: digest('kitStale', [checked ?? 'never']),
          group: 'plans',
          key: 'kitStale',
          params: checked ? { date: checked } : {},
          figures: [],
          route: hashFor('settings', 'beneficiaries'),
          wait: true,
        });
      }
    }

    // A change to the household agreement someone proposed waits for this person's answer; parts that no longer fit
    // the household (someone joined or left) ask anyone for new ones. Only that person can answer either.
    const proposed = agreement?.waiting();
    if (proposed) {
      items.push({
        id: digest('agreementProposed', [String(proposed.at)]),
        group: 'plans',
        key: 'agreementProposed',
        params: proposed.by ? { name: proposed.by } : {},
        figures: [],
        route: hashFor('settings', 'agreement'),
        wait: false,
        own: true,
      });
    }
    if (agreement?.partsOff()) {
      items.push({
        id: digest('agreementParts', ['parts']),
        group: 'plans',
        key: 'agreementParts',
        params: {},
        figures: [],
        route: hashFor('settings', 'agreement'),
        wait: false,
        own: true,
      });
    }

    const health = dataHealth.get({ currency });
    for (const issue of health.issues) {
      if (COVERED.has(issue.area)) continue;
      if (issue.key === 'unavailable') {
        unknown.push({ key: 'check', params: { area: issue.area } });
        continue;
      }
      items.push({
        id: digest(issue.id, [issue.id, JSON.stringify(issue.params), ...issue.affected.map(row => row.id)]),
        group: 'data',
        key: issue.key,
        params: issue.params,
        affected: issue.affected,
        figures: FIGURES[issue.area] ?? [],
        route: issue.action?.route ?? hashFor('settings'),
        wait: issue.severity !== 'attention',
      });
    }
    // What the household agreed someone else reviews can wait here, and says who; the person still sees it.
    for (const item of items) {
      const reviewer = item.own ? null : agreement?.reviewer(item.group);
      if (reviewer) Object.assign(item, { wait: true, reviewer: reviewer.name ?? null });
    }
    return { items: items.map(({ own: _own, ...item }) => item), unknown, resting };
  }

  /**
   * The current questions, without the ones this person dismissed or snoozed. An answer goes once its question is
   * gone, which only a look at everything can tell: while something couldn't be checked, answers are kept.
   */
  async function list({ currency = 'EUR' } = {}) {
    const { items, unknown, resting } = await gather(currency);
    const current = new Set([...items.map(item => item.id), ...resting]);
    const day = today();
    const previous = saved().responses;
    const responses = previous.filter(r => (current.has(r.id) || unknown.length > 0) && (!r.until || r.until > day));
    if (responses.length !== previous.length) store.cache.put(INBOX_KEY, { responses });
    const hidden = new Set(responses.map(r => r.id));
    const open = items.filter(item => !hidden.has(item.id));
    return {
      count: open.filter(item => !item.wait).length,
      items: open,
      hidden: items.length - open.length,
      unknown,
    };
  }

  return {
    list,
    async respond(input, { currency = 'EUR' } = {}) {
      if (
        !input ||
        typeof input !== 'object' ||
        Object.keys(input).some(key => !['id', 'mode', 'days'].includes(key)) ||
        typeof input.id !== 'string' ||
        !['dismiss', 'snooze', 'restore'].includes(input.mode)
      ) {
        throw fail('Choose a question and a response.');
      }
      if (
        (input.mode === 'snooze' && (!Number.isInteger(input.days) || input.days < 1 || input.days > 30)) ||
        (input.mode !== 'snooze' && input.days !== undefined)
      ) {
        throw fail('Snooze for 1 to 30 days.');
      }
      const others = () => saved().responses.filter(r => r.id !== input.id);
      if (input.mode === 'restore') {
        store.cache.put(INBOX_KEY, { responses: others() });
        return { saved: true };
      }
      const { items } = await gather(currency);
      if (!items.some(item => item.id === input.id)) throw fail('This question is no longer open.');
      const response =
        input.mode === 'snooze' ? { id: input.id, until: addDays(today(), input.days) } : { id: input.id };
      // Read after the await, so an answer saved meanwhile (another device) isn't overwritten.
      const next = { responses: [...others(), response].slice(-MAX_RESPONSES) };
      validateInboxState(next);
      store.cache.put(INBOX_KEY, next);
      return { saved: true };
    },
  };
}
