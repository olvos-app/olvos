// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning: projections, the monthly plan, goals, saved plans and the timeline.
import type { TimelineNote } from './cashflow';
import { api } from './client';

export type GoalInput = {
  id?: string;
  name: string;
  target: string;
  currency: string;
  date: string | null;
  accountIds: string[];
  saved: string;
  /** Paid from investments: it comes out of the retirement plan. */
  planned?: boolean;
};
export type Goal = GoalInput & {
  id: string;
  startedOn: string;
  amount: number;
  complete: boolean;
  /** Other goals linked to one of this goal's accounts: the account fills them in date order, never twice. */
  sharedWith?: string[];
  left: number;
  share: number;
  expectedShare: number | null;
  status: 'open' | 'on-track' | 'behind' | 'reached' | 'missed' | 'unknown';
  monthlyNeeded: number | null;
  /** Needs more per month than is left of what's kept, after the goals above it in the list. */
  stretch: boolean;
  /** What's kept per month on average, less what the goals above this one need; null when either isn't known. */
  monthlyKept: number | null;
  /** What the goals above this one need per month, in this goal's currency; null without an exchange rate for one. */
  neededAhead?: number | null;
  /** A goal above isn't fully known, and could need so much that this one no longer fits. */
  aheadUnknown?: boolean;
};
export const getGoals = () => api<{ goals: Goal[] }>('goals', {});
export const saveGoal = (goal: GoalInput) => api<Goal>('goals/save', goal);
export const removeGoal = (id: string) => api<{ removed: boolean }>('goals/remove', { id });
export const moveGoal = (id: string, direction: 'up' | 'down') =>
  api<{ moved: boolean }>('goals/move', { id, direction });
export const restoreGoal = (id: string) => api<{ restored: boolean }>('goals/restore', { id });
/** A growth plan saved in Planning, to compare with what happened since (server/planning/projection.mjs). */
export type SavedProjection = {
  savedOn: string;
  currency: string;
  start: number;
  monthly: number;
  rate: number;
  raise: number;
  years: number;
};
export const getProjection = () => api<{ projection: SavedProjection | null }>('planning/projection');
export const saveProjection = (plan: Omit<SavedProjection, 'savedOn'>) =>
  api<{ projection: SavedProjection }>('planning/projection/save', plan);
export const clearProjection = () => api<{ projection: null }>('planning/projection/clear', {});

/** A retirement-plan life event (server/planning/lifeevents.mjs): a one-off cost, monthly spending, or a pause in saving. */
export type LifeEvent = {
  id: string;
  name: string;
  kind: 'once' | 'monthly' | 'pause';
  year: number;
  years: number;
  amount: number;
  currency?: string;
};
export type LifeEventInput = Omit<LifeEvent, 'id'> & { id?: string };
export const getLifeEvents = () => api<{ events: LifeEvent[] }>('planning/events');
/** Past markets' yearly real returns (0.07 for 7%), read once by the server from a public data file and kept. */
export type PastMarkets =
  | {
      available: true;
      years: { year: number; stocks: number; bonds: number }[];
      from: number;
      to: number;
      fetchedAt: string;
    }
  | { available: false; reason: 'off' | 'unavailable' | null };
export const getPastMarkets = () => api<PastMarkets>('planning/past-markets');
export const getTimelineNotes = () => api<{ notes: TimelineNote[] }>('timeline/notes');
export const saveTimelineNote = (input: { id?: string; date: string; text: string }) =>
  api<{ notes: TimelineNote[]; saved: string }>('timeline/notes/save', input);
export const removeTimelineNote = (id: string) => api<{ notes: TimelineNote[] }>('timeline/notes/remove', { id });
/** A named set of planning numbers, saved as typed, with when and in which currency. */
export type PlanningScenario = {
  id: string;
  name: string;
  values: Record<string, number>;
  currency: string;
  savedAt: string;
};
export const getPlanningScenarios = () => api<{ scenarios: PlanningScenario[] }>('planning/scenarios');
export const savePlanningScenario = (input: { name: string; values: Record<string, number>; currency: string }) =>
  api<{ scenarios: PlanningScenario[]; saved: string }>('planning/scenarios/save', input);
export const removePlanningScenario = (id: string) =>
  api<{ scenarios: PlanningScenario[] }>('planning/scenarios/remove', { id });
export const saveLifeEvent = (event: LifeEventInput) =>
  api<{ event: LifeEvent; events: LifeEvent[] }>('planning/events/save', event);
export const removeLifeEvent = (id: string) => api<{ events: LifeEvent[] }>('planning/events/remove', { id });

export type PlanEvery = 'day' | 'week' | 'fortnight' | 'month';
export type PlanBuy = { date: string; amount: number };
export type PlanLine = {
  id: string;
  name: string;
  group: string;
  assetClass: string | null;
  every: PlanEvery;
  /** Weeks or months between buys, for weekly and monthly lines (1 when left out). */
  interval?: number;
  /** A monthly line on a weekday of one week of the month: 1 to 4, or -1 for the last. */
  nth?: number | null;
  /** Weekday (0 is Sunday) for weekly lines and monthly ones with `nth`, otherwise the day of the month (31: the last). */
  day: number;
  perBuy: number;
  weight?: number;
  /** What this month sets aside: each buy times the buys in the month. */
  monthly: number;
  buys: PlanBuy[];
  minTrade: number;
  reserve: number;
  reserveIn: number;
  available: number;
  amount: number;
  planned: number;
  logged: boolean;
  action: 'invest' | 'wait';
  reserveOut: number;
  buysToTrade: number | null;
  /** The asset the line buys, when linked, and the currency it's priced in. */
  symbol?: string;
  symbolCurrency?: string;
  isin?: string;
  accountIds?: string[];
  /** Buys recorded as holdings this month, each covering the buys up to its date. */
  recorded: { upTo: string; entryId: string }[];
  /** The currency the line is bought in; its figures here are in the status's currency. */
  lineCurrency?: string;
  /** No rate to the status's currency: its figures stay in its own and it is left out of the totals. */
  unconverted?: true;
  /** From the status's currency back to the line's. */
  toLine?: number;
};
export type PlanSplit = { amount: number; every: PlanEvery };
export type MonthlyPlanStatus = {
  month: string;
  currency: string;
  rows: PlanLine[];
  nativeLines: PlanLineInput[];
  invest: number;
  reserve: number;
  monthly: number;
  groups: { group: string; amount: number }[];
  /** A steady month of the plan, since daily and weekly buys make months differ. */
  average: number;
  days: PlanBuy[];
  split: PlanSplit | null;
  planCurrency: string;
  /** Lines that begin in a later month, in their own currency; `factor` reaches the shown one (null: no rate). */
  later?: (PlanLineInput & { id: string; startMonth: string; factor: number | null })[];
};
export type PlanLineInput = {
  id?: string;
  name: string;
  group: string;
  assetClass: string | null;
  every: PlanEvery;
  interval?: number;
  nth?: number | null;
  day: number;
  perBuy: number;
  weight?: number;
  symbol?: string;
  symbolCurrency?: string;
  isin?: string;
  accountIds?: string[];
  /** The currency the line is bought in, and its amounts are in: the plan's unless set. */
  currency?: string;
  minTrade: number;
  reserve: number;
  /** In the plan's answer: the month the line began, and a two-weekly line's first buy. */
  startMonth?: string;
  anchor?: string;
};
export const getMonthlyPlan = (currency: string) => api<MonthlyPlanStatus>('plan', { currency });
export type PlanActualMeasure = {
  /** The currency these figures are in, when it isn't the result's (a line bought in its own). */
  currency?: string;
  /** Null when a line's amount has no exchange rate to the plan's currency: unknown, never counted as nothing. */
  planned: string | null;
  due: string | null;
  actual: string | null;
  status: 'on-plan' | 'behind' | 'ahead' | 'unknown';
  reasons: string[];
  /** Set when the linked history ends inside the period: figures are checked up to this day. */
  through?: string;
  buys: { date: string; accountId: string; accountName: string; amount: string | null }[];
  /** Money seen added to a copy between two reads of its total: when it moved inside that window isn't known. */
  observed?: { from: string; to: string; accountId: string; accountName: string; amount: string | null }[];
};
export type PlanActualPeriod = Omit<PlanActualMeasure, 'reasons' | 'buys'> & {
  /** Lines checked to different days: no one day stands for the total. */
  throughMixed?: boolean;
  from: string;
  to: string;
  rows: (PlanActualMeasure & { id: string; name: string; since: string })[];
  deposits: PlanActualMeasure;
};
export type PlanActualStatus = {
  currency: string;
  month: string;
  today: string;
  tolerance: number;
  monthResult: PlanActualPeriod;
  yearResult: PlanActualPeriod;
};
export const getPlanActual = (month: string, tolerance = 5) =>
  api<PlanActualStatus>('plan/actual', { month, tolerance });
/** One month of the plan's own checks (each scheduled buy, and the money set aside): how many were on plan. */
export type PlanFollowedMonth = {
  month: string;
  checks: number;
  followed: number;
  behind: number;
  ahead: number;
  unknown: number;
};
export const getPlanFollowed = (months = 6, tolerance = 5) =>
  api<{ tolerance: number; months: PlanFollowedMonth[] }>('plan/followed', { months, tolerance });
export const saveMonthlyPlan = (currency: string, lines: PlanLineInput[], split: PlanSplit | null = null) =>
  api<{ saved: number }>('plan/save', { currency, lines, split });
export const logPlanLine = (lineId: string, amount: number | null) =>
  api<{ logged: boolean }>('plan/log', { lineId, amount });
export const recordPlanBuy = (lineId: string, upTo: string, entryId: string | null) =>
  api<{ recorded: { upTo: string; entryId: string }[] }>('plan/record', { lineId, upTo, entryId });

/** One option of a decision: monthly changes and dated one-offs, amounts as decimal strings ('' for none). */
export type DecisionOption = {
  id?: string;
  name: string;
  income: string;
  spending: string;
  oneOffs: { date: string; amount: string; note: string }[];
};
export type DecisionBaseline = {
  asOf: string;
  currency: string;
  cash: number;
  path: number[];
  reserve: number;
  income: number;
  spending: number;
  runwayCash: number | null;
  /** Some cash couldn't be counted, so no day it runs short can be said. */
  partial?: boolean;
  /** Some of what comes or goes couldn't be counted, so what is kept a month isn't known. */
  unpaced?: boolean;
};
export type Decision = {
  id: string;
  createdAt: string;
  question: string;
  baseline: DecisionBaseline;
  options: (DecisionOption & { id: string })[];
  unknowns: string[];
  chosen: { option: string; why: string; at: string } | null;
  reviewOn: string | null;
  reviewedOn?: string;
};
type Decisions = { decisions: Decision[]; saved?: string };
export const getDecisions = () => api<Decisions>('decisions');
export const createDecision = (input: {
  question: string;
  currency: string;
  today: string;
  options: DecisionOption[];
}) => api<Decisions>('decisions/create', input);
export const saveDecision = (
  input: Pick<Decision, 'id' | 'question' | 'unknowns' | 'reviewOn'> & {
    options: DecisionOption[];
    chosen: { option: string; why: string } | null;
  },
) => api<Decisions>('decisions/save', input);
export const rebaseDecision = (input: { id: string; today: string }) => api<Decisions>('decisions/rebase', input);
export const reviewedDecision = (input: { id: string; today: string }) => api<Decisions>('decisions/reviewed', input);
export const removeDecision = (id: string) => api<Decisions>('decisions/remove', { id });
