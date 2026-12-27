// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// This month at its pace: spent so far, recurring bills still due on their dates (not spread over days), and usual
// day-to-day spending for the days left. Spent is settled spending only; the month's pending spending is only shown
// beside it, never added to anything.
import { DAY, daysBetween } from '../core/period.mjs';

const AVERAGE_MONTH_DAYS = 365.25 / 12;
const iso = ms => new Date(ms).toISOString().slice(0, 10);

/**
 * The dates a recurring bill falls on this month, up to `end`, from its next date and cadence. A detected bill's next
 * date follows its last booked payment, so one on or before today has none booked yet: it stays due, a payment still
 * pending included. A bill added by hand has no booked payment to follow, so only its dates after today count.
 */
export function billDates(bill, today, end) {
  const dates = [];
  let at = bill.next;
  const step = { weekly: 7, monthly: null, quarterly: null, yearly: null }[bill.cadence];
  const start = `${end.slice(0, 8)}01`;
  for (let guard = 0; at && at <= end && guard < 6; guard++) {
    if (at > today || (!bill.manual && at >= start)) dates.push(at);
    if (!step) break; // monthly or longer: once at most in what's left of a month
    at = iso(Date.parse(`${at}T12:00:00Z`) + step * DAY);
  }
  return dates;
}

/**
 * @param {{ today: string, spentSoFar: number, pending?: number | null, usualMonthly: number, bills: { next: string, cadence: string, value: number, monthly: number, active?: boolean }[] }} input
 */
export function monthPace({ today, spentSoFar, pending = 0, usualMonthly, bills }) {
  const [y, m] = today.split('-').map(Number);
  const end = iso(Date.UTC(y, m, 0));
  const daysLeft = daysBetween(today, end);
  const active = bills.filter(b => b.active !== false);
  const due = active.flatMap(b => billDates(b, today, end).map(date => ({ date, value: b.value })));
  const billsLeft = due.reduce((s, b) => s + b.value, 0);
  // Day-to-day: what's usually spent beyond the recurring bills, per day.
  const recurringMonthly = active.reduce((s, b) => s + b.monthly, 0);
  const daily = Math.max(0, usualMonthly - recurringMonthly) / AVERAGE_MONTH_DAYS;
  const dayToDay = daily * daysLeft;
  return {
    end,
    daysLeft,
    spentSoFar,
    pending,
    billsLeft,
    billCount: due.length,
    dayToDay,
    projected: spentSoFar + billsLeft + dayToDay,
    usual: usualMonthly,
  };
}
