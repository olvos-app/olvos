// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Derived workspace model: totals, investment accounts, change explanations and net-worth history, computed once in
// ModelProvider for the whole app.
import { createContext, createElement, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { countedOn } from '../../shared/accounts/accountstatus.mjs';
import { BRIDGE_PARTS, bridgePart } from '../../shared/accounts/networthbridge.mjs';
import { repaid } from '../../shared/accounts/overdraft.mjs';
import { DAY, localDate, periodRange, SERIES_POINTS } from '../../shared/core/period.mjs';
import { getInsights, type Insights, peek } from '../lib/api';
import { combineChanges, netWorthSeries, ownedChange, totals } from '../lib/model';
import { placesOf } from '../lib/netWorthWhy';
import { roundMinor } from '../lib/numbers.mjs';
import type { Account, Workspace } from '../types';
import { useData } from './data';
import { usePreferences } from './preferences';

/** Derived numbers shared by Overview widgets and pages, in the reporting currency. */
function useComputedModel() {
  const { workspace, insights, period } = useData();
  const { value, currency, fx, fxError } = usePreferences();
  return useMemo(() => {
    const empty: Workspace = { version: 1, demo: false, accounts: [], transactionCount: 0 };
    const all = workspace || empty;
    // What counts today: hidden and archived accounts stay in `allAccounts` only (history keeps archived ones).
    const w: Workspace = { ...all, accounts: countedOn(all.accounts).filter((a: Account) => !repaid(a)) };
    const byAccount = insights?.accounts || {};
    // Crypto is reported separately in allocation but analysed with investments.
    const investments = w.accounts.filter(a => a.kind === 'Investments' || a.kind === 'Crypto');
    // Figures for the chosen period also keep an account closed during it (it counted when the period began).
    const inPeriod: Account[] = countedOn(all.accounts, period.start || '0000-01-01');
    const linked = inPeriod.filter(a => byAccount[a.id]);
    const sums = totals(w, value);
    return {
      workspace: w,
      allAccounts: all.accounts,
      totals: sums,
      // Totals without an account whose rate is only on its way aren't the person's yet: nothing is left out of them.
      ratesPending: !fx && !fxError && sums.unconverted.length > 0,
      change: combineChanges(
        linked.map(a => ownedChange(a, byAccount[a.id].change)),
        value,
      ),
      investments,
      periodInvestments: inPeriod.filter(a => a.kind === 'Investments' || a.kind === 'Crypto'),
      cashAccounts: w.accounts.filter(a => a.kind === 'Cash' || a.kind === 'Debt'),
      insightsFor: (account: Account) => byAccount[account.id] ?? null,
      fx: insights?.fx,
      value,
    };
    // `value` changes with currency and rates.
  }, [workspace, insights, currency, fx, fxError, period.start]); // eslint-disable-line react-hooks/exhaustive-deps
}

type Model = ReturnType<typeof useComputedModel>;
const ModelContext = createContext<Model | null>(null);

/** Computes the model once per change of workspace, history, currency or rates, for every component below it. */
export function ModelProvider({ children }: { children: ReactNode }) {
  const model = useComputedModel();
  return createElement(ModelContext.Provider, { value: model }, children);
}

export function useModel(): Model {
  const model = useContext(ModelContext);
  if (!model) throw Error('useModel needs a ModelProvider above it.');
  return model;
}

/**
 * Net-worth history for the Overview hero's own range, independent of the reporting period, so the chart doesn't
 * shrink to nine days on the 9th of the month.
 */
export function useNetWorthHistory(mode: string) {
  const { workspace, revision } = useData();
  const { value, currency, fx, estimateHistory } = usePreferences();
  const today = localDate();
  const range = periodRange(mode, today);
  const from = range.start || '1970-01-01';
  const to = range.end || today;
  const [insights, setInsights] = useState<Insights | null>(
    () => peek<Insights>('insights', { from, to, currency }) ?? null,
  );
  const [loading, setLoading] = useState(!insights);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The range and currency the line shown was read for: another range's line is never drawn under this one.
  const held = useRef(insights ? JSON.stringify([from, to, currency]) : '');
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    const key = JSON.stringify([from, to, currency]);
    const cached = peek<Insights>('insights', { from, to, currency });
    if (cached) {
      setInsights(cached);
      held.current = key;
    }
    setLoading(!cached);
    setFailed(false);
    getInsights(from, to, currency)
      .then(result => {
        if (!live) return;
        setInsights(result);
        held.current = key;
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
        if (held.current !== key) {
          setInsights(null);
          held.current = '';
        }
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [from, to, currency, revision, attempt, Boolean(workspace)]); // eslint-disable-line react-hooks/exhaustive-deps
  // The line, with every day account by account: what moved it, and why any of its days are estimates.
  const series = useMemo(
    () =>
      insights && workspace
        ? netWorthSeries(
            workspace,
            { ...(insights.cash || {}), ...insights.accounts },
            value,
            insights.fx,
            placesOf(currency),
            true,
            { estimate: estimateHistory },
          )
        : [],
    [insights, workspace, currency, fx, estimateHistory], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const estimates = useMemo(() => estimatesOf(series), [series]);
  // Each part's change between the chart's own first and last day, so the parts add up to the change it shows.
  const parts = useMemo(() => {
    if (!insights || !workspace) return null;
    const first = series[0]?.accounts ?? {};
    const last = series.at(-1)?.accounts ?? {};
    return Object.fromEntries(
      BRIDGE_PARTS.map(part => {
        if (series.length < 2) return [part, 0];
        const moved = workspace.accounts
          .filter(a => bridgePart(a.kind) === part)
          .reduce((sum, a) => sum + (last[a.id] ?? 0) - (first[a.id] ?? 0), 0);
        return [part, roundMinor(moved, placesOf(currency))];
      }),
    ) as Record<NetWorthPart, number>;
  }, [series]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    series,
    parts,
    estimates,
    insights,
    loading: loading && !insights,
    /** The read failed with no line for this range kept: say so, never "no earlier history". */
    failed: failed && !insights,
    retry: () => setAttempt(n => n + 1),
    from,
    to,
  };
}

/** Each account behind a line's estimated days: why, on how many days, and the first and last of them. */
export type EstimateSource = {
  accountId: string;
  reason: 'rebuilt' | 'carried';
  days: number;
  first: string;
  last: string;
};
export function estimatesOf(line: { date: string; estimatedBy?: Record<string, 'rebuilt' | 'carried'> }[]) {
  const found = new Map<string, EstimateSource>();
  for (const point of line) {
    for (const [accountId, reason] of Object.entries(point.estimatedBy ?? {})) {
      const key = `${accountId}:${reason}`;
      const seen = found.get(key);
      if (seen) {
        seen.days++;
        seen.last = point.date;
      } else {
        found.set(key, { accountId, reason, days: 1, first: point.date, last: point.date });
      }
    }
  }
  return [...found.values()].sort((a, b) => b.days - a.days || a.first.localeCompare(b.first));
}

/** A part net worth is told in: what you hold in cash, invested, other assets, and what you owe. */
export type NetWorthPart = (typeof BRIDGE_PARTS)[number];

/** An account's values at their positions in the range (null breaks the line), and whether any are estimated. */
export type AccountLine = { values: (number | null)[]; positions: number[]; estimated: boolean };

/**
 * Each account's last six months of daily values, in its own currency, for a small line beside it. The same request
 * as the Overview's history for that range, so usually already fetched. Accounts with no saved history have none.
 */
export function useAccountLines(): Record<string, AccountLine> {
  const { workspace, revision } = useData();
  const { currency } = usePreferences();
  // No more days than the server keeps whole, so nothing arrives thinned and a missing day is a genuine gap.
  const to = localDate();
  const first = new Date(`${to}T12:00:00`);
  first.setDate(first.getDate() - (SERIES_POINTS - 1));
  const from = localDate(first);
  const [insights, setInsights] = useState<Insights | null>(
    () => peek<Insights>('insights', { from, to, currency }) ?? null,
  );
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    getInsights(from, to, currency)
      .then(result => live && setInsights(result))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [from, to, currency, revision, Boolean(workspace)]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!insights) return {};
    const histories: Record<string, { series: { date: string; total: string; estimated?: boolean }[] }> = {
      ...(insights.cash || {}),
      ...insights.accounts,
    };
    // Each saved point at its own date, so the line keeps time's spacing; where it breaks is decided below.
    const start = Date.parse(`${from}T00:00:00Z`);
    const span = Math.max(1, Date.parse(`${to}T00:00:00Z`) - start);
    return Object.fromEntries(
      Object.entries(histories).flatMap(([id, history]) => {
        const points = history.series
          .map(p => ({
            at: Date.parse(`${p.date.slice(0, 10)}T00:00:00Z`),
            v: Number(p.total),
            estimated: p.estimated === true,
          }))
          .filter(p => Number.isFinite(p.at) && Number.isFinite(p.v) && p.at >= start && p.at <= start + span)
          .sort((a, b) => a.at - b.at);
        if (points.length < 3) return [];
        // A history lists only the days it knows (and this range is never thinned), so a missing day breaks the line.
        const gap = 1.5 * DAY;
        const values: (number | null)[] = [];
        const positions: number[] = [];
        points.forEach((p, i) => {
          if (i > 0 && p.at - points[i - 1]!.at > gap) {
            values.push(null);
            positions.push((p.at - start - 1) / span);
          }
          values.push(p.v);
          positions.push((p.at - start) / span);
        });
        const known = points.map(p => p.v);
        const estimated = points.some(p => p.estimated);
        return Math.max(...known) !== Math.min(...known) ? [[id, { values, positions, estimated }]] : [];
      }),
    );
  }, [insights, from, to]);
}
