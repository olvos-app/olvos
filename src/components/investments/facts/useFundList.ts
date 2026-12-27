// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's holdings while they are edited: the search and page shown, a file being read in, and one change made to many.
// Held by the editor, so another tab of it and back loses none of this.
import { useMemo, useState } from 'react';

import { appLocale } from '../../../../shared/core/locale.mjs';
import {
  constituentsFromCSV,
  type fundColumns,
  keepLargest,
  reviewConstituents,
} from '../../../../shared/investments/fundlists.mjs';
import type { InstrumentFacts } from '../../../lib/api';

/** Holdings on a page. */
export const ROWS = 25;
/** A file being imported: its rows, where the heading is, and which column holds each field. */
export type Imported = ReturnType<typeof fundColumns> & { rows: string[][]; lines: number[] };
type Constituent = InstrumentFacts['constituents'][number];
export type FundList = ReturnType<typeof useFundList>;
export const count = (n: number) => n.toLocaleString(appLocale());

export function useFundList(facts: InstrumentFacts, patch: (change: Partial<InstrumentFacts>) => void) {
  const [imported, setImported] = useState<Imported | null>(null);
  // Undo for the last bulk change: restores the previous rows while nothing else has changed.
  const [bulk, setBulk] = useState<{ note: string; before: Constituent[]; after: Constituent[] } | null>(null);
  const [bulkSector, setBulkSector] = useState('');
  const [rowQuery, setRowQuery] = useState('');
  const [rowPage, setRowPage] = useState(0);
  const needle = rowQuery.trim().toLowerCase();
  // Each row keeps its place in the full list, so an edit on any page changes the right holding.
  const matching = facts.constituents
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !needle || `${c.name} ${c.isin} ${c.sector}`.toLowerCase().includes(needle));
  // Removing rows or narrowing the search can leave the saved page past the end.
  const shownPage = Math.min(rowPage, Math.max(0, Math.ceil(matching.length / ROWS) - 1));
  // Reviewed again whenever the person picks another column, so the counts always describe what would be added.
  const review = useMemo(() => {
    if (!imported || imported.mapping.name < 0 || imported.mapping.weight < 0) return null;
    return reviewConstituents(constituentsFromCSV(imported.rows, imported), imported.lines.slice(imported.header + 1));
  }, [imported]);
  // Over the limit, the offer is the largest holdings by weight; nothing is cut without the person choosing it.
  const offer = useMemo(() => (review ? keepLargest(review) : null), [review]);
  function setForShown(field: 'sector' | 'country', value: string, note: string) {
    const shown = new Set(matching.map(m => m.i));
    const before = facts.constituents;
    const after = before.map((row, n) => (shown.has(n) ? { ...row, [field]: value } : row));
    patch({ constituents: after });
    setBulk({ note, before, after });
  }
  return {
    imported,
    setImported,
    review,
    offer,
    bulk,
    setBulk,
    bulkSector,
    setBulkSector,
    rowQuery,
    setRowQuery,
    setRowPage,
    matching,
    shownPage,
    setForShown,
  };
}
