// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Inputs shared by the Planning calculators and the FIRE widget: they start from the workspace; anything typed takes over
// and is saved with the planning profile.

import { locked as isLocked } from '../../shared/accounts/accountstatus.mjs';
import { usualMonth } from '../../shared/cashflow/savings.mjs';
import { localDate } from '../../shared/core/period.mjs';
import {
  type CashflowMonth,
  getCashflowMonths,
  getMonthlyPlan,
  type Goal,
  type MonthlyPlanStatus,
  peek,
} from '../lib/api';
import { accountValue } from '../lib/model';
import type { Account } from '../types';
import { useData } from './data';
import { usePreferences } from './preferences';
import { useModel } from './useModel';
import { useRead } from './useRead';

/**
 * Planning assumptions by storage key, with what each field accepts. `min` defaults to 0 (below for a possible loss);
 * `unit` sets the cap unless `max` does: a rate to 999%, a span to 100 years or 600 months; an amount to a trillion.
 */
export type PlanUnit = 'percent' | 'years' | 'months';
type PlanFieldMeta = { min?: number; max?: number; unit?: PlanUnit };
const UNIT_MAX: Record<PlanUnit, number> = { percent: 999, years: 100, months: 600 };
/** The largest amount taken: far past any plan. Fields together can still compound past it; results check their own. */
const AMOUNT_MAX = 1e12;
export const PLAN_FIELDS = {
  start: {},
  monthly: {},
  rate: { min: -99, unit: 'percent' },
  rateLow: { min: -99, unit: 'percent' },
  rateHigh: { min: -99, unit: 'percent' },
  raise: { min: -99, unit: 'percent' },
  years: { unit: 'years' },
  inflation: { min: -99, unit: 'percent' },
  age: { max: 120, unit: 'years' },
  retireAge: { max: 120, unit: 'years' },
  endAge: { max: 120, unit: 'years' },
  spend: {},
  other: {},
  partTime: {},
  couple: {},
  partnerAge: { max: 120, unit: 'years' },
  partnerRetireAge: { max: 120, unit: 'years' },
  partnerSaved: {},
  partnerOther: {},
  lean: { max: 100, unit: 'percent' },
  withdrawal: { max: 100, unit: 'percent' },
  volatility: { unit: 'percent' },
  target: {},
  goalSaved: {},
  goalRate: { unit: 'percent' },
  goalYears: { unit: 'years' },
  balance: {},
  loanRate: { unit: 'percent' },
  payment: {},
  extra: {},
  qFrom: {},
  qTo: {},
  qSpan: { unit: 'years' },
  qLump: {},
  qSpread: { unit: 'months' },
  qFundMonths: { unit: 'months' },
  qCost: {},
  qCostYears: { unit: 'years' },
  qTerm: { unit: 'years' },
  qPrice: {},
  qDeposit: { max: 100, unit: 'percent' },
  qMortgage: { unit: 'percent' },
  qMortgageYears: { unit: 'years' },
  qRent: {},
  qStay: { unit: 'years' },
  qHomeGrowth: { unit: 'percent' },
  qOwnCost: { max: 100, unit: 'percent' },
  qBuyCost: { max: 100, unit: 'percent' },
  qFee: { max: 100, unit: 'percent' },
  qHabit: {},
  qYield: { unit: 'percent' },
  qFeesA: {},
  qRateB: { unit: 'percent' },
  qTermB: { unit: 'years' },
  qFeesB: {},
  qCar: {},
  qCarDown: { max: 100, unit: 'percent' },
  qCarRate: { unit: 'percent' },
  qCarYears: { unit: 'years' },
  qCarRunning: {},
} as const satisfies Record<string, PlanFieldMeta>;
export type PlanKey = keyof typeof PLAN_FIELDS;
/** Assumptions kept per account, under the account's id: a debt's rate and payment, a locked account's return. */
export type AccountPlanKey = `debtRate:${string}` | `debtPay:${string}` | `lockedRate:${string}`;
/** Assumptions with no starting value of their own: the second plan in a comparison follows the first until typed. */
export type OptionalPlanKey = 'compare' | 'bRetireAge' | 'bMonthly' | 'bSpend' | 'bRate';
export type PlanFieldKey = PlanKey | AccountPlanKey | OptionalPlanKey;
export type PlanValues = Record<PlanKey, number> &
  Record<AccountPlanKey, number> &
  Partial<Record<OptionalPlanKey, number>>;
/** A per-account assumption is a rate, unless it is a debt's payment. */
const metaOf = (key: PlanFieldKey): PlanFieldMeta =>
  key in PLAN_FIELDS
    ? PLAN_FIELDS[key as PlanKey]
    : key.startsWith('debtRate:')
      ? { unit: 'percent' }
      : key.startsWith('lockedRate:')
        ? { min: -99, unit: 'percent' }
        : key === 'bRate'
          ? { min: -99, unit: 'percent' }
          : key === 'bRetireAge'
            ? { max: 120, unit: 'years' }
            : {};
/** What a field for this assumption takes: its lowest and highest value, and its unit when it isn't money. */
export const planField = (key: PlanFieldKey): { min: number; max?: number; unit?: PlanUnit } => {
  const meta = metaOf(key);
  return { min: meta.min ?? 0, max: meta.max ?? (meta.unit ? UNIT_MAX[meta.unit] : AMOUNT_MAX), unit: meta.unit };
};
const whole = (n: number) => Math.round(n / 10) * 10;

/** Why the numbers Planning starts from aren't known yet; null once they are. */
export type Waiting = 'reading' | 'averageFailed' | 'planFailed' | null;

export function usePlanning() {
  const model = useModel();
  const { revision } = useData();
  const { currency, planning: edits, setPlanning, editPlanning } = usePreferences();
  // A failed read leaves the average month unknown (and says so), not zero, so a plan never quietly starts from
  // nothing saved and nothing spent.
  const averageOf = (rows: CashflowMonth[]) => usualMonth(rows, localDate().slice(0, 7));
  const months = useRead(
    () => getCashflowMonths({ currency, months: 6 }).then(averageOf),
    [currency],
    () => {
      const kept = peek<CashflowMonth[]>('cashflow/months', { currency, months: 6 });
      return kept ? averageOf(kept) : null;
    },
    [revision],
  );
  const average = months.data;

  // The investment plan says what's really saved each month; without one, use the average kept.
  const plan = useRead(
    () => getMonthlyPlan(currency).then(p => ({ average: p.average })),
    [currency],
    () => {
      const kept = peek<MonthlyPlanStatus>('plan', { currency });
      return kept ? { average: kept.average } : null;
    },
    [revision],
  );
  const planned = plan.data?.average ?? 0;
  // Until both are read, nothing is known: an answer from 0 saved and 0 spent would pass for the person's own. A plan
  // that couldn't be read is not a plan that isn't there: the usual month never quietly stands in for it.
  const { ratesPending } = model;
  const waiting: Waiting =
    average && plan.data
      ? ratesPending
        ? 'reading'
        : null
      : months.failed && !average
        ? 'averageFailed'
        : plan.failed && !plan.data
          ? 'planFailed'
          : 'reading';
  const byKind = model.totals.byKind;
  // Locked money counts in retirement, but isn't part of what can be invested or spent today.
  // One without a known value stays out, and Planning names it with the accounts left out.
  const locked = lockedAccounts(model.workspace.accounts).flatMap(account => {
    const value = accountValue(account, model.value);
    return value === null ? [] : [{ account, value }];
  });
  const lockedInvested = locked
    .filter(l => l.account.kind === 'Investments' || l.account.kind === 'Crypto')
    .reduce((s, l) => s + l.value, 0);
  const defaults: Record<PlanKey, number> = {
    start: whole((byKind.Investments ?? 0) + (byKind.Crypto ?? 0) - lockedInvested),
    monthly: whole(planned || (average?.kept ?? 0)),
    rate: 7,
    rateLow: 4,
    rateHigh: 10,
    raise: 2,
    years: 20,
    inflation: 2,
    age: 35,
    retireAge: 65,
    endAge: 90,
    spend: whole(average?.spent ?? 0),
    other: 0,
    partTime: 0,
    // Planning as a couple (off: 0, on: 1) and the partner's own years, saving and pension.
    couple: 0,
    partnerAge: 35,
    partnerRetireAge: 65,
    partnerSaved: 0,
    partnerOther: 0,
    lean: 70,
    withdrawal: 4,
    volatility: 15,
    target: Math.max(10000, Math.ceil(((byKind.Cash ?? 0) * 2) / 1000) * 1000),
    goalSaved: whole(byKind.Cash ?? 0),
    goalRate: 2,
    goalYears: 3,
    balance: whole(model.totals.debts),
    // A debt's rate and payment are never assumed: Planning fills them from saved terms, or leaves them unknown.
    loanRate: 0,
    payment: 0,
    extra: 100,
    // Quick calculators
    qFrom: 10000,
    qTo: 15000,
    qSpan: 5,
    qLump: 10000,
    qSpread: 12,
    qFundMonths: 6,
    qCost: 20000,
    qCostYears: 10,
    qTerm: 25,
    qPrice: 300000,
    qDeposit: 20,
    qMortgage: 4,
    qMortgageYears: 25,
    qRent: 1000,
    qStay: 10,
    qHomeGrowth: 3,
    qOwnCost: 1,
    qBuyCost: 5,
    qFee: 1,
    qHabit: 100,
    qYield: 3,
    qFeesA: 0,
    qRateB: 4.5,
    qTermB: 25,
    qFeesB: 2000,
    qCar: 25000,
    qCarDown: 20,
    qCarRate: 6,
    qCarYears: 4,
    qCarRunning: 250,
  };
  /** Inputs filled from booked history and account totals: while those are missing, unless typed in `numbers`. */
  const unsetIn = (numbers: Record<string, number>) =>
    [
      ...(average?.spent == null && !('spend' in numbers) ? ['spend'] : []),
      ...((average?.kept == null || !plan.data) && !planned && !('monthly' in numbers) ? ['monthly'] : []),
      ...(ratesPending ? ['start', 'goalSaved', 'balance'].filter(key => !(key in numbers)) : []),
    ] as PlanKey[];
  return {
    v: { ...defaults, ...edits } as PlanValues,
    /** Every number with `numbers` in place of the ones typed now: a saved scenario read without putting it in use. */
    valuesWith: (numbers: Record<string, number>) => ({ ...defaults, ...numbers }) as PlanValues,
    unsetIn,
    edits,
    setPlanning,
    editPlanning,
    /** What couldn't be read last (an earlier answer may still fill the fields), with Try again; null when all was. */
    failedRead:
      months.failed || plan.failed
        ? {
            what: months.failed ? ('averageMonth' as const) : ('savedPlan' as const),
            failed: months.failed || plan.failed,
            retry: () => {
              if (months.failed) months.retry();
              if (plan.failed) plan.retry();
            },
          }
        : null,
    /** Where the monthly saving comes from: typed in Planning, the monthly plan's average, or a usual month's kept. */
    monthlyFrom: (edits.monthly !== undefined ? 'typed' : planned ? 'plan' : 'kept') as 'typed' | 'plan' | 'kept',
    locked,
    kept: average?.kept ?? 0,
    /** Usual income a month as Cash flow reports it; unknown while loading, after a failed read or with no income. */
    income: months.failed ? null : (average?.income ?? null),
    /** Whether booked months give a usual month to fill from. */
    keptKnown: average?.kept != null,
    /** Inputs that come from booked history when there is some: without it, and unless typed, they stay empty. */
    unset: unsetIn(edits),
    ratesPending,
    /** The usual month, the plan or the rates are still being read, or couldn't be: what they fill isn't known yet. */
    waiting,
    planned,
  };
}

/** Accounts that can't be reached yet; from their year (or exact day, when given) they're ordinary accounts again. */
const lockedAccounts = (accounts: Account[]) => accounts.filter(a => a.kind !== 'Debt' && isLocked(a));

/** The retirement inputs of the shared values, for shared/planning/retirement.mjs. */
export function retirementInput(v: PlanValues, locked: { account: Account; value: number }[] = []) {
  const age = Math.round(v.age);
  const thisYear = new Date().getFullYear();
  return {
    age,
    retireAge: Math.round(v.retireAge),
    endAge: Math.min(120, Math.max(Math.round(v.endAge), age + 1)),
    savings: v.start,
    monthlySaving: v.monthly,
    monthlySpend: v.spend,
    otherIncome: v.other,
    returnPercent: v.rate,
    inflationPercent: v.inflation,
    raisePercent: v.raise,
    withdrawalPercent: v.withdrawal,
    leanPercent: v.lean,
    partTimeIncome: v.partTime,
    ...(v.couple === 1
      ? {
          partner: {
            age: Math.round(v.partnerAge),
            retireAge: Math.round(v.partnerRetireAge),
            monthlySaving: v.partnerSaved,
            otherIncome: v.partnerOther,
          },
        }
      : {}),
    locked: locked.map(l => ({
      age: age + (l.account.lockedUntil ?? thisYear) - thisYear,
      value: l.value,
      // Its own return once one is typed in; until then it follows the plan's, in every case.
      returnPercent: v[lockedRateKey(l.account.id)],
    })),
  };
}

export type PlanEvent = { name: string; age: number; cost: number };

/**
 * Goals paid from investments as dated costs in a plan, in today's money, at the age reached that year. One whose
 * currency has no rate can't be costed: it is named in `noRate`, never counted as free.
 */
export function goalEvents(goals: Goal[], age: number, value: (amount: string, currency: string) => number | null) {
  const thisYear = new Date().getFullYear();
  const events: PlanEvent[] = [];
  const noRate: string[] = [];
  for (const g of goals) {
    if (!g.planned || !g.date || g.status === 'reached') continue;
    const cost = value(g.target, g.currency);
    if (cost === null) {
      noRate.push(g.name);
    } else {
      events.push({ name: g.name, age: Math.round(age) + Math.max(0, Number(g.date.slice(0, 4)) - thisYear), cost });
    }
  }
  return { events, noRate };
}

/** The planning value holding a locked account's own yearly return. */
export const lockedRateKey = (id: string) => `lockedRate:${id}` as const;
