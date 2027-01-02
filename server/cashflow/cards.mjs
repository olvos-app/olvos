// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Credit card and loan repayments for the cash forecast: card purchases leave the bank on the repayment day, learned
// from past repayments or set on the card (without either, card spending counts as daily); loan repayments, learned
// from past ones, take money that is never spending, so they are added on their days.
import { counts, locked } from '../../shared/accounts/accountstatus.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, metrics, minor, owned, settled } from '../../shared/core/domain.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { median } from '../../shared/core/stats.mjs';
import { byDay } from './nearest.mjs';
import { withoutOneOffs } from './oneoffs.mjs';

const MONTHS = 6;
const STILL_PAYING_DAYS = 45; // a monthly repayment, plus a couple of weeks of bank delay
const DAY_SPREAD = 5; // repayments within five days of each other share one day of the month
const ROUGH_DAYS = 7; // a slow bank side of a loan repayment
const ROUGH_SHARE = 0.03; // and a fee on top of it
const PAIR_DAYS = 4; // the bank's side and the card's side of one repayment land within days of each other

// More repayments or possible bank sides than any household's loans have.
const MOST_REPAYMENTS = 1_000;
const MOST_OPTIONS = 5_000;

const lastDay = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const iso = d => d.toISOString().slice(0, 10);
const dayOf = date => Number(date.slice(8, 10));

/** The next date on or after `from` that falls on `day` of a month (the month's last day when it is shorter). */
export function nextDueDate(from, day) {
  const start = new Date(`${from}T00:00:00Z`);
  for (let k = 0; k < 2; k++) {
    const year = start.getUTCFullYear();
    const month = start.getUTCMonth() + k;
    const due = new Date(Date.UTC(year, month, Math.min(day, lastDay(year, month))));
    if (iso(due) >= from) return iso(due);
  }
  return null; // unreachable: next month always has the day
}

/** Due dates from `from` to `until`, inclusive, one per month. */
export function dueDates(from, until, day) {
  const dates = [];
  let date = nextDueDate(from, day);
  while (date && date <= until) {
    dates.push(date);
    date = nextDueDate(iso(new Date(Date.parse(date) + DAY)), day);
  }
  return dates;
}

/** The middle of days of the month that may sit across a month's end: the 30th and the 2nd meet at the 1st. */
function middleDay(days) {
  // Seen from each day in turn, the others within half a month of it; the closest view is the one to take.
  const each = [...new Set(days)];
  const views = each.map(from => {
    const seen = d => from + ((((d - from + 15) % 31) + 31) % 31) - 15;
    const places = each.map(seen);
    return { near: days.map(seen), spread: Math.max(...places) - Math.min(...places) };
  });
  const { near } = views.reduce((best, view) => (view.spread < best.spread ? view : best));
  return ((Math.round(median(near)) + 30) % 31) + 1;
}

/**
 * A card's repayment day and whether it's a fixed amount or the whole balance. Needs two recent repayments on about
 * the same day; one payment is not a pattern.
 */
export function learnRepayments(payments, today) {
  const since = iso(new Date(Date.parse(today) - MONTHS * 31 * DAY));
  const recent = payments.filter(p => p.date >= since && p.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  if (recent.length < 2) return null;
  if ((Date.parse(today) - Date.parse(recent.at(-1).date)) / DAY > STILL_PAYING_DAYS) return null;
  const days = recent.map(p => dayOf(p.date));
  const day = middleDay(days);
  // Spread across the month end counts as close: the 30th and the 2nd are three days apart.
  const apart = d => Math.min(Math.abs(d - day), 31 - Math.abs(d - day));
  if (days.some(d => apart(d) > DAY_SPREAD)) return null;
  const amounts = recent.map(p => p.amount);
  const fixed = amounts.every(a => Math.abs(a - amounts.at(-1)) <= amounts.at(-1) * 0.01) && recent.length >= 3;
  return { day, amount: fixed ? amounts.at(-1) : null, count: recent.length, last: recent.at(-1).date };
}

/**
 * A card's repayments, each once: the bank's side and the card's side of one are the same amount within a few days.
 * The bank's side stands for it, as that is the day the money leaves; the nearest pairs are matched first.
 */
function eachOnce(payments, scale) {
  const cents = p => Math.round(p.amount * scale);
  const bank = payments.filter(p => p.bank);
  const card = payments.filter(p => !p.bank);
  const waiting = byDay(c => [`${cents(c)}`], card);
  const matched = new Set();
  for (let gap = 0; gap <= PAIR_DAYS; gap++) {
    for (const b of bank) {
      if (matched.has(b)) continue;
      const c = waiting.nearest(b.date, [`${cents(b)}`], gap);
      if (c) matched.add(b).add(c);
    }
  }
  return [...bank, ...card.filter(c => !matched.has(c))];
}

/**
 * Cards and their repayment plan. A card is a debt account without loan terms. Repayments are money arriving on the
 * card; when there's a single card, money leaving a bank account marked "Card repayment" counts for it too.
 */
export function cardRepayments({ meta, transactions, currency, rates = null, today, until }) {
  const scale = 10 ** currencies[currency];
  // Only cards that count today: a hidden or closed card has no repayments ahead.
  // Nor is an overdraft one: whatever arrives on its account pays it back.
  const cards = meta.accounts.filter(
    a => a.kind === 'Debt' && !a.loan && a.type !== 'overdraft' && !locked(a, today) && counts(a, today),
  );
  if (!cards.length) return { cards: [], unknown: [] };
  const value = (amount, account) => Number(reportMinor(amount, account, { currency, rates })) / scale;
  const byId = new Map(meta.accounts.map(a => [a.id, a]));
  const onlyCard = cards.length === 1 ? cards[0].id : null;
  const paymentsOf = new Map(cards.map(c => [c.id, []]));
  // The bank's side of repayments, kept with the account each left: that is how the paying account is learned.
  const bankSide = [];
  for (const t of transactions) {
    if (!settled(t)) continue;
    const account = byId.get(t.accountId);
    if (!account) continue;
    const toCard = paymentsOf.has(t.accountId) && t.kind === 'Transfer';
    const leftBank = account.kind !== 'Debt' && t.category === 'Card repayment' && t.kind !== 'Income';
    const fromBank = onlyCard && leftBank;
    if (!toCard && !leftBank) continue;
    try {
      const payment = { date: t.date, amount: value(t.amount, account), id: t.id };
      if (leftBank) bankSide.push({ ...payment, accountId: account.id });
      if (toCard || fromBank) paymentsOf.get(toCard ? t.accountId : onlyCard).push({ ...payment, bank: leftBank });
    } catch {
      // no exchange rate for this payment's currency
    }
  }
  const since = iso(new Date(Date.parse(today) - MONTHS * 31 * DAY));
  const cents = amount => Math.round(amount * scale);
  const arrived = new Map(
    cards.map(card => [
      card.id,
      byDay(
        p => [`${cents(p.amount)}`],
        paymentsOf.get(card.id).filter(p => !p.bank),
      ),
    ]),
  );
  const seenOn = (card, b) => arrived.get(card.id).some(b.date, `${cents(b.amount)}`, PAIR_DAYS);
  /**
   * The account a card is repaid from: the one set on the card, else the single account its repayments left (matched
   * by amount within a few days). Ambiguous or too few: not known.
   */
  const payerOf = card => {
    const named = byId.get(card.paidFrom);
    if (named && named.id !== card.id) return { id: named.id, name: named.name, from: 'set' };
    const recent = bankSide.filter(b => b.date >= since && b.date <= today);
    // A movement that could be the repayment of more than one card says nothing about either.
    const own = recent.filter(
      b => card.id === onlyCard || (seenOn(card, b) && cards.every(other => other === card || !seenOn(other, b))),
    );
    const ids = new Set(own.map(b => b.accountId));
    if (own.length < 2 || ids.size !== 1) return null;
    const account = byId.get(own[0].accountId);
    return { id: account.id, name: account.name, from: 'learned' };
  };
  const ordinary = withoutOneOffs(transactions);
  const monthsBack = Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1 - i);
    return iso(d).slice(0, 7);
  });
  const result = [];
  const unknown = [];
  for (const card of cards) {
    const payments = eachOnce(paymentsOf.get(card.id), scale);
    const learned = learnRepayments(payments, today);
    const set = Number.isInteger(card.repaymentDay) ? card.repaymentDay : null;
    const spentMonths = monthsBack
      .map(
        month =>
          metrics({ ...meta, transactions: ordinary.filter(t => t.accountId === card.id) }, month, { currency, rates })
            .spending,
      )
      .filter(spent => spent > 0);
    const monthly = spentMonths.length ? spentMonths.reduce((s, v) => s + v, 0) / spentMonths.length : 0;
    if (set === null && !learned) {
      if (monthly > 0 || payments.length) unknown.push({ id: card.id, name: card.name });
      continue;
    }
    let owed;
    try {
      // What is owed on a card no statement has said is unknown, as one without an exchange rate is.
      if (card.balanceUnknown) throw Error('Balance unknown.');
      owed = Math.max(0, value(owned(card), card));
    } catch {
      unknown.push({ id: card.id, name: card.name });
      continue;
    }
    const day = set ?? learned.day;
    // A day set by hand pays the whole balance. A learned fixed amount keeps being that amount, never more than owed.
    // Learned from whole payments: yours is your share of it, as the balance owed is.
    const part = card.share === undefined ? 1 : card.share / 100;
    const fixed = set === null && learned.amount !== null ? learned.amount * part : null;
    const due = dueDates(today, until, day).map((date, i) => {
      const amount = i === 0 ? (fixed === null ? owed : Math.min(fixed, owed)) : (fixed ?? monthly);
      return { date, amount };
    });
    result.push({
      id: card.id,
      name: card.name,
      day,
      from: set === null ? 'learned' : 'set',
      pays: fixed === null ? 'balance' : 'fixed',
      owed,
      monthly,
      due,
      payer: payerOf(card),
    });
  }
  return { cards: result, unknown };
}

/**
 * Loan repayments for the cash forecast and runway. A repayment is a Transfer, never spending, so without this the
 * money it takes each month would be missing. Learned only from repayments seen arriving on the loan, each with its
 * bank-side transfer: a loan kept by hand with none is most likely paid as bank spending, which already counts. Left
 * out when a bill added by hand on it counts it (`manual`, the active hand-added bills); named, not counted, when it
 * can't be told (some repayments without their transfer, or a bill of the same amount elsewhere).
 */
export function loanRepayments({ meta, transactions, currency, rates = null, today, until, manual = [] }) {
  const scale = 10 ** currencies[currency];
  const loans = meta.accounts.filter(a => a.kind === 'Debt' && a.loan && !locked(a, today) && counts(a, today));
  if (!loans.length) return { loans: [], unknown: [] };
  const value = (amount, account) => Number(reportMinor(amount, account, { currency, rates })) / scale;
  const byId = new Map(meta.accounts.map(a => [a.id, a]));
  // The same money: equal in minor units, in the same currency.
  const money = t => {
    const code = byId.get(t.accountId)?.currency;
    try {
      return `${minor(t.amount, currencies[code])}:${code}`;
    } catch {
      return null;
    }
  };
  const cash = transactions.filter(t => settled(t) && byId.get(t.accountId) && byId.get(t.accountId).kind !== 'Debt');
  const left = cash.filter(s => s.kind === 'Transfer').map(row => ({ row, at: Date.parse(row.date) }));
  const sameMoney = Map.groupBy(left, s => `${money(s.row)}`);
  const since = iso(new Date(Date.parse(today) - MONTHS * 31 * DAY));
  const result = [];
  const unknown = [];
  let weighed = 0;
  // Loans with recent repayments and a known balance, each repayment with the bank rows that could be its other side.
  const candidates = [];
  for (const loan of loans) {
    const arriving = transactions.filter(t => t.accountId === loan.id && t.kind === 'Transfer' && settled(t));
    const recent = arriving.filter(t => t.date >= since);
    if (!recent.length) continue;
    let owed;
    try {
      if (loan.balanceUnknown) throw Error('Balance unknown.');
      owed = Math.max(0, value(owned(loan), loan));
    } catch {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    if (owed <= 0) continue;
    // No loan is repaid this often; past it, which row paid what isn't worked out.
    weighed += recent.length;
    const options =
      weighed > MOST_REPAYMENTS
        ? []
        : recent.map(t => {
            const at = Date.parse(t.date);
            return (sameMoney.get(`${money(t)}`) ?? [])
              .filter(s => Math.abs(s.at - at) <= PAIR_DAYS * DAY)
              .map(s => s.row.id);
          });
    if (weighed > MOST_REPAYMENTS || options.flat().length > MOST_OPTIONS) {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    candidates.push({ loan, arriving, recent, owed, options });
  }
  const sidesOf = bankSides(candidates, cash);
  for (const { loan, arriving, recent, owed } of candidates) {
    // Each recent repayment's bank side: a transfer of the same money, each bank row used once across every loan. Only
    // when every one has its transfer is the money known to leave cash without being spending. None at all: paid as
    // spending (a fee, a late booking or another currency on the bank side) or from an account not here, and either
    // way already right. Some but not all, or one bank row that could be either of two loans': can't be told, so named.
    const sides = sidesOf.get(loan.id);
    if (sides === null) {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    const paired = sides.filter(Boolean).length;
    if (!paired) {
      // A bank transfer close to each (a fee on top, a slow booking): money that left cash, but not provably this
      // repayment, so named. None at all: spending, or paid from an account not here.
      const close = t => {
        const at = Date.parse(t.date);
        const b = Number(t.amount);
        return left.some(s => {
          if (Math.abs(s.at - at) > ROUGH_DAYS * DAY) return false;
          const a = Number(s.row.amount);
          return Math.abs(a - b) <= Math.max(a, b) * ROUGH_SHARE;
        });
      };
      if (recent.some(close)) unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    if (paired < recent.length) {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    const part = loan.share === undefined ? 1 : loan.share / 100;
    const payments = [];
    for (const t of arriving) {
      try {
        payments.push({ date: t.date, amount: value(t.amount, loan), id: t.id });
      } catch {
        // no exchange rate for this payment's currency
      }
    }
    const learned = learnRepayments(payments, today);
    if (!learned) {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    const inWindow = payments.filter(p => p.date >= since);
    const amount = (learned.amount ?? inWindow.reduce((s, p) => s + p.amount, 0) / inWindow.length) * part;
    // A bill added by hand on the loan already counts it. One of about the same amount each month (whole or your share)
    // may be it or may be rent: can't be told, so named rather than counted twice or dropped.
    if (manual.some(r => r.accountId === loan.id)) continue;
    const about = (a, b) => Math.abs(a - b) <= b * 0.02;
    if (manual.some(r => r.cadence === 'monthly' && (about(r.monthly, amount) || about(r.monthly, amount / part)))) {
      unknown.push({ id: loan.id, name: loan.name });
      continue;
    }
    let owing = owed;
    const due = dueDates(today, until, learned.day).flatMap(date => {
      const pay = Math.min(amount, owing);
      owing -= pay;
      return pay > 0 ? [{ date, amount: pay }] : [];
    });
    // The account it is paid from: set on the loan, else the single account the repayments' transfers left.
    const named = byId.get(loan.paidFrom);
    let payer = named && named.id !== loan.id ? { id: named.id, name: named.name, from: 'set' } : null;
    // Loans that could share bank rows each have rows of their own, but which account paid which isn't proven.
    if (!payer && !sidesOf.shared.has(loan.id)) {
      const ids = sides.map(s => s.accountId);
      if (ids.length >= 2 && new Set(ids).size === 1) {
        const account = byId.get(ids[0]);
        payer = { id: account.id, name: account.name, from: 'learned' };
      }
    }
    result.push({ id: loan.id, name: loan.name, from: 'learned', owed, monthly: amount, due, payer });
  }
  return { loans: result, unknown };
}

/**
 * The bank row that pays each loan's recent repayments, each row used once across every loan. Loans that could share a
 * row are matched together: when their repayments can't all have a row of their own, which loan a shared row paid
 * can't be told, so each of them gets null (named, not counted), whatever order the loans come in.
 * @param {{ loan: { id: string }, options: string[][] }[]} candidates
 * @param {{ id: string, accountId: string }[]} cash
 * @returns {Map<string, ({ id: string, accountId: string } | undefined)[] | null> & { shared: Set<string> }}
 */
function bankSides(candidates, cash) {
  const rows = new Map(cash.map(s => [s.id, s]));
  const sides = new Map();
  const shared = new Set();
  // Loans joined by a bank row they could both use.
  const group = new Map(candidates.map(c => [c.loan.id, c.loan.id]));
  const root = id => (group.get(id) === id ? id : root(group.get(id)));
  const user = new Map();
  for (const c of candidates) {
    for (const id of c.options.flat()) {
      if (user.has(id)) group.set(root(c.loan.id), root(user.get(id)));
      else user.set(id, c.loan.id);
    }
  }
  const groups = Map.groupBy(candidates, c => root(c.loan.id));
  for (const members of groups.values()) {
    // Every repayment of these loans against the bank rows: a matching that gives each the most rows it can.
    const wanted = members.flatMap(c => c.options.map((options, i) => ({ loan: c.loan.id, i, options })));
    const holder = new Map();
    const reach = (need, seen) => {
      for (const id of need.options) {
        if (seen.has(id)) continue;
        seen.add(id);
        if (!holder.has(id) || reach(holder.get(id), seen)) {
          holder.set(id, need);
          return true;
        }
      }
      return false;
    };
    const matched = wanted.filter(need => need.options.length && reach(need, new Set())).length;
    const together = members.length > 1;
    const short = matched < wanted.filter(need => need.options.length).length;
    for (const c of members) {
      if (together) shared.add(c.loan.id);
      if (together && short && c.options.some(o => o.length)) {
        sides.set(c.loan.id, null);
        continue;
      }
      const found = c.options.map(() => undefined);
      for (const [id, need] of holder) if (need.loan === c.loan.id) found[need.i] = rows.get(id);
      sides.set(c.loan.id, found);
    }
  }
  return Object.assign(sides, { shared });
}
