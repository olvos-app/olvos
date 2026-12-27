// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Gains and losses on one centre line: gains grow right in green, losses left in red, so size and direction read at a glance.
import type { ReactNode } from 'react';

import { toneOf } from '../../lib/numbers.mjs';
import { useBarWidth } from '../ui/ui';

/** `open`, given: the whole row opens what it stands for (its name is the button, its press area the row). */
export type DivergingRow = {
  key: string;
  name: ReactNode;
  value: number;
  note?: ReactNode;
  open?: () => void;
  label?: string;
};

export function Diverging({ rows, format }: { rows: DivergingRow[]; format: (value: number) => string }) {
  const barWidth = useBarWidth();
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  return (
    <ul className="diverging">
      {rows.map(row => (
        <li key={row.key} className={row.open ? 'opens' : undefined}>
          <span className="diverging-name">
            {row.open ? (
              <button type="button" className="diverging-open" onClick={row.open}>
                {row.name}
              </button>
            ) : (
              <span>{row.name}</span>
            )}
            {row.note && <small>{row.note}</small>}
          </span>
          <span className="diverging-track" aria-hidden="true">
            <span className="diverging-half loss">
              {row.value < 0 && <i style={{ width: barWidth(row.value, max) }} />}
            </span>
            <span className="diverging-half gain">
              {row.value > 0 && <i style={{ width: barWidth(row.value, max) }} />}
            </span>
          </span>
          <strong className={`num ${toneOf(row.value) ?? ''}`}>{format(row.value)}</strong>
        </li>
      ))}
    </ul>
  );
}
