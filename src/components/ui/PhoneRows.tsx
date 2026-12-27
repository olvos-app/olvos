// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A wide table as a phone reads it: one row each with its mark, name and leading figure, opening to the rest of its
// columns. Nothing is dropped, and nothing has to be scrolled to sideways.
import type { ReactNode } from 'react';

export type PhoneRow = {
  key: string;
  mark?: ReactNode;
  name: string;
  /** Under the name: where or when, in a few words. */
  detail?: ReactNode;
  /** What the figure is, above it, where the list's title doesn't say. */
  valueLabel?: string;
  value: ReactNode;
  /** Under the figure: what qualifies it. */
  note?: ReactNode;
  /** The other columns, each under its own name. */
  facts: { label: string; value: ReactNode }[];
};

export function PhoneRows({ label, rows }: { label: string; rows: PhoneRow[] }) {
  return (
    <ul className="phone-rows" aria-label={label}>
      {rows.map(row => (
        <li key={row.key}>
          <details>
            <summary>
              {row.mark}
              <span className="phone-row-name">
                <strong>{row.name}</strong>
                {row.detail && <small>{row.detail}</small>}
              </span>
              <span className="phone-row-value num">
                {row.valueLabel && <small>{row.valueLabel}</small>}
                <strong>{row.value}</strong>
                {row.note && <small>{row.note}</small>}
              </span>
            </summary>
            <dl>
              {row.facts.map(fact => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd className="num">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </details>
        </li>
      ))}
    </ul>
  );
}
