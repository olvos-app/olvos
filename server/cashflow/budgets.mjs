// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly budgets per category, limits kept as decimal strings in their own currency. Only Expense transactions
// count: transfers, card repayments and money moved to investments never do.
import { budgetCarry, rolloverSpending } from '../../shared/cashflow/budgets.mjs';
import { SPENDING_CATEGORIES } from '../../shared/cashflow/categories.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import {
  currencies,
  minor,
  ownedTransactions,
  pendingTransactions,
  reportParts,
  spendingParts,
} from '../../shared/core/domain.mjs';
import { daysInMonth, localDate, shiftMonth } from '../../shared/core/period.mjs';
import { limitAmount } from '../../shared/investments/limits.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept, orNone } from '../lib/kept.mjs';
import { hash } from '../storage/history.mjs';
import { withoutOneOffs } from './oneoffs.mjs';

const KEY = kept('budgets', 'budgets', v => isObject(v) && orNone(v.limits, isObject));
const FLEXIBLE = 'Flexible spending';
const HISTORY = 6;
const NEAR = 0.85; // a category at 85% of its limit is worth a look
const monthOf = date => date.slice(0, 7);

/** Spending per category and month in the reporting currency. */
function spendingByMonth(transactions, accounts, { currency, rates }, only = SPENDING_CATEGORIES) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const result = new Map();
  for (const t of transactions) {
    const account = byId.get(t.accountId);
    if ((t.kind !== 'Expense' && !t.refundOf) || !account) continue;
    const month = monthOf(t.date);
    if (!result.has(month)) result.set(month, new Map());
    const row = result.get(month);
    let parts;
    try {
      parts = reportParts(t, account, { currency, rates });
    } catch {
      continue; // no exchange rate for this account
    }
    for (const part of parts) {
      if (only && !only.includes(part.category)) continue;
      const value = Number(part.value) / scale;
      row.set(part.category, (row.get(part.category) || 0) + (t.refundOf ? -value : value)); // a refund is less spending
    }
  }
  return result;
}

/**
 * How many of a month's purchases and refunds that `spent` would count (`only` its categories, when given) have no
 * exchange rate to the reporting currency, so were left out of it.
 */
function unconvertedIn(transactions, accounts, { currency, rates, month }, only = SPENDING_CATEGORIES) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  let count = 0;
  for (const t of transactions) {
    const account = byId.get(t.accountId);
    if ((t.kind !== 'Expense' && !t.refundOf) || !account || monthOf(t.date) !== month) continue;
    if (only && !spendingParts(t).some(part => only.includes(part.category))) continue;
    try {
      reportParts(t, account, { currency, rates });
    } catch {
      count++;
    }
  }
  return count;
}

/**
 * Pending spending in a month per category, in the reporting currency: shown beside what's spent, never in it. A
 * category with a row that has no exchange rate is null, unknown.
 */
function pendingByCategory(rows, accounts, { currency, rates, month }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const scale = 10 ** currencies[currency];
  const result = new Map();
  for (const t of rows) {
    const account = byId.get(t.accountId);
    if ((t.kind !== 'Expense' && !t.refundOf) || !account || monthOf(t.date) !== month) continue;
    let parts;
    try {
      parts = reportParts(t, account, { currency, rates }).map(part => ({
        ...part,
        value: Number(part.value) / scale,
      }));
    } catch {
      parts = spendingParts(t).map(part => ({ category: part.category, value: null }));
    }
    for (const { category, value } of parts) {
      const before = result.has(category) ? result.get(category) : 0;
      result.set(category, before === null || value === null ? null : before + (t.refundOf ? -value : value));
    }
  }
  return result;
}
/**
 * One month's spending per category in the budget's own currency, in minor units, with whether a row couldn't be
 * converted: `more` for a purchase, `less` for a refund.
 */
function ownSpending(transactions, accounts, { currency, rates, month }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const result = new Map();
  const of = category => {
    if (!result.has(category)) result.set(category, { known: 0n, more: false, less: false });
    return result.get(category);
  };
  for (const t of transactions) {
    const account = byId.get(t.accountId);
    if ((t.kind !== 'Expense' && !t.refundOf) || monthOf(t.date) !== month) continue;
    try {
      // A row whose account is gone has no currency to convert from: unknown, like one without a rate.
      if (!account) throw Error('No account');
      for (const part of reportParts(t, account, { currency, rates })) {
        of(part.category).known += t.refundOf ? -part.value : part.value;
      }
    } catch {
      for (const part of spendingParts(t)) of(part.category)[t.refundOf ? 'less' : 'more'] = true;
    }
  }
  return result;
}

/**
 * Over, near or within a limit (minor units), from what is known: a purchase without a rate can only add, so known
 * spending already over the limit is over; unknown only when what is missing could change the answer.
 */
function decide(entries, limit) {
  let known = 0n;
  let more = false;
  let less = false;
  for (const entry of entries) {
    known += entry.known;
    more ||= entry.more;
    less ||= entry.less;
  }
  const over = known > limit;
  const near = known * 100n >= limit * BigInt(NEAR * 100);
  if (!more && !less) return over ? 'over' : near ? 'near' : 'ok';
  if (!less && over) return 'over';
  if (!more && !near) return 'ok';
  return 'unknown';
}

/** Pending in a list of categories (all, when null): unknown if any of them is. */
const pendingIn = (byCategory, only = null) =>
  [...byCategory]
    .filter(([category]) => !only || only.includes(category))
    .reduce((sum, [, value]) => (sum === null || value === null ? null : sum + value), 0);

/** Limits to start from: average monthly spending over the last three full months with data, rounded up to 10. */
function suggestLimits(byMonth, month) {
  const earlier = [1, 2, 3].map(n => byMonth.get(shiftMonth(month, -n))).filter(Boolean);
  const totals = new Map();
  for (const row of earlier) {
    for (const [category, value] of row) totals.set(category, (totals.get(category) || 0) + value);
  }
  return Object.fromEntries(
    [...totals]
      .map(([category, value]) => [category, Math.ceil(value / earlier.length / 10) * 10])
      .sort((a, b) => b[1] - a[1]),
  );
}

/** One month against its limits: what's spent and left per category, biggest share of the limit first. */
export function budgetStatus(
  all,
  accounts,
  saved,
  { month, currency, rates = null, today = localDate(), bills = { ids: new Set(), monthly: 0 }, coverage = new Map() },
) {
  const transactions = ownedTransactions(all, accounts); // none from hidden accounts, or closed ones after closing
  const waiting = pendingTransactions(all, accounts);
  const byMonth = spendingByMonth(transactions, accounts, { currency, rates });
  // Suggestions come from ordinary months; one-offs still count against their own month's budget.
  const ordinary = spendingByMonth(withoutOneOffs(transactions), accounts, { currency, rates });
  const spent = byMonth.get(month) ?? new Map();
  // Over, near or within is decided in the budget's own currency, in minor units, so a card in another currency says
  // what its alert says, whatever the rounding of the conversion or a rate missing for one of them.
  const own = { currency: saved.currency, rates, month };
  const spentOwn = ownSpending(transactions, accounts, own);
  const scale = 10 ** currencies[currency];
  const inCurrency = limit => {
    try {
      return Number(convertMinor(limit, saved.currency, currency, rates)) / scale;
    } catch {
      return null; // no exchange rate between the budget's currency and this one
    }
  };
  const item = (category, base, used, setting, when = month, pending = 0, usedOwn = null) => {
    let carryMinor = 0n;
    if (setting?.rollover) {
      // Pending rows go in only to keep their month's carry unknown until they settle.
      const spending = rolloverSpending([...transactions, ...waiting], accounts, {
        currency: saved.currency,
        rates,
        category: category === FLEXIBLE ? null : category,
        billIds: category === FLEXIBLE ? bills.ids : new Set(),
        coverage,
        from: setting.rolloverFrom,
        month: when,
        today,
      });
      carryMinor = budgetCarry(minor(base, currencies[saved.currency]), spending, when, setting.rolloverFrom);
    }
    const baseLimit = inCurrency(base);
    const carry = carryMinor === null ? null : inCurrency(limitAmount(carryMinor, saved.currency));
    const value =
      carryMinor === null
        ? null
        : inCurrency(limitAmount(minor(base, currencies[saved.currency]) + carryMinor, saved.currency));
    // A payment or refund here has no exchange rate: what is spent is only what is known, so what is left isn't.
    const lacking = Boolean(usedOwn?.some(entry => entry.more || entry.less));
    const state =
      value === null || carryMinor === null
        ? 'unknown'
        : usedOwn === null
          ? used > value
            ? 'over'
            : used >= value * NEAR
              ? 'near'
              : 'ok'
          : decide(usedOwn, minor(base, currencies[saved.currency]) + carryMinor);
    return {
      category,
      baseLimit,
      rollover: setting?.rollover ?? false,
      carry,
      limit: value,
      spent: used,
      left: value === null || lacking ? null : value - used,
      ...(lacking ? { lacking } : {}),
      share: value && value > 0 ? used / value : state === 'over' ? 1 : 0,
      state,
      pending,
    };
  };
  // Flexible: bills are set aside, and one number covers everything else.
  const notBills = list => list.filter(t => !bills.ids.has(t.id));
  const flexibleSpent = spendingByMonth(notBills(transactions), accounts, { currency, rates }, null);
  const pending = pendingByCategory(waiting, accounts, { currency, rates, month });
  const total = row => [...(row ?? new Map()).values()].reduce((s, v) => s + v, 0);
  const flexible = saved.model === 'flexible';
  const flexibleLimit = flexible && saved.flexible ? inCurrency(saved.flexible) : null;
  const items = [];
  if (flexibleLimit !== null) {
    items.push(
      item(
        FLEXIBLE,
        saved.flexible,
        total(flexibleSpent.get(month)),
        saved.flexibleRollover,
        month,
        pendingIn(pendingByCategory(notBills(waiting), accounts, { currency, rates, month })),
        [...ownSpending(notBills(transactions), accounts, own).values()],
      ),
    );
  } else if (!flexible) {
    for (const [category, limit] of Object.entries(saved.limits ?? {})) {
      const value = inCurrency(limit);
      if (value === null) continue;
      items.push(
        item(
          category,
          limit,
          spent.get(category) ?? 0,
          saved.rollovers?.[category],
          month,
          pendingIn(pending, [category]),
          spentOwn.has(category) ? [spentOwn.get(category)] : [],
        ),
      );
    }
  }
  items.sort((a, b) => b.share - a.share);
  const budgeted = new Set(items.map(i => i.category));
  const unbudgeted = [...spent].filter(([category]) => !budgeted.has(category)).reduce((s, [, v]) => s + v, 0);
  const thisMonth = monthOf(today);
  return {
    month,
    currency,
    // How far through the month it is: 1 for past months, 0 for future ones.
    elapsed: month < thisMonth ? 1 : month > thisMonth ? 0 : Number(today.slice(8, 10)) / daysInMonth(month),
    items,
    limit: items.some(i => i.limit === null) ? null : items.reduce((s, i) => s + i.limit, 0),
    spent: items.reduce((s, i) => s + i.spent, 0),
    // Flexible spending is everything that isn't a bill, so nothing is left without a budget.
    unbudgeted: flexible ? 0 : unbudgeted,
    // Purchases this month left out of `spent` for want of an exchange rate, so the page can say so.
    unconverted: flexible
      ? unconvertedIn(notBills(transactions), accounts, { currency, rates, month }, null)
      : unconvertedIn(transactions, accounts, { currency, rates, month }),
    suggested: suggestLimits(ordinary, month),
    model: flexible ? 'flexible' : 'categories',
    // The currency of budgets that are set but that no rate brings into this one: they exist, unlike none at all.
    unrated: (
      flexible
        ? saved.flexible && flexibleLimit === null
        : Object.values(saved.limits ?? {}).some(v => inCurrency(v) === null)
    )
      ? saved.currency
      : null,
    // Both budgets, in this currency: the one not in use is kept for switching back.
    saved: {
      limits: Object.fromEntries(
        Object.entries(saved.limits ?? {})
          .map(([c, v]) => [c, inCurrency(v)])
          .filter(([, v]) => v !== null),
      ),
      flexible: saved.flexible ? inCurrency(saved.flexible) : null,
      rollovers: saved.rollovers ?? {},
      flexibleRollover: saved.flexibleRollover ?? { rollover: false },
    },
    flexibleSuggested: Object.values(
      suggestLimits(
        spendingByMonth(notBills(withoutOneOffs(transactions)), accounts, { currency, rates }, null),
        month,
      ),
    ).reduce((s, v) => s + v, 0),
    billsMonthly: bills.monthly,
    // Earlier months against today's limits: complete months that have spending.
    history: Array.from({ length: HISTORY }, (_, i) => shiftMonth(thisMonth, i - HISTORY))
      .map(m => {
        const previous = items.map(i =>
          item(
            i.category,
            i.category === FLEXIBLE ? saved.flexible : saved.limits[i.category],
            0,
            i.category === FLEXIBLE ? saved.flexibleRollover : saved.rollovers?.[i.category],
            m,
          ),
        );
        const limit = previous.some(i => i.limit === null) ? null : previous.reduce((s, i) => s + i.limit, 0);
        const used = flexible
          ? total(flexibleSpent.get(m))
          : items.reduce((s, i) => s + (byMonth.get(m)?.get(i.category) ?? 0), 0);
        return { month: m, limit, spent: used, any: byMonth.has(m) };
      })
      .filter(m => m.any && m.limit !== null)
      .map(({ any: _any, ...m }) => m),
  };
}

export function createBudgets(
  store,
  billsFor = () => undefined,
  { history = () => null, today = () => localDate() } = {},
) {
  const saved = () => store.cache.get(KEY) ?? { currency: 'EUR', limits: {} };
  return {
    status({ month, currency, rates, transactions = store.transactions.all() }) {
      const when = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') ? month : today().slice(0, 7);
      const workspace = store.accounts();
      const coverage = new Map(
        workspace.accounts.map(account => {
          if (workspace.demo) return [account.id, [{ from: `${shiftMonth(today().slice(0, 7), -5)}-01`, to: today() }]];
          const archiveId = account.source ? hash([account.source.providerId, account.source.externalAccountId]) : null;
          const details =
            archiveId && store.history.get(archiveId) ? store.history.compose(archiveId) : history(account);
          const periods = (details?.transactionCoverage ?? []).filter(
            period => period.status === 'complete' && !period.pendingCount,
          );
          return [
            account.id,
            [
              ...periods,
              ...(details?.imports ?? []).flatMap(receipt =>
                receipt.period && !receipt.partial ? [receipt.period] : [],
              ),
            ],
          ];
        }),
      );
      return {
        ...budgetStatus(transactions, workspace.accounts, saved(), {
          month: when,
          currency,
          rates,
          bills: billsFor({ currency, rates }),
          coverage,
          today: today(),
        }),
        categories: SPENDING_CATEGORIES,
      };
    },
    /** Replace all limits. An empty or zero limit removes that budget. */
    save({
      limits,
      currency,
      model = 'categories',
      flexible = '',
      rollovers = {},
      flexibleRollover = { rollover: false },
      month = today().slice(0, 7),
    }) {
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
      const clean = {};
      for (const [category, value] of Object.entries(limits ?? {})) {
        if (!SPENDING_CATEGORIES.includes(category)) throw fail('Choose one of the listed categories.');
        const text = String(value ?? '').trim();
        if (!text) continue;
        let amount;
        try {
          amount = minor(text, currencies[currency]);
        } catch {
          throw fail(`Enter an amount for ${category}, e.g. 250.`);
        }
        if (amount < 0n) throw fail(`Enter an amount for ${category}, e.g. 250.`);
        if (amount > 0n) clean[category] = text;
      }
      if (model !== 'categories' && model !== 'flexible') throw fail('Choose a budget type.');
      const number = String(flexible ?? '').trim();
      if (number) {
        let amount = -1n;
        try {
          amount = minor(number, currencies[currency]);
        } catch {
          // reported below
        }
        if (amount <= 0n) throw fail('Enter an amount for your monthly spending, e.g. 1200.');
      } else if (model === 'flexible') {
        throw fail('Enter an amount for your monthly spending, e.g. 1200.');
      }
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > today().slice(0, 7)) {
        throw fail('Choose a current or earlier budget month.');
      }
      if (!rollovers || typeof rollovers !== 'object' || Array.isArray(rollovers)) {
        throw fail('Choose which budgets roll over.');
      }
      const previous = saved();
      const setting = (value, old) => {
        if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.rollover !== 'boolean') {
          throw fail('Choose whether the budget rolls over.');
        }
        const from = old?.rollover ? old.rolloverFrom : month;
        if (value.rolloverFrom !== undefined && value.rolloverFrom !== from) {
          throw fail('The rollover start month cannot be changed.');
        }
        return value.rollover ? { rollover: true, rolloverFrom: from } : { rollover: false };
      };
      const settings = {};
      for (const [category, value] of Object.entries(rollovers)) {
        if (!SPENDING_CATEGORIES.includes(category)) throw fail('Choose one of the listed categories.');
        const entry = setting(value, previous.rollovers?.[category]);
        if (clean[category]) settings[category] = entry;
      }
      store.cache.put(KEY, {
        currency,
        limits: clean,
        model,
        ...(number ? { flexible: number } : {}),
        rollovers: settings,
        flexibleRollover: setting(flexibleRollover, previous.flexibleRollover),
      });
      return { saved: Object.keys(clean).length };
    },
  };
}
