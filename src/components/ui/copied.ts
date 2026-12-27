// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investors you copy, by name: a row that only knows a trader's name finds the picture their source gave.
import { useMemo } from 'react';

import { useModel } from '../../app/useModel';
import { combinedPortfolios } from '../../lib/investments';

export type Copied = { name: string; avatar?: string | null };

/** Looks an investor up by name; undefined for anyone you don't copy. */
export function useCopied(): (name: string) => Copied | undefined {
  const { investments, insightsFor, value } = useModel();
  const byName = useMemo(
    () =>
      new Map<string, Copied>(
        combinedPortfolios(investments, insightsFor, value)
          .filter(p => p.copied)
          .map(p => [p.name, p]),
      ),
    [investments, insightsFor, value],
  );
  return name => byName.get(name);
}
