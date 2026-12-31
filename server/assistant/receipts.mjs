// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What an answer read, kept beside it so a person can check a figure: for each read, its dates, currency, main figures
// and what was left out. Written from the tool's own result, never the rows behind it; only `search` is the model's own words.

const MAX_RECEIPTS = 12;
const MAX_ROWS = 6;
const MAX_LEFT_OUT = 6;

/**
 * Per read: `figures`, as [name, where in the result, unit (money when none is given)], and `rows`, its list in short
 * as [list, name field, amount field, unit], `rowsAre` what those amounts are when the names don't say, `own` when each row's amount is in its own currency. The app has words for each name (assistant.json, check.figures).
 */
const SHOWN = {
  net_worth: { figures: [['netWorth', 'amount']] },
  accounts: { rows: ['accounts', 'name', 'reportingValue'] },
  holdings: { figures: [['knownTotal', 'knownTotal']], rows: ['holdings', 'name', 'value'] },
  transactions: { figures: [['rows', 'total', 'count']] },
  spending: { rows: ['categories', 'category', 'amount'] },
  budgets: {
    figures: [
      ['limit', 'limit'],
      ['spent', 'spent'],
    ],
    rows: ['items', 'category', 'spent'],
  },
  upcoming_bills: { figures: [['total', 'total']], rows: ['items', 'name', 'reportingValue'], estimate: true },
  goals: { rows: ['goals', 'name', 'amount'], own: true },
  monthly_plan: {
    figures: [
      ['planned', 'thisMonth.planned'],
      ['bought', 'thisMonth.bought'],
    ],
  },
  contribution_limits: { rows: ['limits', 'name', 'remaining'], rowsAre: 'remaining', own: true },
  market_signals: { figures: [['followed', 'followed', 'count']] },
  spending_events: { figures: [['events', 'events.length', 'count']] },
  cash_flow: {
    figures: [
      ['usualIncome', 'averages.usualIncome'],
      ['usualSpending', 'averages.usualSpending'],
      ['savingsRate', 'averages.savingsRatePercent', 'share'],
    ],
  },
  spending_changes: {
    figures: [
      ['spent', 'total'],
      ['usual', 'usual'],
    ],
    rows: ['categories', 'category', 'amount'],
  },
  recurring_payments: { figures: [['monthly', 'monthly']], rows: ['items', 'name', 'monthly'] },
  cash_forecast: {
    figures: [
      ['cashToday', 'cashToday'],
      ['lowest', 'lowest.cash'],
      ['freeToSpend', 'freeToSpend.amount'],
      ['runway', 'runway.months', 'months'],
    ],
    estimate: true,
  },
  net_worth_changes: {
    figures: [
      ['start', 'netWorth.start'],
      ['end', 'netWorth.end'],
      ['change', 'netWorth.change'],
    ],
  },
  investment_performance: {
    figures: [
      ['timeWeighted', 'timeWeightedPercent', 'percent'],
      ['moneyWeighted', 'moneyWeightedPercent', 'percent'],
    ],
  },
  investment_income: {
    figures: [
      ['received', 'received'],
      ['taxWithheld', 'taxWithheld'],
    ],
  },
  investment_fees: { figures: [['costs', 'total']], rows: ['bySource', 'name', 'amount'] },
  portfolio_mix: { figures: [['invested', 'total']], rows: ['assetClasses', 'name', 'percent', 'share'] },
  fund_overlap: { figures: [['funds', 'fundsCompared.length', 'count']] },
};

const at = (result, path) => path.split('.').reduce((value, key) => value?.[key], result) ?? null;
const text = value => (value === null ? null : String(value));

/** An account named by its id, for the model, named as the person knows it. */
const named = (note, accounts) =>
  [...accounts]
    .sort((a, b) => b.id.length - a.id.length)
    .reduce((words, { id, name }) => words.replaceAll(`account ${id}`, () => name), note);

/** The receipt of one read: `input` as it was asked, `result` as the tool answered, `accounts` to name what is missing. */
export function receiptOf(name, input, result, { readAt, accounts = [] }) {
  const { figures = [], rows, rowsAre, own, estimate } = SHOWN[name] ?? {};
  const [, label, amount, unit = 'money'] = rows ?? [];
  // The largest first, so a list cut short keeps what matters most.
  const size = row => Math.abs(Number(row[amount] ?? 0));
  const list = rows ? (at(result, rows[0]) ?? []).toSorted((a, b) => size(b) - size(a)) : [];
  const leftOut = (result.unknown ?? []).map(note => named(note, accounts));
  const from = result.from ?? input.from ?? null;
  const to = result.to ?? input.to ?? null;
  const search = [input.text, input.category].filter(Boolean).join(', ');
  return {
    tool: name,
    readAt,
    currency: result.currency,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(result.month ? { month: result.month } : {}),
    ...(search ? { search } : {}),
    figures: figures.map(([key, path, kind = 'money']) => ({ key, value: text(at(result, path)), unit: kind })),
    rows: list.slice(0, MAX_ROWS).map(row => ({
      name: String(row[label] ?? ''),
      // What is owed is given as a positive amount; beside what is held it is below zero.
      value: row.kind === 'Debt' && Number(row[amount]) > 0 ? `-${row[amount]}` : text(row[amount] ?? null),
      unit,
      ...(own && row.currency ? { currency: row.currency } : {}),
    })),
    ...(rowsAre && list.length ? { rowsAre } : {}),
    ...(list.length > MAX_ROWS ? { more: list.length - MAX_ROWS } : {}),
    ...(estimate ? { estimate } : {}),
    ...(result.ratesAsOf ? { ratesAsOf: result.ratesAsOf } : {}),
    leftOut: leftOut.slice(0, MAX_LEFT_OUT),
    ...(leftOut.length > MAX_LEFT_OUT ? { moreLeftOut: leftOut.length - MAX_LEFT_OUT } : {}),
  };
}

/** The receipts to keep with an answer: the same read asked twice counts once, as it was last answered. */
export function receiptsKept(receipts) {
  const asked = ({ tool, currency, from, to, month, search }) =>
    JSON.stringify([tool, currency, from, to, month, search]);
  return [...new Map(receipts.map(receipt => [asked(receipt), receipt])).values()].slice(0, MAX_RECEIPTS);
}
