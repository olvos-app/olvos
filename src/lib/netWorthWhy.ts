// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Feeds "Why net worth changed": the chart's two days account by account, and the server's movements, into the bridge.
import { bridgePart, endpointChange, netWorthBridge, toMinorUnits } from '../../shared/accounts/networthbridge.mjs';
import { history } from '../../shared/accounts/valuations.mjs';
import { currencies, minor } from '../../shared/core/domain.mjs';
import type { Workspace } from '../types';
import type { NetWorthChanges } from './api';
import type { Point } from './model';

export type Bridge = ReturnType<typeof netWorthBridge>;

/**
 * The bridge between the chart's first and last day. Each account's values come from the same points the chart draws,
 * so the totals are the chart's; the cents rounding leaves over go to the largest account, so they add up exactly.
 */
export function whyBridge(
  workspace: Workspace,
  histories: Record<string, { series: { date: string }[] }>,
  first: Point,
  last: Point,
  currency: string,
  changes: NetWorthChanges | null,
): Bridge {
  const places = placesOf(currency);
  const toMinor = (n: number) => toMinorUnits(n, places);
  const accounts = workspace.accounts
    .filter(a => a.status !== 'hidden' && (first.accounts?.[a.id] !== undefined || last.accounts?.[a.id] !== undefined))
    .map(a => {
      const series = histories[a.id]?.series;
      const kind: 'series' | 'valued' | 'held' = series?.length ? 'series' : a.valuations?.length ? 'valued' : 'held';
      return {
        id: a.id,
        part: bridgePart(a.kind),
        start: toMinor(first.accounts?.[a.id] ?? 0),
        end: toMinor(last.accounts?.[a.id] ?? 0),
        history: kind,
        from: kind === 'series' ? series![0].date : kind === 'valued' ? history(a)[0].date : a.asOf,
      };
    });
  for (const side of ['start', 'end'] as const) {
    const whole = toMinor((side === 'start' ? first : last).value);
    const left = whole - accounts.reduce((sum, a) => sum + a[side], 0n);
    const largest = [...accounts].sort((a, b) => Math.abs(Number(b[side])) - Math.abs(Number(a[side])))[0];
    if (largest && left !== 0n) largest[side] += left;
  }
  const amount = (value: string) => minor(value, places);
  return netWorthBridge({
    start: first.date,
    end: last.date,
    accounts,
    movements: Object.fromEntries(
      Object.entries(changes?.accounts ?? {}).map(([id, entry]) => [
        id,
        {
          ...entry,
          causes: Object.fromEntries(Object.entries(entry.causes).map(([key, value]) => [key, amount(value)])),
        },
      ]),
    ),
  });
}

export const placesOf = (currency: string) => currencies[currency as keyof typeof currencies] ?? 2;

/** The change the badge shows: the two charted totals rounded as the bridge rounds them, so the two always agree. */
export const chartedChange = (first: number, last: number, currency: string) =>
  endpointChange(first, last, placesOf(currency));

/** A minor-unit amount back as a number to format. */
export const fromMinor = (value: bigint, currency: string) => Number(value) / 10 ** placesOf(currency);
