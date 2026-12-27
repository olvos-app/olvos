// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the chart library is told once or as a whole: how far it scrolls, the two shapes of our own, its dates and colours.
import type * as Library from 'klinecharts';
import type { Chart, KLineData } from 'klinecharts';

import { appLocale } from '../../../../shared/core/locale.mjs';
import { DAY } from '../../../../shared/core/period.mjs';
import { axisDate, type Every } from '../../../lib/chartBars.mjs';
import { type palette, withAlpha } from '../PriceChart';

/** The pane the price is drawn in, by the library's own name. */
export const MAIN = 'candle_pane';
/** Our own indicator (another listing's line) and overlay (a bar's trades). */
export const COMPARE = 'COMPARE';
export const TRADE = 'tradeCluster';

export const TYPES = ['candle_solid', 'candle_up_stroke', 'ohlc', 'area'] as const;
export type CandleLook = (typeof TYPES)[number];

/** A drag either way stops with the history filling the plot: never a blank stretch before its first day or after
 * its last. The library counts the bars that must stay in sight at the edge a drag moves them towards; how many fit
 * changes with the zoom, so it is set again on each. */
export function bound(chart: Chart, element: HTMLElement, count: number) {
  const room = element.clientWidth - 72;
  if (room <= 0 || !count) return;
  const keep = Math.max(2, Math.min(count, Math.floor(room / chart.getBarSpace().bar) - 1));
  chart.setRightMinVisibleBarCount(keep);
  chart.setLeftMinVisibleBarCount(keep);
}

/** The whole history across the plot's width: no empty stretch beside a short one, no sliver of a long one. */
export function fit(chart: Chart, element: HTMLElement, count: number) {
  const room = element.clientWidth - 72; // less the price axis
  if (room <= 0 || !count) return;
  chart.setBarSpace(Math.max(1, Math.min(28, room / (count + 1))));
  bound(chart, element, count);
  chart.setOffsetRightDistance(8);
  chart.scrollToRealTime();
}

/** Teaches the library the line of a compared listing and the badge of a bar's trades; once is enough for every chart. */
export function register(library: typeof Library) {
  // Another listing beside this one, as a line on the price's own scale.
  if (!library.getSupportedIndicators().includes(COMPARE)) {
    library.registerIndicator<{ other?: number }, unknown, Record<string, number>>({
      name: COMPARE,
      shortName: '',
      series: 'price',
      precision: 2,
      figures: [{ key: 'other', title: '', type: 'line' }],
      // The line's values are worked out beside the bars (see useCompared): here each bar only takes its own.
      calc: (dataList, indicator) =>
        dataList.map(bar => {
          const value = indicator.extendData?.[String(bar.timestamp)];
          return value === undefined ? {} : { other: value };
        }),
    });
  }
  if (!library.getSupportedOverlays().includes(TRADE)) {
    // A small badge per bar with trades: a circle below for buys, a square above for sells, a ring on the line for
    // both; a letter for one trade, the count for more. Its shape and letter say which, not only its colour.
    library.registerOverlay<{ kind: 'buy' | 'sell' | 'mixed'; count: number; color: string; ink: string }>({
      name: TRADE,
      totalStep: 1,
      needDefaultPointFigure: false,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: false,
      createPointFigures: ({ overlay, coordinates }) => {
        const at = coordinates[0];
        if (!at) return [];
        const { kind, count, color, ink } = overlay.extendData;
        const r = 8;
        const y = kind === 'buy' ? at.y + r + 4 : kind === 'sell' ? at.y - r - 4 : at.y;
        const text = count > 1 ? String(Math.min(count, 99)) : kind === 'buy' ? 'B' : 'S';
        const shape =
          kind === 'sell'
            ? { type: 'rect', attrs: { x: at.x - r, y: y - r, width: r * 2, height: r * 2 } }
            : { type: 'circle', attrs: { x: at.x, y, r } };
        return [
          {
            ...shape,
            styles:
              kind === 'mixed'
                ? { style: 'stroke_fill', color: ink, borderColor: color, borderSize: 2 }
                : { style: 'fill', color },
          },
          {
            type: 'text',
            attrs: { x: at.x, y, text, align: 'center', baseline: 'middle' },
            styles: {
              color: kind === 'mixed' ? color : ink,
              size: 10,
              weight: 600,
              backgroundColor: 'transparent',
              paddingLeft: 0,
              paddingRight: 0,
              paddingTop: 0,
              paddingBottom: 0,
            },
            ignoreEvent: true,
          },
        ] as never;
      },
    });
  }
}

/** How far apart the bars are, in the library's words. */
export function periodOf(bars: KLineData[], every: Every) {
  const gap = bars[1]!.timestamp - bars[0]!.timestamp;
  if (every !== 'day') return { type: every, span: 1 };
  if (gap < DAY * 0.9) return { type: 'minute' as const, span: Math.max(1, Math.round(gap / 60_000)) };
  if (gap > DAY * 20) return { type: 'month' as const, span: 1 };
  if (gap > DAY * 5) return { type: 'week' as const, span: 1 };
  return { type: 'day' as const, span: 1 };
}

/** The time axis and the crosshair's day in the reader's own words, not the library's numeric templates. */
export function wordDates(chart: Chart, bars: KLineData[]) {
  const wholeDays = bars[1]!.timestamp - bars[0]!.timestamp >= DAY * 0.9;
  // Days are kept as their own midnight in UTC, so the axis must not shift them by the reader's zone.
  chart.setTimezone('UTC');
  const libraryDate = chart.getFormatter().formatDate;
  // As the page writes dates ("Apr 22, 2026"), never the library's "2026-04-22"; within a day its time stays.
  const dayLabel = new Intl.DateTimeFormat(appLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  chart.setFormatter({
    formatDate: params =>
      params.type === 'xAxis'
        ? axisDate(params.timestamp, params.template)
        : wholeDays
          ? dayLabel.format(params.timestamp)
          : libraryDate(params),
  });
}

/** Every colour and size of the drawing, from the page's own tokens. */
export function chartStyles(
  c: ReturnType<typeof palette>,
  {
    look,
    tone,
    masked,
    phone,
  }: {
    look: CandleLook;
    /** The colour of the gain or the loss over what is shown. */
    tone: string;
    /** Amounts are hidden. */
    masked: boolean;
    phone: boolean;
  },
): Parameters<Chart['setStyles']>[0] {
  const axis = {
    axisLine: { show: false },
    tickLine: { show: false },
    tickText: { color: c.text, family: c.font, size: c.size },
  };
  return {
    grid: { horizontal: { color: withAlpha(c.grid, 45), style: 'solid' }, vertical: { show: false } },
    candle: {
      type: look,
      bar: {
        upColor: c.up,
        downColor: c.down,
        noChangeColor: c.faint,
        upBorderColor: c.up,
        downBorderColor: c.down,
        noChangeBorderColor: c.faint,
        upWickColor: c.up,
        downWickColor: c.down,
        noChangeWickColor: c.faint,
      },
      area: {
        // In the colour of the gain or the loss over what is shown, as a broker's chart reads at a glance.
        lineColor: tone,
        lineSize: 2,
        backgroundColor: [
          { offset: 0, color: withAlpha(tone, 0) },
          // A fall is filled more softly than a rise (docs/design-guidelines.md#chart-colours).
          { offset: 1, color: withAlpha(tone, tone === c.down ? 16 : 30) },
        ],
        point: { color: tone, rippleColor: withAlpha(tone, 30) },
      },
      priceMark: {
        // The canvas's own figures can't be masked, so with amounts hidden they aren't drawn at all.
        show: !masked,
        high: { color: c.faint },
        low: { color: c.faint },
        last: { upColor: c.up, downColor: c.down, noChangeColor: c.faint, text: { family: c.font, size: c.size } },
      },
      tooltip: { showRule: 'none' },
    },
    indicator: {
      ohlc: { upColor: withAlpha(c.up, 55), downColor: withAlpha(c.down, 55), noChangeColor: c.faint },
      bars: [{ upColor: withAlpha(c.up, 55), downColor: withAlpha(c.down, 55), noChangeColor: c.faint }],
      tooltip: {
        // On a phone a legend over the price would cover its top rows: there it shows while the chart is read.
        showRule: masked ? 'none' : phone ? 'follow_cross' : 'always',
        title: { color: c.faint, family: c.font, size: c.size },
        legend: { color: c.text, family: c.font, size: c.size },
      },
      lastValueMark: { show: false },
      lines: c.series.map(color => ({ color, size: 1, style: 'solid' as const, smooth: false, dashedValue: [2, 2] })),
    },
    xAxis: axis,
    yAxis: axis,
    separator: { color: withAlpha(c.grid, 60), activeBackgroundColor: withAlpha(c.grid, 40) },
    crosshair: {
      horizontal: {
        line: { color: c.faint },
        text: { show: !masked, backgroundColor: c.text, family: c.font, size: c.size },
      },
      vertical: { line: { color: c.faint }, text: { backgroundColor: c.text, family: c.font, size: c.size } },
    },
    overlay: {
      point: {
        color: c.line,
        borderColor: withAlpha(c.line, 40),
        activeColor: c.line,
        activeBorderColor: withAlpha(c.line, 40),
      },
      line: { color: c.line, size: 2 },
      // The labels a drawing puts on the axes: ink on paper, like the crosshair's.
      text: { color: c.paper, backgroundColor: c.text, borderColor: c.text, family: c.font, size: c.size },
      polygon: { color: withAlpha(c.line, 12), borderColor: c.line },
      rect: { color: withAlpha(c.line, 12), borderColor: c.line },
    },
  };
}
