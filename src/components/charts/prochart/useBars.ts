// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The bars to draw and what the history allows: candles, volume, weeks and months.
import { useRef } from 'react';

import { useChartStyle } from '../../../app/chartStyles';
import { areDaily, barsOf, EVERY, type Every, gathered } from '../../../lib/chartBars.mjs';
import type { PricePoint } from '../PriceChart';

export type Bars = ReturnType<typeof useBars>;

export function useBars(points: PricePoint[], symbol: string, pending: boolean) {
  // What the last history offered, so the controls hold still while there is none.
  const had = useRef({ everyBar: false, hasVolume: false, daily: false, offered: ['day'] as Every[] });
  const everyBar = pending
    ? had.current.everyBar
    : points.length > 1 && points.every(p => p.open !== undefined && p.high !== undefined && p.low !== undefined);
  const hasVolume = pending ? had.current.hasVolume : points.some(p => (p.volume ?? 0) > 0);
  const raw = barsOf(points);
  const daily = pending ? had.current.daily : areDaily(raw, points);
  const [savedEvery, setEvery] = useChartStyle('pro-every', 'day', [...EVERY]);
  // Only a grouping that leaves at least two bars is offered or kept: one bar is no chart.
  const grouped = { day: raw, week: daily ? gathered(raw, 'week') : [], month: daily ? gathered(raw, 'month') : [] };
  const offered = pending ? had.current.offered : EVERY.filter(value => value === 'day' || grouped[value].length >= 2);
  if (!pending) had.current = { everyBar, hasVolume, daily, offered };
  const every: Every = daily && offered.includes(savedEvery as Every) ? (savedEvery as Every) : 'day';
  const bars = grouped[every];
  // Every value drawn: a renewed answer that corrects one bar is drawn again too.
  const signature = `${symbol}:${every}:${bars.map(b => `${b.timestamp},${b.open},${b.high},${b.low},${b.close},${b.volume}`).join(';')}`;
  return { bars, signature, everyBar, hasVolume, daily, offered, every, setEvery };
}
