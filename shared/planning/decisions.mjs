// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A decision weighed against a frozen baseline: today's cash path and usual month, and what each option changes. Each
// option is a few assumptions that are exact to apply (a monthly change in income or spending, dated one-off amounts),
// so its effects are arithmetic on the baseline, never a second guess at the future.
import { addDays, daysBetween } from '../core/period.mjs';

const DAYS_PER_MONTH = 30.44;

/**
 * The baseline a decision is weighed against, from a cash forecast (90 days) and the runway, in one currency. Null
 * when there is no forecast: nothing known to weigh against.
 */
export function baselineOf({ forecast, runway, today, currency }) {
  if (!forecast) return null;
  const spending = runway?.monthly ?? forecast.assumes.bills + forecast.assumes.other;
  const round = n => Math.round(n * 100) / 100;
  return {
    asOf: today,
    currency,
    cash: round(forecast.start),
    path: forecast.points.map(p => round(p.balance)),
    reserve: round(forecast.reserve ?? 0),
    income: round(forecast.assumes.income),
    spending: round(spending),
    // Cash measured by the runway (it can differ from the forecast's start: it counts only cash reachable today).
    runwayCash: runway && !runway.lacks?.cash && !runway.lacks?.spending ? round(runway.cash) : null,
    // Some cash couldn't be counted, so the path is only of what is known: no day it runs short can be said.
    ...(forecast.partial ? { partial: true } : {}),
    // Some of what comes or goes couldn't, so what is kept a month isn't known.
    ...(forecast.lacks?.flows ? { unpaced: true } : {}),
  };
}

/** The number in a decimal string (amounts are stored as strings), or 0 when empty. */
const num = value => (value === undefined || value === '' ? 0 : Number(value));

/**
 * What an option changes against the baseline: the cash path and its lowest point, what is kept a month, how long
 * cash would last with no income, and the change over a year. One-offs before the baseline's day land on it; ones
 * past the path still count over the year when within it.
 */
export function optionEffects(baseline, option = {}) {
  const monthly = num(option.income) - num(option.spending);
  const daily = monthly / DAYS_PER_MONTH;
  const at = date => Math.max(0, daysBetween(baseline.asOf, date));
  const oneOffs = (option.oneOffs ?? []).map(o => ({ day: at(o.date), amount: num(o.amount) }));
  const path = baseline.path.map(
    (balance, day) =>
      Math.round(
        (balance + daily * day + oneOffs.filter(o => o.day <= day).reduce((sum, o) => sum + o.amount, 0)) * 100,
      ) / 100,
  );
  const lowestDay = path.reduce((low, balance, day) => (balance < path[low] ? day : low), 0);
  const negative = path.findIndex(balance => balance < 0);
  const spending = baseline.spending + num(option.spending);
  return {
    path,
    lowest: { date: addDays(baseline.asOf, lowestDay), balance: path[lowestDay] },
    firstNegative: negative === -1 || baseline.partial ? null : addDays(baseline.asOf, negative),
    belowReserve: !baseline.partial && baseline.reserve > 0 && path[lowestDay] < baseline.reserve,
    kept: baseline.unpaced ? null : Math.round((baseline.income - baseline.spending + monthly) * 100) / 100,
    partial: baseline.partial === true,
    // With no income at all, as the runway measures it: unknown without its cash, endless without spending.
    runway:
      baseline.runwayCash === null || spending <= 0 ? null : Math.round((baseline.runwayCash / spending) * 10) / 10,
    year:
      Math.round((monthly * 12 + oneOffs.filter(o => o.day < 366).reduce((sum, o) => sum + o.amount, 0)) * 100) / 100,
  };
}
