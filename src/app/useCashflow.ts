// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Cash-flow summary for the selected period and account, loaded from the server.
import { useEffect, useState } from 'react';

import {
  type CashflowSummary,
  getCashflow,
  getTransactions,
  type HistoryPage,
  peek,
  type Transaction,
} from '../lib/api';
import { useData } from './data';
import { usePreferences } from './preferences';

/**
 * Income, spending and categories for the selected period. Figures stay, marked `updating`, while another period or
 * account loads, but never across a currency change, where they would read as the wrong money.
 */
export function useCashflowState(accountId?: string) {
  const { period, workspace } = useData();
  const { currency, fx } = usePreferences();
  // A failure belongs to the question that failed: choosing another starts afresh.
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const query = { from: period.start, to: period.end, accountId, currency };
  const key = JSON.stringify(query);
  // A revisit starts from what was read a moment ago.
  const [state, setState] = useState<{ key: string; currency: string; data: CashflowSummary | null }>(() => ({
    key,
    currency,
    data: peek<CashflowSummary>('cashflow', query) ?? null,
  }));
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    setFailure(null);
    getCashflow(query)
      .then(result => live && setState({ key, currency, data: result }))
      .catch(() => live && setFailure({ key, text: 'Could not load cash-flow totals.' }));
    return () => {
      live = false;
    };
  }, [key, fx, workspace, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const error = failure?.key === key ? failure.text : '';
  const current = state.key === key;
  // Another period's figures stay only while this one's are on their way, never once they couldn't be read.
  const kept = state.currency === currency && (current || !error) ? state.data : null;
  return { data: kept, updating: kept !== null && !current, error, retry: () => setAttempt(n => n + 1) };
}

/**
 * One page of transactions (newest first) for the period and search. While the next one loads the last stays, marked
 * `updating`; once it has failed the last is gone, as it answers another period, account, page or search.
 */
export function useTransactionState(
  accountId: string | undefined,
  query: string,
  page: number,
  pageSize = 50,
  category?: string,
) {
  const { period, workspace } = useData();
  // A failure belongs to the question that failed: choosing another starts afresh.
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = {
    from: period.start,
    to: period.end,
    accountId,
    query,
    page,
    pageSize,
    ...(category ? { category } : {}),
  };
  const key = JSON.stringify(request);
  const [state, setState] = useState<{ key: string; data: HistoryPage<Transaction> | null }>(() => ({
    key,
    data: peek<HistoryPage<Transaction>>('transactions', request) ?? null,
  }));
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    setFailure(null);
    const timer = window.setTimeout(
      () => {
        getTransactions(request)
          .then(result => live && setState({ key, data: result }))
          .catch(() => live && setFailure({ key, text: 'Could not load transactions.' }));
      },
      query ? 200 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, workspace, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const error = failure?.key === key ? failure.text : '';
  const current = state.key === key;
  return {
    data: current || !error ? state.data : null,
    updating: state.data !== null && !current && !error,
    error,
    retry: () => setAttempt(n => n + 1),
  };
}
