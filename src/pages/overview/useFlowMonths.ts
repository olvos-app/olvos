// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The last twelve months of money in and out, shared by the first look and the Money flow card: one read.
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type CashflowMonth, getCashflowMonths, peek } from '../../lib/api';

export function useFlowMonths() {
  const { currency } = usePreferences();
  const { workspace, revision } = useData();
  const query = { currency, months: 12 };
  return useRead(
    () => getCashflowMonths(query),
    [currency],
    () => peek<CashflowMonth[]>('cashflow/months', query) ?? null,
    [Boolean(workspace), revision],
  );
}
