// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Safe projections of local analytics: explicit fields, decimal money, ownership shares and honest missing-rate notices.
import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { convertMinor, reportMinor } from '../../shared/core/currency.mjs';
import { currencies, dateValid, owned } from '../../shared/core/domain.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { limitAmount } from '../../shared/investments/limits.mjs';
import { createFigures } from '../figures.mjs';
import { fail } from '../lib/errors.mjs';
import { keptAs } from '../lib/kept.mjs';
import { createReadProjections } from './readprojections.mjs';

const DATE = { type: 'string', format: 'date', description: 'Inclusive calendar date, YYYY-MM-DD.' };
const CURRENCY = {
  type: 'string',
  enum: Object.keys(currencies),
  description: 'Reporting currency; defaults to EUR. Native amounts retain their own currency.',
};
const PERIOD = { from: DATE, to: DATE, currency: CURRENCY };
const TEXT = { type: 'string', maxLength: 200 };
/** The saved values an answer rests on, by their key: one that can't be read is named, never passed over in silence. */
const BEHIND = {
  net_worth: ['snapshots'],
  holdings: ['instrument-facts-v1'],
  spending: ['categoryRules'],
  budgets: ['budgets'],
  upcoming_bills: ['recurringEdits'],
  goals: ['goals'],
  spending_events: ['events'],
  contribution_limits: ['contributionLimits'],
};
const DESCRIPTIONS = {
  net_worth:
    'Current net worth at ownership shares; month-end net worth within optional dates as the Overview reports it (rebuilt from account values and transactions where no snapshot was saved, flagged rebuilt; at today’s exchange rates); and saved daily snapshots. A month with no values is left out, never guessed. Components are not counted twice.',
  accounts:
    'Accounts and balances, both native whole balances and your share in the reporting currency. No credentials or connection settings.',
  holdings:
    'Locally saved holdings, ownership-adjusted values and allocation among known holdings. Each holding has a `basis`: `price` (valued at a price), `cost` (no price since it was bought: the value is what was paid, from `costSince`) or `mixed` (some lots at what was paid). knownTotal and allocationPercent count cost-basis values at what was paid, and each is named in `unknown`. Missing market values and holdings coverage are unknown. No live prices or provider calls.',
  transactions:
    'Search local transactions by inclusive dates, text and exact category (including splits). At most 500 rows. Transfers are labelled, not treated as income or spending; transactions count in full. Pending (not yet booked) rows are marked pending.',
  spending:
    'Spending by category over inclusive dates (default current month). Settled transactions only; pending spending is listed apart per category in `pending`, unknown (null) without an exchange rate. Excludes transfers and subtracts confirmed refunds. On a part-owned account, at your ownership share. Uses cached exchange rates, not historical-rate retrieval.',
  budgets:
    'Saved monthly budget status in the reporting currency, including rollover unknowns. Spent counts settled transactions only; each item has its pending spending beside it. No budget changes.',
  upcoming_bills:
    'Upcoming locally detected and saved recurring bills for the next 30 days, at your ownership share on a part-owned account. These are estimates, not bank instructions.',
  goals: 'Saved goals and progress. Incomplete coverage is unknown. Goal amounts retain their configured currencies.',
  contribution_limits:
    'Saved contribution allowances, usage and remaining room. Incomplete history means remaining room is unknown, not zero. Amounts retain each allowance currency.',
  market_signals:
    'Signals already worked out on this server for the listings held or watched: which side of its 200-day and 50-day averages each last close was on and since when, how far it is below its highest close of the last year, what changed in the last week, and the tone of the week’s scored headlines where there is one. No live prices or provider calls: a listing not worked out yet is counted, never guessed, and closes over a week old are marked stale. Observations from finished sessions, not forecasts and not advice.',
  spending_events:
    'Saved spending events (a trip, a move): each with its dates, what it cost in the reporting currency (your share on part-owned accounts), per day against the usual day before it, and its largest categories. Spending tagged with the event name counts too. An unknown usual day stays null.',
};

/**
 * The read-only face of the figures, all that the transports, the assistant and the shared documents are given: the
 * tools listed above and a way to call one. The server passes the figures it already has (services.mjs).
 */
export function createReadTools(store, figures = createFigures(store)) {
  const projections = createReadProjections(store, figures);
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
            : ['net_worth', 'spending'].includes(name)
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
        throw fail('Invalid arguments.');
      }
    }
    const today = localDate();
    const {
      from = name === 'spending' ? `${today.slice(0, 7)}-01` : '0000-01-01',
      to = today,
      currency = 'EUR',
    } = input;
    if ((name !== 'transactions' || (input.from && input.to)) && from > to) {
      throw fail('Invalid period.');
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
    const balance = account => {
      if (account.balanceUnknown) {
        unknown.push(`Balance unknown for account ${account.id}: its statements had no balance it can hold.`);
        return null;
      }
      try {
        return limitAmount(reportMinor(owned(account), account, { currency, rates }), currency);
      } catch {
        unknown.push(`Balance unavailable for account ${account.id}.`);
        return null;
      }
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
    });
    return { currency, ...data, unknown: [...new Set(unknown)], ratesAsOf: cached?.date ?? null };
  }
  return Object.freeze({ list, call });
}
