// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A span between two values (a year's range, analysts' targets) with points marked on it; its label says the same
// in words for screen readers.

export type RangeMark = { value: number; kind: 'now' | 'mean' | 'estimate' | 'actual'; tone?: 'up' | 'down' };

export function RangeBar({
  low,
  high,
  marks,
  money,
  label,
  ends = true,
  band,
}: {
  low: number;
  high: number;
  marks: RangeMark[];
  money: (n: number) => string;
  /** What the span is and where its marks sit, in words. */
  label: string;
  /** The two ends written under the track; left out where rows share one scale written once. */
  ends?: boolean;
  /** A stretch of the track that is the span itself, when a mark lies outside it. */
  band?: { from: number; to: number };
}) {
  const span = high - low;
  // A mark beyond an end (a price above the year's high) sits at that end; the label says where it really is.
  const at = (v: number) => (span > 0 ? Math.max(0, Math.min(100, ((v - low) / span) * 100)) : 50);
  return (
    <span className="year-range range-bar" role="img" aria-label={label}>
      <span className="year-range-track">
        {band && (
          <span
            className="range-band"
            style={{ insetInlineStart: `${at(band.from)}%`, width: `${at(band.to) - at(band.from)}%` }}
          />
        )}
        {marks.map(m => (
          <i
            key={m.kind}
            className={`range-mark ${m.kind}${m.tone ? ` ${m.tone}` : ''}`}
            style={{ insetInlineStart: `${at(m.value)}%` }}
          />
        ))}
      </span>
      {ends && (
        <span className="year-range-labels" aria-hidden="true">
          <span>{money(low)}</span>
          <span>{money(high)}</span>
        </span>
      )}
    </span>
  );
}
