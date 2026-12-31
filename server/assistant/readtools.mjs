// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Safe projections of local analytics: explicit fields, decimal money, ownership shares and honest missing-rate notices.
import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { convertMinor, reportMinor } from '../../shared/core/currency.mjs';
import { currencies, dateValid, owned, UNRATED } from '../../shared/core/domain.mjs';
import { addDays, localDate, shiftMonth } from '../../shared/core/period.mjs';
import { limitAmount } from '../../shared/investments/limits.mjs';
import { createFigures } from '../figures.mjs';
import { PROVIDER_FACTS_KEY } from '../investments/providerfacts.mjs';
import { fail } from '../lib/errors.mjs';
import { keptAs } from '../lib/kept.mjs';
import { savedRatesOn } from '../markets/pastrates.mjs';
import { createInsightProjections } from './insightprojections.mjs';
import { createReadProjections } from './readprojections.mjs';

const DATE = { type: 'string', format: 'date', description: 'Inclusive calendar date, YYYY-MM-DD.' };
const CURRENCY = {
  type: 'string',
  enum: Object.keys(currencies),
  description: 'Reporting currency; defaults to EUR. Native amounts retain their own currency.',
};
const PERIOD = { from: DATE, to: DATE, currency: CURRENCY };
const TEXT = { type: 'string', maxLength: 200 };
const monthStart = date => `${date.slice(0, 7)}-01`;
/** The first day a tool answers for when none is asked for, from its last day; a tool not named here takes no period. */
const EVER = () => '0000-01-01';
const YEAR = to => addDays(to, -364);
const FIRST_DAY = {
  net_worth: EVER,
  transactions: EVER,
  spending: null, // this calendar month, whatever the last day is
  cash_flow: to => `${shiftMonth(to.slice(0, 7), -11)}-01`,
  spending_changes: monthStart,
  net_worth_changes: monthStart,
  investment_performance: YEAR,
  investment_income: YEAR,
  investment_fees: YEAR,
};
/** The saved values an answer rests on, by their key: one that can't be read is named, never passed over in silence. */
const BEHIND = {
  net_worth: ['snapshots'],
  holdings: ['instrument-facts-v1'],
  spending: ['categoryRules'],
  budgets: ['budgets'],
  upcoming_bills: ['recurringEdits'],
  goals: ['goals'],
  monthly_plan: ['monthlyPlan'],
  spending_events: ['events'],
  contribution_limits: ['contributionLimits'],
  cash_flow: ['categoryRules'],
  spending_changes: ['categoryRules'],
  recurring_payments: ['recurringEdits'],
  cash_forecast: ['recurringEdits', 'planned-transfers-v1'],
  portfolio_mix: ['instrument-facts-v1', 'allocation'],
  fund_overlap: ['instrument-facts-v1', PROVIDER_FACTS_KEY],
};
const DESCRIPTIONS = {
  net_worth:
    'Current net worth at ownership shares; month-end net worth within optional dates as the Overview reports it (rebuilt from account values and transactions where no snapshot was saved, flagged rebuilt; at that day’s exchange rates), with its change from the month before and saved (income less spending, which can differ from the change: never add the two); and saved daily snapshots. A month with no values is left out, never guessed. Components are not counted twice.',
  accounts:
    'Accounts and balances, both native whole balances and your share in the reporting currency. No credentials or connection settings.',
  holdings:
    'Locally saved holdings, ownership-adjusted values and allocation among known holdings, with quantity (units in the whole account), paid, and gain and gainPercent so far (open positions only: results already sold and dividends are in investment_performance); null when not known. Each holding has a `basis`: `price` (valued at a price), `cost` (no price since it was bought: the value is what was paid, from `costSince`) or `mixed` (some lots at what was paid). knownTotal and allocationPercent count cost-basis values at what was paid, and each is named in `unknown`. Missing market values and holdings coverage are unknown. No live prices or provider calls.',
  transactions:
    'Search local transactions by inclusive dates, text and exact category (including splits). At most 500 rows. Transfers are labelled, not treated as income or spending; transactions count in full. Pending (not yet booked) rows are marked pending.',
  spending:
    'Spending by category over inclusive dates (default current month). Settled transactions only; pending spending is listed apart per category in `pending`, unknown (null) without an exchange rate. Excludes transfers and subtracts confirmed refunds. On a part-owned account, at your ownership share. Uses cached exchange rates, not historical-rate retrieval.',
  budgets:
    'Saved monthly budget status in the reporting currency, including rollover unknowns. Spent counts settled transactions only; each item has its pending spending beside it. No budget changes.',
  upcoming_bills:
    'Upcoming locally detected and saved recurring bills for the next 30 days, at your ownership share on a part-owned account. These are estimates, not bank instructions.',
  goals:
    'Saved goals and progress: the day each is wanted by, what it needs a month to get there, and monthlyAvailable, what is usually kept a month after the goals before it. Incomplete coverage is unknown. Goal amounts retain their configured currencies.',
  monthly_plan:
    'Whether the monthly investing plan is being followed: each line’s amount planned and due by today against what was really bought, for this month and the year so far, and movedIn, the money really moved into the accounts for it. Status is on-plan, behind, ahead or unknown, with the reasons it can’t be checked.',
  contribution_limits:
    'Saved contribution allowances, usage and remaining room. Incomplete history means remaining room is unknown, not zero. Amounts retain each allowance currency.',
  market_signals:
    'Signals already worked out on this server for the listings held or watched: which side of its 200-day and 50-day averages each last close was on and since when, how far it is below its highest close of the last year, what changed in the last week, and the tone of the week’s scored headlines where there is one. No live prices or provider calls: a listing not worked out yet is counted, never guessed, and closes over a week old are marked stale. Observations from finished sessions, not forecasts and not advice.',
  spending_events:
    'Saved spending events (a trip, a move): each with its dates, what it cost in the reporting currency (your share on part-owned accounts), per day against the usual day before it, and its largest categories. Spending tagged with the event name counts too. An unknown usual day stays null.',
  cash_flow:
    'Money in, money out and what was kept, month by month (default the last 12 months, at most 36), with the savings rate and the averages over whole months. usualIncome and usualSpending leave out one-offs, so they say what a normal month looks like. Settled transactions at your ownership share; transfers are neither income nor spending. The running month, and one the records begin partway through, are flagged (whole false) and not averaged. investedFromCash is part of what was kept, not on top of it. `pending` is spending not booked yet, in no other figure. A month with a payment no exchange rate converts is null.',
  spending_changes:
    'Why spending is higher or lower than usual: each category over the period (default this calendar month) against its average over the three periods before, biggest differences first, without one-offs. A running period is compared over the same number of days (soFar true).',
  recurring_payments:
    'Subscriptions and regular bills found or added by hand: how often, the last amount, what each costs per month on average, when it is next due and whether its price changed, with monthly and yearly totals. For what is due in the next 30 days use upcoming_bills.',
  cash_forecast:
    'Where cash is heading over the next 90 days: today’s cash, the lowest point and what leads there, the end, the first day below zero if any, what is free to spend until the next reliable income, and the runway in months at usual spending (with and without investments). Estimates from recurring income, bills, card and loan repayments, planned transfers and usual everyday spending.',
  net_worth_changes:
    'Why net worth moved over a period (default this calendar month so far): what net worth and each part did (balancesChanged), and the causes known: money in and out of cash accounts, debts paid down or added, money put into investments and what the investments themselves made or lost. When cash balancesChanged differs from what its causes add up to, `unknown` says what may explain it (an exchange rate that moved, a balance not updated, a payment not recorded): repeat that as a possibility, and never count recorded payments the balances don’t show as gained. A part that is not fully known is null and named in incomplete, never guessed.',
  investment_performance:
    'How the investments did over a period (default the last 12 months): time-weighted return (the investments themselves), money-weighted return (counting when money went in), a yearly rate, each month’s return, and the holdings that made or lost the most (open gain, realised result and income). Accounts whose deposits or values are not known are in excluded with a reason.',
  investment_income:
    'Dividends and other investment income received over a period (default the last 12 months), tax withheld, the largest payers, the last 12 months one by one, and an estimate of the next 12 months where a full year of history allows one.',
  investment_fees:
    'Investment costs recorded over a period (default the last 12 months): commissions, spreads and other fees, by source and by holding, and byYear over everything recorded. Sources that report no fees are named, not counted as free. annualFundCost is the yearly charge inside the funds held today.',
  portfolio_mix:
    'What the investments are spread over today: asset classes, countries, sectors, account currencies, the largest holdings, targets with the drift from them, yearly volatility, the deepest fall of the last 12 months, and the app’s own checks (one large holding, idle cash, emergency fund, fund costs). Funds count by the countries and sectors saved for them; the part not known is given as unknownPercent.',
  fund_overlap:
    'How much the funds held overlap, and the companies held through more than one holding (directly, or inside a fund), from the fund contents saved here. For each two funds, percent is the share of their contents they have in common, not a share of the portfolio. heldMoreThanOnce gives each such company’s whole value, its share of the investments and what it is held through. A fund whose contents are not known is named in unknown: that is not the same as no overlap.',
};

/** What an argument may be, so whoever asked can put it right; the value sent is never repeated. */
function accepted({ properties }, key) {
  if (!Object.hasOwn(properties, key)) return `This tool takes only: ${Object.keys(properties).join(', ')}.`;
  const { type, format, pattern, minimum, maximum, enum: values } = properties[key];
  if (values) return `${key} is one of: ${values.join(', ')}.`;
  if (format === 'date') return `${key} is a real day written YYYY-MM-DD.`;
  if (pattern) return `${key} is a month written YYYY-MM.`;
  if (type === 'integer') return `${key} is a whole number from ${minimum} to ${maximum}.`;
  return `${key} is a short text.`;
}

/**
 * The read-only face of the figures, all that the transports, the assistant and the shared documents are given: the
 * tools listed above and a way to call one. The server passes the figures it already has (services.mjs), and `closeOn`,
 * the saved daily prices.
 */
export function createReadTools(store, figures = createFigures(store), { closeOn = undefined } = {}) {
  const projections = {
    ...createReadProjections(store, figures),
    ...createInsightProjections(store, figures, { closeOn }),
  };
  const list = Object.entries(DESCRIPTIONS).map(([name, description]) => ({
    name,
    description,
    inputSchema: {
      type: 'object',
      properties:
        name === 'transactions'
          ? {
              ...PERIOD,
              text: TEXT,
              category: TEXT,
              limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
              cursor: { type: 'string', maxLength: 200 },
            }
          : name === 'budgets'
            ? { currency: CURRENCY, month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } }
            : Object.hasOwn(FIRST_DAY, name)
              ? PERIOD
              : { currency: CURRENCY },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }));
  function call(name, input) {
    const schema = list.find(tool => tool.name === name)?.inputSchema;
    if (!schema || !input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid arguments.');
    for (const [key, value] of Object.entries(input)) {
      const field = schema.properties[key];
      if (
        !Object.hasOwn(schema.properties, key) ||
        (field.type === 'string' && (typeof value !== 'string' || value.length > (field.maxLength ?? 200))) ||
        (field.type === 'integer' && (!Number.isInteger(value) || value < field.minimum || value > field.maximum)) ||
        (field.enum && !field.enum.includes(value)) ||
        (field.pattern && !new RegExp(field.pattern).test(value)) ||
        (field.format === 'date' && !dateValid(value))
      ) {
        throw fail(`Invalid arguments. ${accepted(schema, key)}`);
      }
    }
    const today = localDate();
    const { to = today, currency = 'EUR' } = input;
    const from = input.from ?? (FIRST_DAY[name] === null ? monthStart(today) : (FIRST_DAY[name] ?? EVER)(to));
    if ((name !== 'transactions' || (input.from && input.to)) && from > to) {
      throw fail('Invalid period: from is after to.');
    }
    // The assistant sees what counts today: hidden accounts, and closed (archived) ones, are left out.
    const { accounts: all } = store.accounts();
    const accounts = countedOn(all, today);
    const cached = store.cache.get('fx-latest');
    const rates = cached?.rates ?? null;
    const unknown = [];
    const money = (amount, source = currency) => {
      if (amount === null || amount === undefined) return null;
      try {
        return limitAmount(convertMinor(String(amount), source, currency, rates), currency);
      } catch {
        unknown.push(`Exchange rate or value unavailable: ${source} to ${currency}.`);
        return null;
      }
    };
    const decimal = (amount, code = currency) =>
      amount === null || amount === undefined || !Number.isFinite(Number(amount))
        ? null
        : Number(amount).toFixed(currencies[code]);
    const total = rows =>
      rows.some(row => row === null)
        ? null
        : limitAmount(
            rows.reduce((sum, amount) => sum + convertMinor(amount, currency, currency), 0n),
            currency,
          );
    const balance = (account, at = rates) => {
      if (account.balanceUnknown) {
        unknown.push(`Balance unknown for account ${account.id}: its statements had no balance it can hold.`);
        return null;
      }
      try {
        return limitAmount(reportMinor(owned(account), account, { currency, rates: at }), currency);
      } catch {
        unknown.push(`Balance unavailable for account ${account.id}.`);
        return null;
      }
    };
    // Each past day's own rates, as the pages convert it, from the ones kept here. Days before the first one kept, or
    // currencies with none, take the nearest known rate, and the answer says so.
    const ratesOn = (since = from) => {
      const codes = [...new Set([...all.map(a => a.currency), ...figures.analytics.movementCurrencies(), currency])];
      if (codes.length < 2) return null;
      const dated = codes.filter(code => code !== 'EUR' && !UNRATED.has(code));
      const firsts = dated.map(code => store.rates.of(code)[0]?.date ?? null);
      if (firsts.some(date => date === null || date > addDays(since, 7))) {
        unknown.push('Some past amounts are converted at a later exchange rate: none is saved for their day.');
      }
      return savedRatesOn(store, dated);
    };
    for (const key of BEHIND[name] ?? []) {
      if (store.cache.unreadable(key)) {
        unknown.push(`Saved data (${keptAs(key).kind}) can’t be read, so it is left out.`);
      }
    }
    const data = projections[name]({
      input,
      from,
      to,
      currency,
      today,
      all,
      accounts,
      rates,
      unknown,
      money,
      decimal,
      total,
      balance,
      ratesOn,
    });
    return { currency, ...data, unknown: [...new Set(unknown)], ratesAsOf: cached?.date ?? null };
  }
  return Object.freeze({ list, call });
}
