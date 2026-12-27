// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Another listing beside this one: its line on the price's own scale, and both in percent since the bar they share.
import type { KLineData } from 'klinecharts';
import { useEffect, useState } from 'react';

import { stamp } from '../../../lib/chartBars.mjs';
import { besideBars, besideKey } from '../../../lib/compareLine.mjs';
import { COMPARE, MAIN } from './library';
import type { Plot } from './plot';
import type { Bars } from './useBars';

export type Compare = { name: string; points: { date: string; time?: string; close: number }[] };

export function useCompared(
  { chart: chartRef, ready }: Plot,
  { bars, every, daily, signature }: Bars,
  compare: Compare | null | undefined,
) {
  const [compared, setCompared] = useState(0);
  const others = (compare?.points ?? [])
    .filter(p => Number.isFinite(p.close))
    .map(p => ({ at: stamp(p), close: p.close }))
    .sort((a, b) => a.at - b.at);
  // Each bar takes the other listing's last close within its own period (lib/compareLine.mjs).
  const beside = besideBars(bars, others, every, daily);
  // Every value the line takes, so a correction anywhere in the other history draws it again, not only a new last close.
  const against = compare ? besideKey(compare.name, every, beside.closes) : '';
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ready) return;
    chart.removeIndicator({ name: COMPARE });
    const { closes, base } = beside;
    if (!compare || base < 0) {
      setCompared(0);
      return;
    }
    // On the price's own scale: what the same money put into the other listing on that first shared bar is worth.
    const scale = bars[base]!.close / closes[base]!;
    // A plain record by timestamp: the library copies what it is given, and keeps only plain objects.
    const line = Object.fromEntries(
      bars.flatMap((bar, i) => (closes[i] === undefined ? [] : [[String(bar.timestamp), closes[i]! * scale] as const])),
    );
    chart.createIndicator({ name: COMPARE, shortName: compare.name, paneId: MAIN, extendData: line }, true);
    // What the library itself worked out, once it has: how many bars carry the other listing's line.
    const checked = window.setTimeout(() => {
      const result = chart.getIndicators({ name: COMPARE })[0]?.result as { other?: number }[] | undefined;
      setCompared(result?.filter(row => row.other !== undefined).length ?? 0);
    }, 120);
    return () => window.clearTimeout(checked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `against` names the other listing, its values and the grouping
  }, [ready, against, signature]);
  /** Both in percent since the first bar the two share, for the read-out. */
  const since = (bar: KLineData) => {
    const { closes, base } = beside;
    const i = bars.indexOf(bar);
    if (base < 0 || i < base) return { own: null, other: null };
    return {
      own: (bar.close / bars[base]!.close - 1) * 100,
      other: closes[i] === undefined ? null : (closes[i]! / closes[base]! - 1) * 100,
    };
  };
  return { compared, since };
}
