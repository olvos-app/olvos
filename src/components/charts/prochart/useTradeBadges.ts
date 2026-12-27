// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Your trades on the chart, one small badge per bar, and the list of them that a badge opens.
import type { KLineData } from 'klinecharts';
import { useEffect, useRef, useState } from 'react';

import { tradeClusters } from '../../../lib/tradeMarks.mjs';
import { palette, type PriceMark } from '../PriceChart';
import { TRADE } from './library';
import type { Plot } from './plot';

const TRADES = 'trades';
const NONE: PriceMark[] = [];
export type TradeBadges = ReturnType<typeof useTradeBadges>;

export function useTradeBadges(
  { chart: chartRef, holder, ready }: Plot,
  {
    marks = NONE,
    bars,
    signature,
    look,
    theme,
  }: { marks?: PriceMark[]; bars: KLineData[]; signature: string; look: string; theme: number },
) {
  // Trades as one small badge per bar (that day's, or the last before it); choosing one opens its trades below.
  const flags = marks.map(mark => `${mark.date.slice(0, 10)}:${mark.kind}`).join(',');
  const clusters = tradeClusters(bars, marks, look === 'area');
  // The badge last chosen, with a count of presses: choosing the same badge again (after the list was closed) still
  // opens the list at it.
  const [picked, setPicked] = useState<{ at: number; press: number } | null>(null);
  const list = useRef<HTMLDetailsElement | null>(null);
  // Where each badge is drawn now (after any zoom or scroll), in pixels within the chart.
  const badges = () =>
    clusters.map(cluster => {
      const at = (chartRef.current?.convertToPixel({ timestamp: cluster.timestamp, value: cluster.value }) ?? {}) as {
        x?: number;
        y?: number;
      };
      const y = (at.y ?? 0) + (cluster.kind === 'buy' ? 12 : cluster.kind === 'sell' ? -12 : 0);
      return { at: cluster.timestamp, x: Math.round(at.x ?? -99), y: Math.round(y) };
    });
  /** Where each badge is on the canvas, so a test can tap one: places on the drawing, never prices. */
  const place = () => {
    if (!holder.current) return;
    holder.current.dataset.badges = badges()
      .map(b => `${b.x},${b.y}`)
      .join(' ');
  };
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ready) return;
    chart.removeOverlay({ groupId: TRADES });
    const c = palette();
    for (const cluster of clusters) {
      chart.createOverlay({
        name: TRADE,
        groupId: TRADES,
        lock: true,
        points: [{ timestamp: cluster.timestamp, value: cluster.value }],
        extendData: {
          kind: cluster.kind,
          count: cluster.trades.length,
          color: cluster.kind === 'buy' ? c.up : cluster.kind === 'sell' ? c.down : c.text,
          ink: c.paper,
        },
      });
    }
    // Where the drawn badges sit, for tests (the drawing is a canvas): never a price, which may be hidden.
    const drawnAt = chart.getOverlays({ groupId: TRADES }).map(({ points: [at] }) => {
      const bar = bars.find(b => b.timestamp === at?.timestamp);
      return at?.value === bar?.close ? 'close' : at?.value === bar?.low ? 'low' : 'high';
    });
    if (holder.current) holder.current.dataset.traded = drawnAt.join(' ');
    place();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `flags` names the marks and the signature the bars
  }, [ready, flags, signature, theme, look]);
  // A badge chosen on the chart opens the list at its trades, so a tap and a keyboard reach the same words.
  useEffect(() => {
    if (picked === null || !list.current) return;
    list.current.open = true;
    const row = list.current.querySelector<HTMLElement>(`[data-at="${picked.at}"]`);
    const group = row?.querySelector('details');
    if (group) group.open = true;
    row?.focus();
  }, [picked]);

  /** A press on the plot, in its own pixels: opens the trades of the badge there, if any. */
  const press = (x: number, y: number) => {
    const hit = badges().find(b => Math.abs(b.x - x) <= 10 && Math.abs(b.y - y) <= 10);
    if (hit) setPicked(last => ({ at: hit.at, press: (last?.press ?? 0) + 1 }));
    return Boolean(hit);
  };
  return { clusters, picked, list, place, press };
}
