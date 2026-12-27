// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A list's sort or page size kept for this tab, so a reload shows the list as it was left.
import { useCallback, useState } from 'react';

import { readDraft, writeDraft } from './preferences';

/** One of `choices`, starting from the one kept under `key` for this tab (only a choice offered is taken back). */
export function useKeptChoice<T extends string | number>(key: string, choices: readonly T[], initial: T) {
  const [value, setValue] = useState<T>(() => {
    const kept = readDraft<T>(key);
    return kept !== null && choices.includes(kept) ? kept : initial;
  });
  const choose = useCallback(
    (next: T) => {
      setValue(next);
      writeDraft(key, next);
    },
    [key],
  );
  return [value, choose] as const;
}

/** The rows per page a paged list offers. */
export const PAGE_SIZES: readonly number[] = [10, 25, 50, 100];

/** Words typed into a filter, kept for this tab (cut to `max` characters). */
export function useKeptText(key: string, max = 100) {
  const [value, setValue] = useState(() => {
    const kept = readDraft<unknown>(key);
    return typeof kept === 'string' ? kept.slice(0, max) : '';
  });
  const choose = useCallback(
    (next: string) => {
      setValue(next);
      writeDraft(key, next ? next.slice(0, max) : null);
    },
    [key, max],
  );
  return [value, choose] as const;
}
