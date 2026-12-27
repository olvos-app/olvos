// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A listing's price chart, lazy-loading ProChart and its library; also the theme colours for canvas charts.
import { lazy, type ReactNode, Suspense } from 'react';

import type { PricePoint } from '../../lib/chartBars.mjs';

const ProChart = lazy(() => import('./ProChart').then(m => ({ default: m.ProChart })));

export type { PricePoint };
export type PriceMark = {
  date: string;
  kind: 'buy' | 'sell';
  label: string;
  /** How many, as shown; null when the source doesn't say. */
  count: string | null;
  /** The cash, and in what; null when unknown, never zero. */
  amount: number | null;
  currency: string;
};

// A chart on a canvas reads colours itself, so each token is turned into plain red, green and blue first (whatever
// notation the theme wrote it in) by painting one pixel with it.
let probe: CanvasRenderingContext2D | null = null;
function channels(color: string) {
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) return [128, 128, 128];
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  return [...probe.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}
const solid = (color: string) => `rgb(${channels(color).join(', ')})`; // convention: allow color (a token, for the canvas)
export const withAlpha = (color: string, percent: number) => `rgba(${channels(color).join(', ')}, ${percent / 100})`; // convention: allow color (a token, for the canvas)

/** The page's own colours, read from its tokens so the chart follows the theme. */
export function palette() {
  const style = getComputedStyle(document.documentElement);
  const body = getComputedStyle(document.body);
  // Every colour is a token of the theme; the page's own ink stands in should one be missing.
  const token = (name: string) => solid(style.getPropertyValue(name).trim() || body.color);
  return {
    text: token('--text-2'),
    grid: token('--border'),
    up: token('--positive'),
    down: token('--negative'),
    line: token('--data'),
    faint: token('--text-3'),
    paper: token('--surface'),
    // The theme's own series colours, for lines that must be told apart (several averages, an indicator's parts).
    series: [1, 2, 3, 4, 5, 6].map(n => token(`--chart-${n}`)),
    font: body.fontFamily,
    // The axis text is the small step of the page's own type scale.
    size: Math.round(parseFloat(body.fontSize) * 0.8),
  };
}

export function PriceChart({
  points,
  pending,
  marks,
  compare,
  format,
  label,
  name,
  symbol = name,
  height = 380,
}: {
  points: PricePoint[];
  /** Said in the plot's place while there is nothing to draw; the chart's controls and choices stay. */
  pending?: ReactNode;
  /** Your buys and sells in the range. */
  marks?: PriceMark[];
  /** Another listing over the same days, drawn beside this one from the first bar the two share. */
  compare?: { name: string; points: { date: string; time?: string; close: number }[] } | null;
  format: (n: number) => string;
  /** What the chart is, for a screen reader. */
  label: string;
  /** The listing's short name. */
  name: string;
  /** The listing's symbol, which its drawings are kept by; its name when it has none of its own. */
  symbol?: string;
  height?: number;
}) {
  if (!pending && points.filter(p => Number.isFinite(p.close)).length < 2) return null;
  return (
    // Its room is kept while the chart loads, so the page under it doesn't jump.
    <Suspense fallback={<div className="price-chart-plot" style={{ height }} />}>
      <ProChart
        points={points}
        pending={pending}
        marks={marks}
        compare={compare}
        format={format}
        label={label}
        name={name}
        symbol={symbol}
        height={height}
      />
    </Suspense>
  );
}
