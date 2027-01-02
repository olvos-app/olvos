// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The saved monthly plan: lines, and any months that went differently. Calculations are in shared/planning/monthly.mjs.
import { randomUUID } from 'node:crypto';

import { same } from '../../shared/accounts/accountchanges.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import { currencies, dateValid, minor } from '../../shared/core/domain.mjs';
import { isIsin } from '../../shared/core/identifiers.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { ASSET_CLASSES } from '../../shared/investments/assets.mjs';
import {
  EVERY,
  firstWeekday,
  INTERVALS,
  LAST_DAY,
  normalise,
  NTH,
  perMonthOf,
  planMonth,
  rebase,
} from '../../shared/planning/monthly.mjs';
import { planActualOver } from '../../shared/planning/planactual.mjs';
import { monthsBack, planFollowed } from '../../shared/planning/planfollowed.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, isRecords, kept, orNone } from '../lib/kept.mjs';
import { SYMBOL } from '../markets/marketformats.mjs';
import { completeCashPeriod } from '../storage/coverage.mjs';

const KEY = kept(
  'monthlyPlan',
  'plan',
  v => isObject(v) && isRecords(v.lines) && orNone(v.log, isObject) && orNone(v.history, isRecords),
);
const MAX_LINES = 100;
const MAX_VERSIONS = 36; // earlier schedules kept for plan against actual: three years of monthly changes
const thisMonth = () => localDate().slice(0, 7);
const number = (value, message) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw fail(message);
  return n;
};

/** The sample workspace's plan: its index fund bought monthly at the broker, and a little bitcoin every week. */
function samplePlan(day) {
  // Started six months ago; the sample's buys follow it, and are already recorded as holdings.
  const [year, month] = day.split('-').map(Number);
  const startMonth = new Date(Date.UTC(year, month - 6, 1)).toISOString().slice(0, 7);
  const line = { group: '', startMonth, minTrade: 0, reserve: 0 };
  const upTo = [{ upTo: day, entryId: 'sample' }];
  return {
    currency: 'EUR',
    lines: [
      {
        ...line,
        id: 'sample-index-fund',
        name: 'S&P 500 index fund',
        assetClass: 'ETF',
        accountIds: ['ibkr'],
        symbol: 'VOO',
        symbolCurrency: 'USD',
        every: 'month',
        day: 1,
        currency: 'USD',
        perBuy: 400,
      },
      {
        ...line,
        id: 'sample-bitcoin',
        name: 'Bitcoin',
        assetClass: 'Crypto',
        accountIds: ['crypto'],
        symbol: 'BTC',
        every: 'week',
        day: 1,
        currency: 'USD',
        perBuy: 25,
      },
    ],
    log: {},
    recorded: { [day.slice(0, 7)]: { 'sample-index-fund': upTo, 'sample-bitcoin': upTo } },
  };
}

/** The plan without these accounts: a line kept only by them goes, what was noted on it stays in the plan's records. */
export function withoutAccounts(plan, ids) {
  if (!Array.isArray(plan?.lines)) return plan;
  const gone = new Set(ids);
  const lines = plan.lines.flatMap(line => {
    const accountIds = (line.accountIds ?? []).filter(id => !gone.has(id));
    if (!line.accountIds?.length || accountIds.length === line.accountIds.length) return [line];
    return accountIds.length ? [{ ...line, accountIds }] : [];
  });
  return { ...plan, lines };
}

/** A saved plan that is the sample's and nothing else: its lines as they are, whatever was noted on them. */
export function isSamplePlan(plan) {
  const lines = new Map(samplePlan(localDate()).lines.map(line => [line.id, line]));
  return Boolean(
    plan?.lines?.length &&
    !plan.history?.length &&
    !plan.split &&
    plan.lines.every(line => same({ ...line, startMonth: null }, { ...lines.get(line.id), startMonth: null })),
  );
}

/** How a source dates deposits, for a plan month its history doesn't cover: from imported statements only ('file'),
 * not by its connection but by a statement ('statement'), not at all ('none'), or by its connection (null: the plain
 * coverage reason applies). */
export function depositRoute(connector) {
  if (!connector) return null;
  const statement = connector.importers.some(importer => importer.deposits);
  if (connector.manifest.auth.type === 'none') return statement ? 'file' : null;
  if (!connector.manifest.datesDeposits) return statement ? 'statement' : 'none';
  return null;
}

export function createMonthlyPlan(
  store,
  { history = () => null, deposits = () => null, today = () => localDate() } = {},
) {
  // The sample workspace shows the admin a plan until one is saved (a member sees none of the sample's accounts).
  // Starting with your own data clears the sample's plans, so it never stays.
  const saved = () =>
    store.cache.get(KEY) ??
    (store.accounts().demo && currentViewer()?.role !== 'member'
      ? samplePlan(today())
      : { currency: 'EUR', lines: [], log: {} });
  const whole = (value, low, high, message) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < low || n > high) throw fail(message);
    return n;
  };
  // A date that every month has, or the month's last day.
  const lastOrDate = (value, message) => (Number(value) === LAST_DAY ? LAST_DAY : whole(value, 1, 28, message));
  return {
    actual({ month = today().slice(0, 7), tolerance = 5 } = {}) {
      if (!dateValid(`${month}-01`) || month > today().slice(0, 7) || month < '2000-01') {
        throw fail('Choose a past or current month.');
      }
      const percent = Number(tolerance);
      if (
        !Number.isFinite(percent) ||
        percent < 0 ||
        percent > 100 ||
        Math.abs(percent * 100 - Math.round(percent * 100)) > 1e-8
      ) {
        throw fail('Choose a tolerance from 0 to 100%, with at most two decimal places.');
      }
      const plan = saved();
      // Each earlier schedule applies from the month its lines started until the month the next one was saved.
      const startOf = lines => lines.map(line => line.startMonth).sort()[0] ?? today().slice(0, 7);
      const versions = [
        ...(plan.history ?? []).map(h => ({
          from: startOf(h.lines),
          until: h.until,
          plan: { currency: h.currency, lines: h.lines, log: plan.log },
        })),
        { from: startOf(plan.lines), until: null, plan },
      ];
      const ids = new Set(versions.flatMap(v => v.plan.lines.flatMap(line => line.accountIds ?? [])));
      const accounts = store
        .accounts()
        .accounts.filter(account => ids.has(account.id))
        .map(account => {
          const details = history(account);
          // `deposits`: how its source dates deposits, when that explains an uncovered month (none, statement, file).
          const coverage = details ? completeCashPeriod(details) : null;
          return { account, details, coverage, deposits: deposits(account) };
        });
      const codes = new Set([
        ...versions.flatMap(v => [v.plan.currency, ...v.plan.lines.map(line => line.currency ?? v.plan.currency)]),
        ...accounts.flatMap(item => item.details?.activities?.map(row => row.currency) ?? []),
      ]);
      const rates = new Map([...codes].filter(code => code !== 'EUR').map(code => [code, store.rates.of(code)]));
      const ratesAt = date =>
        Object.fromEntries([
          ['EUR', '1'],
          ...[...rates].flatMap(([code, rows]) => {
            const found = rows.filter(row => row.date <= date).at(-1);
            return found ? [[code, found.rate]] : [];
          }),
        ]);
      return planActualOver({ versions, accounts, month, today: today(), tolerance: percent, ratesAt });
    },
    /**
     * How far each of the last `months` went as the plan said (shared/planning/planfollowed.mjs), oldest first, from the month
     * the plan's first line started. The current month is judged by what was due so far.
     */
    followed({ months = 6, tolerance = 5 } = {}) {
      const count = Number(months);
      if (!Number.isInteger(count) || count < 1 || count > 24) throw fail('Choose from 1 to 24 months.');
      const plan = saved();
      const first = [...(plan.history ?? []).flatMap(version => version.lines), ...plan.lines]
        .map(line => line.startMonth)
        .sort()[0];
      // Checked even without a plan, so a wrong tolerance is refused the same way either time.
      const current = this.actual({ tolerance });
      if (!first) return { tolerance: current.tolerance, months: [] };
      return {
        tolerance: current.tolerance,
        months: monthsBack(today().slice(0, 7), count)
          .filter(month => month >= first)
          .map(month => ({ month, ...planFollowed(this.actual({ month, tolerance }).monthResult) })),
      };
    },
    /**
     * This month's plan in the reporting currency. Each line is worked out in its own currency, so its decisions are
     * exact, then converted; a line without a rate keeps its own figures, marked, and stays out of the totals.
     */
    status({ currency: wanted, rates, month = thisMonth() }) {
      const plan = saved();
      const lineCurrency = line => line.currency ?? plan.currency;
      const rate = (from, to) => {
        if (from === to) return 1;
        try {
          return Number(convertMinor('1000000', from, to, rates)) / 10 ** currencies[to] / 1000000;
        } catch {
          return null;
        }
      };
      // The reporting currency when every line reaches it, otherwise the plan's own.
      const currency = plan.lines.every(line => rate(lineCurrency(line), wanted) !== null) ? wanted : plan.currency;
      const factors = new Map(plan.lines.map(line => [line.id, rate(lineCurrency(line), currency)]));
      const native = planMonth(plan.lines, plan.log, month);
      const AMOUNTS = [
        'monthly',
        'perBuy',
        'minTrade',
        'reserve',
        'reserveIn',
        'available',
        'amount',
        'planned',
        'reserveOut',
      ];
      const rows = native.rows.map(r => {
        const factor = factors.get(r.id) ?? null;
        const scale = n => (factor === null ? n : n * factor);
        const { currency: _own, ...rest } = r;
        return {
          ...rest,
          ...Object.fromEntries(AMOUNTS.map(k => [k, scale(r[k] ?? 0)])),
          buys: r.buys.map(b => ({ ...b, amount: scale(b.amount) })),
          lineCurrency: lineCurrency(r),
          // From the shown currency back to the line's, e.g. to record a buy in what it was bought in.
          ...(factor === null ? { unconverted: true } : { toLine: 1 / factor }),
          // Buys already recorded as holdings this month: each record covers the buys up to its date.
          recorded: plan.recorded?.[month]?.[r.id] ?? [],
        };
      });
      const counted = rows.filter(r => !r.unconverted);
      const groups = new Map();
      for (const row of counted) groups.set(row.group || '', (groups.get(row.group || '') ?? 0) + row.amount);
      // Days only follow the plan: a logged month has no dates to put its amount on.
      const days = new Map();
      for (const row of counted.filter(r => !r.logged)) {
        for (const buy of row.buys.filter(b => b.amount > 0)) {
          days.set(buy.date, (days.get(buy.date) ?? 0) + buy.amount);
        }
      }
      const sum = key => counted.reduce((total, row) => total + row[key], 0);
      return {
        month,
        currency,
        rows,
        // For the editor, in each line's own currency.
        nativeLines: native.rows.map(line => ({
          ...line,
          currency: lineCurrency(line),
          reserve: Number(line.reserveIn.toFixed(currencies[lineCurrency(line)])),
        })),
        invest: sum('amount'),
        reserve: sum('reserveOut'),
        monthly: sum('monthly'),
        // A steady month: daily and weekly buys make some months longer than others.
        average: plan.lines.reduce((total, l) => {
          const factor = factors.get(l.id);
          return factor === null ? total : total + normalise(l).perBuy * perMonthOf(l) * factor;
        }, 0),
        groups: [...groups].map(([group, amount]) => ({ group, amount })),
        days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([when, amount]) => ({ date: when, amount })),
        // Lines that begin in a later month, in their own currency, with the factor to the shown one (null: no rate).
        later: plan.lines
          .filter(line => normalise(line).startMonth > month)
          .map(line => ({ ...normalise(line), currency: lineCurrency(line), factor: factors.get(line.id) ?? null })),
        // The budget the lines were split from, in the plan's own currency, so the editor can show it again.
        split: plan.split ?? null,
        planCurrency: plan.currency,
      };
    },
    /** Replace the lines. Existing lines keep their reserve; amounts are in `currency`. */
    save({ lines, currency, split = null }) {
      if (!Object.hasOwn(currencies, currency)) throw fail('Choose a currency.');
      if (!Array.isArray(lines) || lines.length > MAX_LINES) throw fail('Keep the plan under 100 lines.');
      const money = (value, message, code = currency) => {
        const amount = number(value, message);
        try {
          minor(String(amount), currencies[code]);
        } catch {
          throw fail(`${message} Use the precision for ${code}.`);
        }
        return amount;
      };
      // The sample plan is never kept as an earlier schedule: the first plan saved starts the history.
      const stored = store.cache.get(KEY);
      const plan = saved();
      const month = today().slice(0, 7);
      const current = new Map(rebase(plan.lines, plan.log, month).map(l => [l.id, l]));
      const known = new Set(store.accounts().accounts.map(account => account.id));
      const clean = lines.map(input => {
        const name = String(input.name ?? '').trim();
        if (!name || name.length > 80) throw fail('Give each line a name (up to 80 characters).');
        if (input.assetClass && !Object.hasOwn(ASSET_CLASSES, input.assetClass)) {
          throw fail('Choose one of the listed asset classes.');
        }
        const before = current.get(input.id);
        const accountIds = input.accountIds ?? before?.accountIds ?? [];
        if (!Array.isArray(accountIds) || accountIds.length > known.size || accountIds.some(id => !known.has(id))) {
          throw fail('Choose existing accounts for each plan line.');
        }
        const isin = input.isin ? String(input.isin).toUpperCase() : undefined;
        if (isin && !isIsin(isin)) throw fail('Choose a valid ISIN.');
        let every = input.every ?? 'month';
        if (!Object.hasOwn(EVERY, every)) throw fail(`Choose how often to buy ${name}.`);
        let interval =
          input.interval === undefined || input.interval === null || !INTERVALS[every]
            ? 1
            : whole(input.interval, 1, INTERVALS[every], `Choose how many ${every}s apart to buy ${name}.`);
        // Two weeks apart is kept as the older every-two-weeks, so lines saved before read the same.
        if (every === 'week' && interval === 2) [every, interval] = ['fortnight', 1];
        const nth = every === 'month' && input.nth !== undefined && input.nth !== null ? input.nth : null;
        if (nth !== null && !NTH.includes(nth)) throw fail(`Choose which week of the month ${name} buys in.`);
        const day =
          every === 'day'
            ? 1
            : every === 'month' && nth === null
              ? lastOrDate(input.day ?? 1, `Choose a day from 1 to 28, or the last day, for ${name}.`)
              : whole(input.day ?? 1, 0, 6, `Choose a weekday for ${name}.`);
        // Buys further apart count from where the schedule was chosen: the first chosen weekday of this month for
        // weeks, this month for months. An unchanged schedule keeps its count, so an edit never moves its buy days.
        const spaced = every === 'fortnight' || (every === 'week' && interval > 1);
        const unchanged =
          before?.every === every && (before.interval ?? 1) === interval && before.day === day && before.anchor;
        const anchor =
          spaced || (every === 'month' && interval > 1)
            ? unchanged
              ? before.anchor
              : every === 'month'
                ? month
                : firstWeekday(month, day)
            : undefined;
        // The currency the line is bought in: its own when given, otherwise the plan's.
        const lineCurrency = input.currency ?? currency;
        if (!Object.hasOwn(currencies, lineCurrency)) throw fail(`Choose a currency for ${name}.`);
        const weight =
          input.weight === undefined || input.weight === null
            ? undefined
            : number(input.weight, `Enter a weight for ${name}.`);
        if (weight > 100) throw fail(`Keep the weight for ${name} at 100% or less.`);
        return {
          id: before?.id ?? randomUUID(),
          startMonth: before?.startMonth ?? month,
          name,
          group: String(input.group ?? '')
            .trim()
            .slice(0, 80),
          assetClass: input.assetClass || null,
          accountIds: [...new Set(accountIds)],
          ...(isin && { isin }),
          // The asset the line buys, so its buys can be recorded as holdings.
          ...(input.symbol && SYMBOL.test(String(input.symbol).toUpperCase())
            ? {
                symbol: String(input.symbol).toUpperCase(),
                ...(Object.hasOwn(currencies, input.symbolCurrency) ? { symbolCurrency: input.symbolCurrency } : {}),
              }
            : {}),
          every,
          ...(interval > 1 && { interval }),
          ...(nth !== null && { nth }),
          day,
          ...(anchor && { anchor }),
          ...(weight !== undefined && { weight }),
          currency: lineCurrency,
          perBuy: money(input.perBuy ?? input.monthly, `Enter an amount for each buy of ${name}.`, lineCurrency),
          minTrade: money(input.minTrade, `Enter a minimum trade for ${name}.`, lineCurrency),
          // A reserve kept from before is in the line's old currency: changing the currency starts it again.
          reserve: money(
            input.reserve ?? (before && (before.currency ?? plan.currency) === lineCurrency ? before.reserve : 0),
            `Enter the reserve for ${name}.`,
            lineCurrency,
          ),
        };
      });
      const budget = split && {
        amount: number(split.amount, 'Enter the amount to split.'),
        every: Object.hasOwn(EVERY, split.every) ? split.every : 'month',
      };
      // The replaced schedule is kept for its months, so plan against actual uses each month's own schedule. Saving
      // again in the same month replaces only the newer one.
      const started = plan.lines.map(line => line.startMonth).sort()[0];
      const history = (
        stored
          ? [
              ...(plan.history ?? []),
              ...(plan.lines.length && started < month
                ? [{ until: month, currency: plan.currency, lines: plan.lines }]
                : []),
            ]
          : []
      ).slice(-MAX_VERSIONS);
      store.cache.put(KEY, {
        currency,
        lines: clean,
        log: plan.log,
        ...(history.length && { history }),
        ...(plan.recorded && { recorded: plan.recorded }),
        ...(budget && { split: budget }),
      });
      return { saved: clean.length };
    },
    /** Note that a line's buys up to `upTo` were recorded as a holding entry; `entryId: null` takes the last note back. */
    record({ lineId, upTo, entryId, month = thisMonth() }) {
      const plan = saved();
      if (!plan.lines.some(l => l.id === lineId)) throw fail('Line not found.');
      if (typeof upTo !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(upTo) || upTo.slice(0, 7) !== month) {
        throw fail('Choose a date in this month.');
      }
      const recorded = { ...plan.recorded, [month]: { ...plan.recorded?.[month] } };
      const notes = (recorded[month][lineId] ?? []).filter(n => n.entryId !== entryId);
      recorded[month][lineId] =
        entryId === null
          ? notes.slice(0, -1)
          : [...notes, { upTo, entryId: String(entryId).slice(0, 80) }].sort((a, b) => a.upTo.localeCompare(b.upTo));
      store.cache.put(KEY, { ...plan, recorded });
      return { recorded: recorded[month][lineId] };
    },
    /** Record what really happened for a line this month, or clear it (`amount: null`) to follow the plan. */
    log({ lineId, amount, month = thisMonth() }) {
      const plan = saved();
      if (!plan.lines.some(l => l.id === lineId)) throw fail('Line not found.');
      const log = { ...plan.log, [month]: { ...plan.log[month] } };
      if (amount === null || amount === undefined) delete log[month][lineId];
      else log[month][lineId] = number(amount, 'Enter the amount you invested.');
      store.cache.put(KEY, { ...plan, log });
      return { logged: true };
    },
  };
}
