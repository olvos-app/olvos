// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Shared classification state refreshes after workspace changes and rejects stale reads.
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';

import { type Classifications, getClassifications, saveClassifications } from '../lib/api';
import { useData } from './data';

type State = {
  data: Classifications | null;
  error: string;
  reload: () => Promise<void>;
  save: (draft: Classifications) => Promise<void>;
};
const Context = createContext<State | null>(null);

export function ClassificationsProvider({ children }: { children: ReactNode }) {
  const { revision } = useData();
  const [data, setData] = useState<Classifications | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  async function reload() {
    const sequence = ++request.current;
    try {
      const result = await getClassifications();
      if (sequence === request.current) {
        setData(result);
        setError('');
      }
    } catch (failure) {
      if (sequence === request.current) setError((failure as Error).message);
      throw failure;
    }
  }
  useEffect(() => {
    void reload().catch(() => {});
    return () => {
      request.current += 1;
    };
  }, [revision]);
  async function save(draft: Classifications) {
    request.current += 1;
    const result = await saveClassifications(draft, draft.revision);
    request.current += 1;
    setData(result);
    setError('');
  }
  return <Context.Provider value={{ data, error, reload, save }}>{children}</Context.Provider>;
}

export function useClassifications() {
  const value = useContext(Context);
  if (!value) throw new Error('ClassificationsProvider is required.');
  return value;
}
