// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where a trade's marker goes on the price chart, and which trades share one.

/**
 * The bar and price a trade's arrow points at: its day's bar, or the last one before it, at the line in a line chart,
 * else at the bar's low for a buy and its high for a sell. Null before the first bar.
 * @param {{ timestamp: number, low: number, high: number, close: number }[]} bars
 * @param {{ date: string, kind: 'buy' | 'sell' }} mark
 * @param {boolean} line
 * @returns {{ timestamp: number, value: number } | null}
 */
export function tradePlace(bars, mark, line) {
  const end = Date.parse(`${mark.date.slice(0, 10)}T00:00:00Z`) + 86_399_999;
  const bar = bars.findLast(b => b.timestamp <= end);
  if (!bar) return null;
  return { timestamp: bar.timestamp, value: line ? bar.close : mark.kind === 'buy' ? bar.low : bar.high };
}

/**
 * Trades that land on the same bar, as one marker each: its bar, where it sits, whether it holds buys, sells or both,
 * and which trades (by their place in `marks`). A mixed marker sits on the close, as neither the low nor the high is
 * its side. Trades before the first bar are left out, so the list beside the chart names them on their own.
 * @param {{ timestamp: number, low: number, high: number, close: number }[]} bars
 * @param {{ date: string, kind: 'buy' | 'sell' }[]} marks
 * @param {boolean} line
 * @returns {{ timestamp: number, value: number, kind: 'buy' | 'sell' | 'mixed', trades: number[] }[]}
 */
export function tradeClusters(bars, marks, line) {
  const clusters = new Map();
  marks.forEach((mark, i) => {
    const place = tradePlace(bars, mark, line);
    if (!place) return;
    const known = clusters.get(place.timestamp);
    if (!known) {
      clusters.set(place.timestamp, { ...place, kind: mark.kind, trades: [i] });
      return;
    }
    known.trades.push(i);
    if (known.kind !== mark.kind) {
      known.kind = 'mixed';
      known.value = bars.find(b => b.timestamp === place.timestamp).close;
    }
  });
  return [...clusters.values()].sort((a, b) => a.timestamp - b.timestamp);
}
