// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A card's server read: the last answer for the same question, whether the latest read failed, and a retry. A failure
// never becomes an empty list or a zero, and an answer arriving after the question changed is dropped.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { getHouseholdView, onHouseholdView, type ReadFailure, readFailure } from '../lib/api';

export type Read<T> = {
  /** The answer for the current question; null while it is first being read, or when it couldn't be read. */
  data: T | null;
  /** The latest read failed, and why if it can say (the last answer for this question, if any, is still in `data`). */
  failed: ReadFailure;
  /** A read for the current question is under way (the last answer, if any, stays in `data` meanwhile). */
  reading: boolean;
  retry: () => void;
};

/**
 * `read` runs again when `scope` (the question) changes, on `retry`, and when `refreshOn` changes (a saved edit);
 * the last answer stays meanwhile. `cached` gives an in-memory answer, so a revisit shows it at once.
 */
export function useRead<T>(
  read: () => Promise<T>,
  scope: unknown[],
  cached: () => T | null = () => null,
  refreshOn: unknown[] = [],
): Read<T> {
  // Every question is asked within a household view (everyone's, or just mine): another view's answer is never kept.
  const view = useSyncExternalStore(onHouseholdView, getHouseholdView);
  const key = JSON.stringify([view, ...scope]);
  const [state, setState] = useState<{ key: string; data: T | null; failed: ReadFailure; reading: boolean }>(() => ({
    key,
    data: cached(),
    failed: false,
    reading: true,
  }));
  const [attempt, setAttempt] = useState(0);
  // The read for the latest question only; an older one that answers late changes nothing.
  const latest = useRef(0);
  useEffect(() => {
    const ticket = ++latest.current;
    setState(s =>
      s.key === key ? { ...s, failed: false, reading: true } : { key, data: cached(), failed: false, reading: true },
    );
    read()
      .then(data => ticket === latest.current && setState({ key, data, failed: false, reading: false }))
      .catch(
        error =>
          ticket === latest.current &&
          setState(s => ({ key, data: s.key === key ? s.data : null, failed: readFailure(error), reading: false })),
      );
    // `read` and `cached` follow `scope`, which is what the caller says the question is.
  }, [key, attempt, JSON.stringify(refreshOn)]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = useCallback(() => setAttempt(n => n + 1), []);
  // A read that failed without a connection is asked again when the connection is back.
  const { failed } = state;
  useEffect(() => {
    if (!failed) return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [failed, retry]);
  // Never another question's answer under this one.
  const current = state.key === key;
  return {
    data: current ? state.data : null,
    failed: current && state.failed,
    reading: !current || state.reading,
    retry,
  };
}
