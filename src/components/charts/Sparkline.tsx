// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A small line for a row; unknown points leave a gap. The scale starts at zero unless `fit` (prices); `baseline`
// draws a dashed comparison level.
import { plainDecimal } from '../../lib/numbers.mjs';
export function Sparkline({
  values,
  color,
  label,
  fit = false,
  baseline = null,
  positions,
}: {
  /** Where each value sits across the width, from 0 to 1 (time's spacing); evenly spread when left out. */
  positions?: number[];
  values: (number | null)[];
  color: string;
  label: string;
  fit?: boolean;
  baseline?: number | null;
}) {
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) return <span className="sparkline" role="img" aria-label={label} />;
  const level = baseline !== null && Number.isFinite(baseline) ? [baseline] : [];
  const max = Math.max(...known, ...level);
  const min = fit ? Math.min(...known, ...level) : Math.min(0, ...known);
  const span = max - min || 1;
  const x = (i: number) => (positions ? Math.max(0, Math.min(1, positions[i] ?? 0)) : i / (values.length - 1)) * 100;
  const y = (v: number) => 26 - ((v - min) / span) * 24;
  // One path per run of known values, so a missing month is a gap, not a line through zero.
  const runs: string[] = [];
  let run: string[] = [];
  const close = () => {
    // A lone value: a short dash centred on it, kept inside the edges so the first or last day still shows.
    if (run.length === 1) {
      const [, at, level] = /^M([\d.]+),([\d.]+)/.exec(run[0]!)!;
      const mid = Math.max(0.8, Math.min(99.2, Number(at)));
      run = [`M${plainDecimal(mid - 0.8, 2)},${level}`, `L${plainDecimal(mid + 0.8, 2)},${level}`];
    }
    if (run.length) runs.push(run.join(' '));
    run = [];
  };
  values.forEach((v, i) => {
    if (v === null) close();
    else run.push(`${run.length ? 'L' : 'M'}${plainDecimal(x(i), 2)},${plainDecimal(y(v), 2)}`);
  });
  close();
  return (
    <svg className="sparkline" viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={label}>
      {level.length > 0 && (
        <path
          className="sparkline-baseline"
          d={`M0,${plainDecimal(y(level[0]), 2)} L100,${plainDecimal(y(level[0]), 2)}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="2 3"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {runs.map(d => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke={color}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
