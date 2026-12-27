// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources that are connected but have brought nothing in yet (their review was closed, or refused): a page that would
// otherwise say "connect a bank" says instead that one is waiting to be imported.
import { api } from '../lib/api';
import { useData } from './data';
import { useRead } from './useRead';

type SourceRow = { id: string; status: string; fileOnly?: boolean; accountMappings?: Record<string, string> };

export function useWaitingSources() {
  const { revision } = useData();
  const read = useRead(
    () =>
      api<{ connections: SourceRow[] }>('sources').then(answer => {
        const none = (c: SourceRow) => !Object.values(c.accountMappings ?? {}).some(id => id !== 'skip');
        return answer.connections.filter(
          c => !c.fileOnly && !['expired', 'disconnected', 'authorizing', 'error'].includes(c.status) && none(c),
        ).length;
      }),
    [],
    undefined,
    [revision],
  );
  return read.data ?? 0;
}
