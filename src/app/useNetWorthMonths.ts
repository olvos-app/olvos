// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth at each recorded month's end, read once for every card and page that shows it.
import { getNetWorthMonths, type MonthRow, peek, wholeMonths } from '../lib/api';
import { useData } from './data';
import { usePreferences } from './preferences';
import { useRead } from './useRead';

export function useNetWorthMonths() {
  const { currency } = usePreferences();
  const { workspace, revision } = useData();
  return useRead(
    () => getNetWorthMonths(currency).then(wholeMonths),
    [currency],
    () => {
      const kept = peek<{ rows: MonthRow[]; noRate?: string[] }>('reports/months', { currency });
      return kept ? wholeMonths(kept) : null;
    },
    [Boolean(workspace), revision],
  );
}
