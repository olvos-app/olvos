// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Small drawings for a figure tile (ring, meter, columns). Decorative beside the number, so none is read out.
import type { CSSProperties } from 'react';

import { usePreferences } from '../../app/preferences';

const clamp = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

/**
 * A share of a whole, drawn round; not drawn while amounts are hidden, unless it is `performance` (a return, a win
 * rate) and not a share of your own money. `percent` beyond 0–100 is drawn as the nearest end.
 */
export function MiniRing({
  percent,
  tone,
  performance = false,
}: {
  percent: number;
  tone?: 'positive' | 'negative' | 'warning';
  performance?: boolean;
}) {
  const { hidden } = usePreferences();
  if (hidden && !performance) return null;
  const size = 44;
  // Thick enough to read as a gauge (a filled share on a whole track), not a thin spinning arc.
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  const share = clamp(percent / 100);
  return (
    <svg
      className={`mini-ring${tone ? ` ${tone}` : ''}`}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
      <circle className="mini-track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} />
      {share > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${share * length} ${length}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

/** A value along a scale that ends at `max`, with a tick at the guide it is measured against. */
export function MiniMeter({
  value,
  max,
  guide,
  tone,
}: {
  value: number;
  max: number;
  guide?: number;
  tone?: 'positive' | 'negative' | 'warning';
}) {
  const at = (n: number) => `${clamp(n / (max || 1)) * 100}%`;
  return (
    <span className={`mini-meter${tone ? ` ${tone}` : ''}`} aria-hidden="true">
      <i style={{ width: at(value) }} />
      {guide !== undefined && <b style={{ insetInlineStart: at(guide) } as CSSProperties} />}
    </span>
  );
}

/** The last few periods as columns on one scale, the latest in the full colour. */
// An unknown value (null) is a gap where its bar would be, never a bar of nothing.
export function MiniBars({ values, tone }: { values: (number | null)[]; tone?: 'positive' | 'negative' | 'warning' }) {
  const max = Math.max(0, ...values.map(value => Math.abs(value ?? 0)));
  if (values.length < 2 || !(max > 0)) return null;
  return (
    <span className={`mini-bars${tone ? ` ${tone}` : ''}`} aria-hidden="true">
      {values.map((value, i) => (
        <i
          key={i}
          className={i === values.length - 1 ? 'now' : undefined}
          style={{ height: value === null ? 0 : `${Math.max(6, (Math.abs(value) / max) * 100)}%` }}
        />
      ))}
    </span>
  );
}
