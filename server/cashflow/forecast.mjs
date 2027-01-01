// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash forecast inputs from stored data: spendable balance, regular income, bills and usual other spending. Only
// income that repeats counts, because a forecast that assumes a windfall is worse than none.
import { countedTransactions, counts, locked } from '../../shared/accounts/accountstatus.mjs';
import { netOfOverdrafts } from '../../shared/accounts/overdraft.mjs';
import { projectCash } from '../../shared/cashflow/forecast.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { balanceMinor, currencies, metrics, owned, ownedTransactions } from '../../shared/core/domain.mjs';
import { addDays, daysBetween } from '../../shared/core/period.mjs';
import { cardRepayments, loanRepayments } from './cards.mjs';
import { withoutOneOffs } from './oneoffs.mjs';
import { upcomingTransfers } from './plannedtransfers.mjs';
import { applyEdits, upcomingBills } from './recurring.mjs';
import { recurringPayments } from './spending.mjs';

const MONTHS = 6;
const STALE_DAYS = 30;
const DAYS_PER_MONTH = 30.44;
export const FORECAST_DAYS = [30, 60, 90];

const earlierMonths = today => {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: MONTHS }, (_, i) => new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7));
};

/**
 * The month the records begin in when that is after its first week, as when a bank is first connected; null otherwise.
 * What it holds is part of a month, so an average with it is too low.
 */
export function monthBegunLate(transactions) {
  const first = transactions.reduce((day, t) => (t.date < day ? t.date : day), '9999-12-31');
  return transactions.length && Number(first.slice(8)) > 7 ? first.slice(0, 7) : null;
}

/**
 * Average spending of recent complete months, without one-offs. Months without any are left out, and so is a month
 * with a payment no exchange rate converts: it is unknown, never smaller.
 */
export function usualSpending(transactions, meta, { currency, rates, today }) {
  const ordinary = withoutOneOffs(transactions);
  const begun = monthBegunLate(transactions);
  const months = earlierMonths(today)
    .map(month => ({
      month,
      ...metrics({ ...meta, transactions: ordinary }, month, { currency, rates, leaveOut: true }),
    }))
    .filter(m => !m.unconverted && m.spending > 0);
  // Part of a month is still better than nothing to go by.
  const whole = months.filter(m => m.month !== begun);
  const known = whole.length ? whole : months;
  return known.length ? known.reduce((sum, m) => sum + m.spending, 0) / known.length : null;
}

const NO_RATE = /^Exchange rates are unavailable/;
/**
 * Accounts whose currency no exchange rate converts are left out whole, their balance and their payments, and named:
 * counting their spending against the others' cash would shorten the runway with money it doesn't count.
 */
function withRates(meta, transactions, { currency, rates, today }) {
  const since = `${earlierMonths(today).at(-1)}-01`; // as far back as usual spending is learned from
  const left = [];
  // An overdrawn account starts below zero, so the next money in pays it back.
  const accounts = netOfOverdrafts(meta.accounts).filter(account => {
    try {
      reportMinor('1', account, { currency, rates });
      return true;
    } catch (error) {
      if (!NO_RATE.test(error.message)) throw error;
      if (counts(account)) left.push(account.name);
      return false;
    }
  });
  const kept = new Set(accounts.map(a => a.id));
  const gone = new Set(meta.accounts.filter(a => !kept.has(a.id) && counts(a)).map(a => a.id));
  return {
    meta: { ...meta, accounts },
    transactions: transactions.filter(t => kept.has(t.accountId)),
    left,
    // Whether money that comes or goes as usual is among it: any of `kinds` in these months, one-offs aside.
    lacksFlow: kinds =>
      withoutOneOffs(transactions).some(t => gone.has(t.accountId) && kinds.includes(t.kind) && t.date >= since),
  };
}

/** Income that repeats, with a person's corrections ("not regular", a confirmed one). Money paid back is less spending
 *  already, never pay. */
function regularIncome(transactions, accounts, { corrections, currency, rates, today }) {
  const incomeRows = transactions.filter(t => t.kind === 'Income' && !t.refundOf).map(t => ({ ...t, kind: 'Expense' }));
  // Detection can mistake a one-off for regular income; a person's "not regular" wins, as it does for bills. Income
  // corrections share the bills' store under their own ids, so the two can never touch each other.
  const detected = recurringPayments(incomeRows, accounts, { currency, rates, today });
  return applyEdits(
    { ...detected, items: detected.items.map(item => ({ ...item, id: `income:${item.id}` })) },
    corrections,
    { currency, rates, today, manual: false },
  );
}

/**
 * The days the main pay arrived, and when the next is expected: the largest income that still runs and can be relied
 * on (steady, or confirmed by the person). Null without one, so no pay period is offered on a guess.
 */
export function payDays({ meta: everything, transactions: every, corrections = null, currency, rates = null, today }) {
  const { meta, transactions: all } = withRates(everything, every, { currency, rates, today });
  const transactions = ownedTransactions(all, meta.accounts);
  const income = regularIncome(transactions, meta.accounts, { corrections, currency, rates, today });
  const main = income.items
    .filter(item => item.active && (item.steady || item.confirmed) && item.ids?.length)
    .sort((a, b) => b.monthly - a.monthly)[0];
  if (!main) return null;
  const dateOf = new Map(transactions.map(t => [t.id, t.date]));
  const dates = [...new Set(main.ids.map(id => dateOf.get(id)).filter(Boolean))].sort();
  return { name: main.name, cadence: main.cadence, dates, next: main.next };
}

/**
 * Months your money would last at usual spending. Cash comes first; investments are shown separately because selling
 * them takes time and can cost money. Locked accounts never count. Unknown spending stays unknown: no number.
 */
export function cashRunway({ meta: everything, transactions: every, recurring, currency, rates = null, today }) {
  const scale = 10 ** currencies[currency];
  const { meta, transactions: all, left, lacksFlow } = withRates(everything, every, { currency, rates, today });
  const transactions = ownedTransactions(all, meta.accounts);
  // A balance no statement has said is left out and named, so the months say what they don't include.
  const unknown = [];
  const summed = new Set();
  const reachable = kinds => a => kinds.includes(a.kind) && !locked(a, today) && counts(a, today);
  const sum = kinds =>
    meta.accounts.filter(reachable(kinds)).reduce((total, account) => {
      try {
        const value = Number(balanceMinor(account, { currency, rates })) / scale;
        summed.add(account.id);
        return total + value;
      } catch (error) {
        if (error.balanceUnknown) unknown.push(account.name);
        return total;
      }
    }, 0);
  const manual = recurring.items.filter(r => r.manual && r.active).reduce((s, r) => s + r.monthly, 0);
  const usual = usualSpending(transactions, meta, { currency, rates, today });
  if (usual === null) return null;
  // Loan repayments are transfers, never spending, but they take cash every month all the same.
  const until = addDays(today, 31);
  const repayments = loanRepayments({
    meta,
    transactions: countedTransactions(all, meta.accounts),
    currency,
    rates,
    today,
    until,
    manual: recurring.items.filter(r => r.manual && r.active),
  });
  const loans = repayments.loans.reduce((s, l) => s + l.monthly, 0);
  const monthly = usual + manual + loans;
  const cash = sum(['Cash']);
  const investments = sum(['Investments', 'Crypto']);
  const short = kinds => everything.accounts.filter(reachable(kinds)).some(a => !summed.has(a.id));
  return {
    currency,
    monthly,
    cash,
    months: Math.max(0, cash) / monthly,
    investments,
    withInvestments: Math.max(0, cash + investments) / monthly,
    ...(loans > 0 ? { loans } : {}),
    // Loans whose repayments can't be measured: named, so the months don't look complete without them.
    loansUnknown: repayments.unknown,
    unknown,
    left,
    // Whether each sum lacks an account: by account, since two can share a name.
    lacks: {
      cash: short(['Cash']),
      investments: short(['Investments', 'Crypto']),
      // Spending or a regular payment no exchange rate converts: the months may be fewer.
      spending: recurring.unconverted > 0 || lacksFlow(['Expense']),
    },
  };
}

/** The first point below `level`, in the same whole units, or null. */
const under = (points, level, back) => {
  const point = points.find(p => p.balance < level);
  return point ? back(point) : null;
};

export function cashForecast({
  meta: everything,
  transactions: every,
  recurring,
  corrections = null,
  planned = [],
  currency,
  rates = null,
  today,
  days = 30,
}) {
  const scale = 10 ** currencies[currency];
  const { meta, transactions: all, left, lacksFlow } = withRates(everything, every, { currency, rates, today });
  const transactions = ownedTransactions(all, meta.accounts);
  const staleBefore = addDays(today, -STALE_DAYS);
  let start = 0;
  const cash = meta.accounts.filter(a => a.kind === 'Cash' && !locked(a, today) && counts(a, today));
  // What a person wants to keep on each account, summed: the line the whole forecast is held against.
  const kept = account =>
    account.reserve === undefined
      ? 0
      : Number(reportMinor(owned(account, account.reserve), account, { currency, rates })) / scale;
  let reserve = 0;
  const unknown = [];
  const unrated = new Set();
  const valued = new Set();
  for (const account of cash) {
    try {
      start += Number(balanceMinor(account, { currency, rates })) / scale;
      valued.add(account.id);
      reserve += kept(account);
    } catch (error) {
      // No balance known yet, or no exchange rate for this account's currency: left out, and named.
      (error.balanceUnknown ? unknown : left).push(account.name);
      if (!error.balanceUnknown) unrated.add(account.id);
    }
  }
  const until = addDays(today, days);
  // Planned transfers from today on; `counted` when inside these weeks and valued. One leaving an account still
  // locked throughout is listed but counts for nothing.
  const accountOf = new Map(meta.accounts.map(a => [a.id, a]));
  const opens = a => typeof a.availableOn === 'string' && a.availableOn <= until;
  const transfers = upcomingTransfers(planned, meta.accounts, { currency, rates, today }).map(t => {
    const source = accountOf.get(t.from?.id);
    const stuck = Boolean(source) && locked(source, t.date) && !opens(source);
    return { ...t, counted: t.value !== null && t.date <= until && !stuck, ...(stuck ? { locked: true } : {}) };
  });
  const isUnpriced = t => t.value === null && t.date <= until && !t.locked;
  // On an account owned in part only that part moves: `out` and `in` carry each side's.
  const moving = transfers.filter(t => t.counted);
  // Locked cash with an exact day inside the forecast arrives then, at today's balance (plus any planned transfer
  // into it). A lock known only by its year never does.
  const freed = [];
  const arriving = [];
  for (const account of meta.accounts) {
    if (account.kind !== 'Cash' || !counts(account, today) || !locked(account, today)) continue;
    if (typeof account.availableOn !== 'string' || account.availableOn > until) continue;
    try {
      const amount = Number(balanceMinor(account, { currency, rates })) / scale;
      valued.add(account.id);
      if (amount > 0) freed.push({ name: account.name, date: account.availableOn, amount });
      if (amount > 0 || moving.some(t => t.to?.id === account.id || t.from?.id === account.id)) arriving.push(account);
    } catch (error) {
      (error.balanceUnknown ? unknown : left).push(account.name);
    }
  }
  // Cash the total lacks (no balance known, or no rate): reachable now, or arriving in these weeks. With any, what is
  // held is only what is known, so no day it runs short and nothing free to spend can be said.
  const lacking = everything.accounts.filter(a => a.kind === 'Cash' && counts(a, today) && !valued.has(a.id));
  const lacks = {
    now: lacking.some(a => !locked(a, today)),
    later: lacking.some(a => locked(a, today) && typeof a.availableOn === 'string' && a.availableOn <= until),
    // Money in or out that no exchange rate converts: a regular payment due in these weeks, the months usual spending
    // and income are learned from, or a transfer planned into or out of cash in these weeks.
    flows:
      (recurring.unratedNext ?? []).some(date => date <= until) ||
      lacksFlow(['Expense', 'Income']) ||
      transfers.some(t => isUnpriced(t) && [t.from?.id, t.to?.id].some(id => accountOf.get(id)?.kind === 'Cash')),
  };
  const partial = lacks.now || lacks.later || lacks.flows;
  // No known cash now and nothing arriving: no cash to forecast. Cash that only arrives later starts from zero.
  // A planned transfer keeps the forecast, even an empty one, so the plan can be seen and taken back.
  if (!cash.some(a => valued.has(a.id)) && !arriving.length && !transfers.length) return null;

  const income = regularIncome(transactions, meta.accounts, { corrections, currency, rates, today });
  const incomeBills = upcomingBills(income.items, today, days).items;
  // Cards with a known repayment day: their purchases leave the bank on that day, as one repayment, so neither their
  // bills nor their everyday spending count again as they happen.
  // Repayments are learned from whole payments (the card and the paying account may be owned in different parts).
  const repayments = cardRepayments({
    meta,
    transactions: countedTransactions(all, meta.accounts),
    currency,
    rates,
    today,
    until,
  });
  const loanPaid = loanRepayments({
    meta,
    transactions: countedTransactions(all, meta.accounts),
    currency,
    rates,
    today,
    until,
    manual: recurring.items.filter(r => r.manual && r.active),
  });
  const onCard = new Set(repayments.cards.map(c => c.id));
  const bills = upcomingBills(recurring.items, today, days).items.filter(b => !onCard.has(b.accountId));
  const usual = usualSpending(transactions, meta, { currency, rates, today });
  // Nothing known about what comes or goes: no forecast, unless there are planned transfers to show.
  if (
    usual === null &&
    !bills.length &&
    !incomeBills.length &&
    !repayments.cards.length &&
    !loanPaid.loans.length &&
    !transfers.length
  ) {
    return null;
  }

  const cardBills = id =>
    recurring.items.filter(r => r.active && r.accountId === id).reduce((s, r) => s + r.monthly, 0);
  const cardEveryday = repayments.cards.reduce((s, c) => s + Math.max(0, c.monthly - cardBills(c.id)), 0);
  const otherMonthly = Math.max(0, (usual ?? 0) - recurring.monthly - cardEveryday);
  // Between reachable accounts the total doesn't move; a transfer leaving or entering reachable cash does, on its day.
  // A transfer into locked cash that frees in these weeks comes back with it.
  const since = new Map([
    ...cash.filter(a => !unrated.has(a.id)).map(a => [a.id, today]),
    ...arriving.map(a => [a.id, a.availableOn]),
  ]);
  const lands = (id, date) => (since.get(id) > date ? since.get(id) : date);
  // Money can't leave a locked account before it opens: such a transfer waits for that day, on both sides.
  const leaves = t => (t.from ? lands(t.from.id, t.waits ?? t.date) : t.date);
  const reaches = t => (t.to ? lands(t.to.id, leaves(t)) : leaves(t));
  const crossing = moving.flatMap(t => {
    const sides = [
      ...(since.has(t.to?.id) ? [{ date: reaches(t), amount: t.in }] : []),
      ...(since.has(t.from?.id) ? [{ date: leaves(t), amount: -t.out }] : []),
    ];
    // Both sides reachable on the same day, for the same part: the total doesn't move at all.
    return sides.length === 2 && sides[0].date === sides[1].date && t.in === t.out ? [] : sides;
  });
  // Each event says which part of the forecast it is and, where it has one, its name: what reaches the lowest point.
  const events = [
    ...crossing.map(e => ({ ...e, part: 'moves' })),
    ...incomeBills.map(b => ({ date: b.date, amount: b.value, part: 'income', name: b.name })),
    ...bills.map(b => ({ date: b.date, amount: -b.value, part: 'bills', name: b.name })),
    ...repayments.cards.flatMap(c =>
      c.due.map(d => ({ date: d.date, amount: -d.amount, part: 'cards', name: c.name })),
    ),
    ...loanPaid.loans.flatMap(l => l.due.map(d => ({ date: d.date, amount: -d.amount, part: 'loans', name: l.name }))),
    ...freed.map(f => ({ date: f.date, amount: f.amount, part: 'freed', name: f.name })),
  ];
  // A stale balance (including cash arriving later) makes everything after it a guess, so it's named. A synced
  // account is as fresh as its last read.
  const readOn = a => a.source?.syncedAt?.slice(0, 10) ?? a.asOf;
  const stale = [...cash, ...arriving]
    .filter(a => readOn(a) < staleBefore)
    .map(a => ({ name: a.name, asOf: readOn(a) }));
  // The same weeks per account, since a positive total doesn't mean the account a bill leaves has enough. Each gets
  // only what is known to be its own; spending and bills seen on no single account stay apart, named and summed.
  const paying = [...cash, ...arriving.filter(a => !cash.includes(a))];
  const ownId = new Set(paying.map(a => a.id));
  const sum = list => list.reduce((total, n) => total + n, 0);
  const accounts = [];
  for (const account of paying) {
    let balance;
    try {
      balance = Number(balanceMinor(account, { currency, rates })) / scale;
    } catch {
      continue; // already named in `left` or `unknown`
    }
    const waits = arriving.includes(account);
    // Money still locked has nothing to keep yet.
    const keep = waits ? 0 : kept(account);
    const comingIn = incomeBills.filter(b => b.accountId === account.id);
    const goingOut = bills.filter(b => b.accountId === account.id);
    // Repayments of the cards known to be paid from here.
    const repaying = repayments.cards.filter(c => c.payer?.id === account.id).flatMap(c => c.due);
    const loansHere = loanPaid.loans.filter(l => l.payer?.id === account.id).flatMap(l => l.due);
    const awaits = transfers.some(t => isUnpriced(t) && t.to?.id === account.id);
    const movedIn = moving.filter(t => t.to?.id === account.id);
    const movedOut = moving.filter(t => t.from?.id === account.id);
    // Whole minor units all the way: sums of fractions can land a hair under zero when bills use a balance up
    // exactly, and that would be a warning about nothing.
    const units = amount => Math.round(amount * scale);
    const back = point => ({ date: point.date, balance: point.balance / scale });
    const line = projectCash({
      start: waits ? 0 : units(balance),
      today,
      days,
      events: [
        ...comingIn.map(b => ({ date: b.date, amount: units(b.value) })),
        ...goingOut.map(b => ({ date: b.date, amount: -units(b.value) })),
        ...repaying.map(d => ({ date: d.date, amount: -units(d.amount) })),
        ...loansHere.map(d => ({ date: d.date, amount: -units(d.amount) })),
        ...movedIn.map(t => ({ date: reaches(t), amount: units(t.in) })),
        ...movedOut.map(t => ({ date: leaves(t), amount: -units(t.out) })),
        ...(waits ? [{ date: account.availableOn, amount: units(balance) }] : []),
      ],
    });
    accounts.push({
      id: account.id,
      name: account.name,
      start: waits ? 0 : balance,
      ...(waits ? { arrives: { date: account.availableOn, amount: balance } } : {}),
      income: sum(comingIn.map(b => units(b.value))) / scale,
      bills: sum(goingOut.map(b => units(b.value))) / scale,
      cards: sum(repaying.map(d => units(d.amount))) / scale,
      loans: sum(loansHere.map(d => units(d.amount))) / scale,
      movedIn: sum(movedIn.map(t => units(t.in))) / scale,
      movedOut: sum(movedOut.map(t => units(t.out))) / scale,
      lowest: back(line.lowest),
      end: line.end.balance / scale,
      // The first day its own bills would take it below zero, with how far.
      // Not known when a transfer into it has no exchange rate: that money may cover it.
      short: line.firstNegative && !awaits ? back(line.firstNegative) : null,
      // The amount to keep here, and the first day the account would hold less.
      ...(keep > 0 ? { reserve: keep, under: awaits ? null : under(line.points, units(keep), back) } : {}),
      balances: line.points.map(point => point.balance / scale),
    });
  }
  const apart = {
    income: sum(incomeBills.filter(b => !ownId.has(b.accountId)).map(b => b.value)),
    bills: sum(bills.filter(b => !ownId.has(b.accountId)).map(b => b.value)),
    cards: sum(repayments.cards.filter(c => !ownId.has(c.payer?.id)).flatMap(c => c.due.map(d => d.amount))),
    loans: sum(loanPaid.loans.filter(l => !ownId.has(l.payer?.id)).flatMap(l => l.due.map(d => d.amount))),
    everyday: (otherMonthly / DAYS_PER_MONTH) * days,
  };
  const cents = amount => Math.round(amount * scale);
  // Judged in whole minor units: amounts that use cash up exactly leave zero, not a hair below it.
  const points = projectCash({ start, today, days, events, dailySpending: otherMonthly / DAYS_PER_MONTH }).points.map(
    p => ({
      date: p.date,
      balance: cents(p.balance) / scale || 0,
    }),
  );
  const whole = {
    points,
    lowest: points.reduce((low, p) => (p.balance < low.balance ? p : low), points[0]),
    end: points.at(-1),
    firstNegative: partial ? null : (points.find(p => p.balance < 0) ?? null),
  };
  // How cash gets from today to its lowest point: each part's events up to that day, everyday spending for the days
  // before it, and the named ones in date order. They add up to the lowest point from where cash starts.
  const reached = events
    .map(e => ({ ...e, date: e.date < today ? today : e.date }))
    .filter(e => e.date <= whole.lowest.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const toLowest = {
    parts: Object.fromEntries(
      ['income', 'bills', 'cards', 'loans', 'moves', 'freed'].map(part => [
        part,
        cents(reached.filter(e => e.part === part).reduce((sum, e) => sum + e.amount, 0)) / scale,
      ]),
    ),
    everyday: -cents((otherMonthly / DAYS_PER_MONTH) * points.findIndex(p => p.date === whole.lowest.date)) / scale,
    items: reached
      .filter(e => e.name)
      .map(e => ({ date: e.date, name: e.name, part: e.part, amount: cents(e.amount) / scale })),
  };
  const usable = usableUntilIncome({
    income,
    incomeBills,
    events,
    meta,
    today,
    start,
    reserve,
    everydayPerDay: otherMonthly / DAYS_PER_MONTH,
    end: whole.end.date,
    value: account => Number(balanceMinor(account, { currency, rates })) / scale,
    limit: account => Number(reportMinor(owned(account, account.creditLimit), account, { currency, rates })) / scale,
    cents,
    scale,
  });
  return {
    currency,
    days,
    start,
    stale,
    left,
    unknown,
    lacks,
    partial,
    ...whole,
    toLowest,
    // What the accounts are meant to keep between them, and the first day all cash together would be less.
    ...(reserve > 0
      ? {
          reserve,
          belowReserve: partial
            ? null
            : under(
                whole.points.map(p => ({ ...p, balance: cents(p.balance) })),
                cents(reserve),
                p => ({ date: p.date, balance: p.balance / scale }),
              ),
        }
      : {}),
    assumes: { income: income.monthly, bills: recurring.monthly, other: otherMonthly },
    // What the income assumption is made of, and what a person said isn't regular.
    income: income.items
      .filter(item => item.active)
      .map(item => ({ id: item.id, name: item.name, monthly: item.monthly })),
    incomeHidden: income.hidden,
    // Card repayments it counts, and cards whose repayment day isn't known yet.
    cards: repayments.cards.map(({ id, name, day, from, pays, owed, due, payer }) => ({
      id,
      name,
      day,
      from,
      pays,
      owed,
      due,
      payer,
    })),
    cardsUnknown: repayments.unknown,
    loans: loanPaid.loans.map(({ id, name, from, due, payer }) => ({ id, name, from, due, payer })),
    loansUnknown: loanPaid.unknown,
    // Locked cash that comes free within the forecast, counted on its day.
    freed,
    accounts,
    apart,
    // Planned transfers from today on; `counted` when inside these weeks, valued, and able to leave their account.
    transfers,
    usable: partial ? null : usable,
  };
}

/**
 * Until the next income that can be relied on (steady, or confirmed by the person): what is held, what is already
 * spoken for, and what is left. Income that isn't steady may come, so it is named and never counted. Without a
 * reliable income in these weeks, it runs to their end.
 */
function usableUntilIncome({
  income,
  incomeBills,
  events,
  meta,
  today,
  start,
  reserve,
  everydayPerDay,
  end,
  value,
  limit,
  cents,
  scale,
}) {
  const sure = new Set(income.items.filter(i => i.active && (i.steady || i.confirmed)).map(i => i.id));
  const onDay = date => (date < today ? today : date);
  // A steady income already late may still come, but can't be counted on: it is named with the unsure, and the next
  // one on time sets the day.
  const paid = incomeBills.find(b => sure.has(b.recurringId) && !b.late);
  const until = paid ? onDay(paid.date) : end;
  const before = events.map(e => ({ ...e, date: onDay(e.date) })).filter(e => e.date <= until);
  const total = parts =>
    cents(before.filter(e => parts.includes(e.part)).reduce((sum, e) => sum + e.amount, 0)) / scale;
  const span = daysBetween(today, until);
  // Everyday spending runs to the day before the income: on its day the income is there to pay for it, as the
  // forecast's lowest point counts it too.
  const spending = paid ? Math.max(0, span - 1) : span;
  const committed = -total(['bills', 'cards', 'loans']);
  const moves = total(['moves']);
  const freed = total(['freed']);
  const everyday = cents(everydayPerDay * spending) / scale;
  const setAside = cents(reserve) / scale;
  const free = cents(start + moves + freed - committed - everyday - setAside) / scale;
  // Timing matters: a bill can fall due before money frees or arrives. The lowest point on the way, unsure income
  // left out, is said when it is tighter than what is left at the end.
  const line = projectCash({
    start,
    today,
    days: spending,
    events: before.filter(e => e.part !== 'income'),
    dailySpending: everydayPerDay,
  });
  const low = cents(line.lowest.balance - setAside) / scale;
  // Cash that is still locked on that day: named, never counted. A lock known only by its year keeps its year.
  const away = meta.accounts
    .filter(a => a.kind === 'Cash' && counts(a, today) && locked(a, until))
    .map(a => {
      let amount = null;
      try {
        amount = value(a);
      } catch {
        // no balance or no exchange rate: the amount stays unknown
      }
      return {
        name: a.name,
        amount,
        ...(typeof a.availableOn === 'string' ? { date: a.availableOn } : { year: a.lockedUntil }),
      };
    });
  // Credit left on cards with a limit: could be used, but borrowed, so never part of what is free.
  const cards = meta.accounts
    .filter(a => a.kind === 'Debt' && !a.loan && counts(a, today) && typeof a.creditLimit === 'string')
    .map(a => {
      try {
        // A card in credit still has only its limit to lend.
        return { name: a.name, available: cents(Math.max(0, limit(a) - Math.max(0, value(a)))) / scale };
      } catch {
        return { name: a.name, available: null };
      }
    });
  return {
    until,
    days: span,
    income: paid ? { date: until, name: paid.name, amount: paid.value } : null,
    held: start,
    setAside,
    committed,
    moves,
    freed,
    everyday,
    free,
    ...(low < free ? { tight: { date: line.lowest.date, left: low } } : {}),
    unsure: incomeBills
      .filter(b => (b.late || !sure.has(b.recurringId)) && onDay(b.date) <= until)
      .map(b => ({ date: onDay(b.date), name: b.name, amount: b.value })),
    locked: away,
    ...(cards.length ? { credit: cards } : {}),
  };
}
