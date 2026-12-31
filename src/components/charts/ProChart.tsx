// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The trader's chart: candles, drawing tools and indicators, via KLineChart (Apache-2.0) loaded only when opened. This
// file makes the chart, reads its bars and lays it out; each thing drawn on it or set beside it is a part in prochart/.
import '../../i18n/text/chart';

import type { Chart, KLineData } from 'klinecharts';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useChartStyle } from '../../app/chartStyles';
import { PHONE_BAR } from '../../lib/breakpoints';
import { showsDigits } from '../../lib/numbers.mjs';
import { palette, type PriceMark, type PricePoint } from './PriceChart';
import { DrawingTools, YourDrawings } from './prochart/DrawingTools';
import {
  bound,
  type CandleLook,
  chartStyles,
  fit,
  MAIN,
  periodOf,
  register,
  TYPES,
  wordDates,
} from './prochart/library';
import { type Plot, useRefit } from './prochart/plot';
import { ReadOut } from './prochart/ReadOut';
import { Toolbar } from './prochart/Toolbar';
import { TradeList } from './prochart/TradeList';
import { useBars } from './prochart/useBars';
import { type Compare, useCompared } from './prochart/useCompared';
import { useDrawings } from './prochart/useDrawings';
import { useFullScreen } from './prochart/useFullScreen';
import { useMenus } from './prochart/useMenus';
import { usePageSwipe } from './prochart/usePageSwipe';
import { onPrice, useStudies } from './prochart/useStudies';
import { useThemeCount } from './prochart/useThemeCount';
import { useTradeBadges } from './prochart/useTradeBadges';

const LOOKS = {
  candle_solid: 'candles',
  candle_up_stroke: 'hollow',
  ohlc: 'bars',
  area: 'area',
} as const satisfies Record<CandleLook, string>;
const NONE: PricePoint[] = [];
// Half a price tag's height and a little room, in pixels: closer than this, an axis label would sit under the tag.
const TAG_CLEARANCE = 14;

export function ProChart({
  points: given,
  pending,
  marks: flagged,
  symbol,
  name,
  format,
  height,
  label,
  compare: besides,
}: {
  /** Said in the plot's place while there is no history to draw. The controls and what was chosen stay. */
  pending?: ReactNode;
  /** What the chart shows, for its summary in words. */
  label: string;
  /** Another listing to set beside this one: drawn as a line from the same starting point, so the two compare. */
  compare?: Compare | null;
  /** Your buys and sells of it, flagged on the day's bar. */
  marks?: PriceMark[];
  /** The history: with each bar's open, high and low it can be candles; with closes alone it is a line. */
  points: PricePoint[];
  symbol: string;
  name: string;
  format: (n: number) => string;
  height: number;
}) {
  const { t } = useTranslation('chart');
  const holder = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const [ready, setReady] = useState(0);
  const charts = useRef(0);
  const plot: Plot = { chart: chartRef, holder, ready };
  const points = pending ? NONE : given;
  const marks = pending ? undefined : flagged;
  const compare = pending ? null : besides;
  const history = useBars(points, symbol, Boolean(pending));
  const { bars, signature, everyBar, hasVolume, every } = history;
  // Opens as a plain area; the chosen style and indicators are remembered.
  const [savedLook, setLook] = useChartStyle('pro-look', 'area', [...TYPES]);
  const look = everyBar ? (savedLook as CandleLook) : 'area';
  const [toolsSaved, setTools] = useChartStyle('price-tools', 'off', ['off', 'on']);
  const tools = toolsSaved === 'on';
  const [log, setLog] = useState(false);
  const formatNow = useRef(format);
  formatNow.current = format;
  const sample = format(1234.5);
  const masked = !showsDigits(sample);
  const maskedNow = useRef(masked);
  maskedNow.current = masked;

  // The picked bar in the current bars (a pick from another range or grouping is dropped): the hovered one first,
  // else the one pinned by a press or the keyboard.
  const [read, setRead] = useState<KLineData | null>(null);
  const [pinned, setPinned] = useState<KLineData | null>(null);
  const hovered = useRef<KLineData | null>(null);
  // Read by keyboard: the arrows step through the bars, Home and End jump, Escape goes back to the latest.
  const [spoken, setSpoken] = useState(false);
  const last = bars.at(-1) ?? null;
  const current = (bar: KLineData | null) => (bar ? (bars.find(b => b.timestamp === bar.timestamp) ?? null) : null);
  const reading = current(read) ?? current(pinned) ?? last;

  const theme = useThemeCount();
  const menus = useMenus();
  const screen = useFullScreen(frame, () => {
    menus.close();
    // The layout changes under the crosshair: a day read before would no longer be the one it points at.
    hovered.current = null;
    setRead(null);
    setPinned(null);
    chartRef.current?.executeAction('onCrosshairChange', {});
  });
  const { full } = screen;
  usePageSwipe(holder);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ready) return;
    const c = palette();
    const tone = bars.length > 1 && bars.at(-1)!.close < bars[0]!.close ? c.down : c.up;
    chart.setStyles(chartStyles(c, { look, tone, masked, phone: window.matchMedia(PHONE_BAR).matches }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature names the bars; the rest is read as it is drawn
  }, [ready, look, theme, masked, signature]);
  // Hiding amounts, or another currency or language, reaches the axis at once.
  useEffect(() => {
    chartRef.current?.resize();
  }, [sample, tools]);
  // The price axis in the page's own money and language (masked when amounts are hidden), even or by ratio.
  useEffect(() => {
    if (!ready) return;
    const chart = chartRef.current;
    if (!chart) return;
    chart.overrideYAxis({
      paneId: MAIN,
      name: log ? 'logarithm' : 'normal',
      // A tick under the last price's tag is left out, so the tag never covers a label (none is drawn when hidden).
      createTicks: ({ defaultTicks }) => {
        const close = chart.getDataList().at(-1)?.close;
        const at =
          close == null || maskedNow.current
            ? null
            : ((chart.convertToPixel({ value: close }, { paneId: MAIN }) as { y?: number }).y ?? null);
        return defaultTicks
          .filter(tick => at === null || Math.abs(tick.coord - at) > TAG_CLEARANCE)
          .map(tick => ({ ...tick, text: formatNow.current(Number(tick.value)) }));
      },
    });
    // The scale this very chart was given, for tests (the drawing is a canvas); gone with the chart.
    if (holder.current) holder.current.dataset.axis = log ? 'log' : 'even';
  }, [ready, log]);

  // In this order, which is the order they are drawn in.
  const studies = useStudies(plot, history);
  const { compared, since } = useCompared(plot, history, compare);
  const badges = useTradeBadges(plot, { marks, bars, signature, look, theme });
  useRefit(plot, bars.length, full, height);
  const drawings = useDrawings(plot, { symbol, bars, signature, reading, theme, format });

  // Made once per history, with this listing's drawings restored.
  useEffect(() => {
    if (!holder.current || bars.length < 2) return;
    let live = true;
    let detach: (() => void) | undefined;
    let made: Chart | null = null;
    const element = holder.current;
    void import('klinecharts').then(library => {
      if (!live) return;
      register(library);
      made = library.init(element, { locale: 'en-US' });
      if (!made) return;
      const chart = made;
      chartRef.current = chart;
      wordDates(chart, bars);
      chart.setSymbol({ ticker: symbol, pricePrecision: 2, volumePrecision: 0 });
      chart.setPeriod(periodOf(bars, every));
      chart.setDataLoader({ getBars: ({ callback }) => callback(bars, false) });
      chart.subscribeAction('onZoom', () => bound(chart, element, bars.length));
      chart.subscribeAction('onCrosshairChange', data => {
        // The event says where the crosshair is; the bar there is found from that place (the nearest, at the edges).
        const at = data as { x?: number; kLineData?: KLineData } | undefined;
        let bar = at?.kLineData;
        if (!bar && typeof at?.x === 'number') {
          const [found] = chart.convertFromPixel([{ x: at.x }], { paneId: MAIN }) as { dataIndex?: number }[];
          if (typeof found?.dataIndex === 'number') bar = bars[Math.max(0, Math.min(bars.length - 1, found.dataIndex))];
        }
        const now = bar && Number.isFinite(bar.close) ? bar : null;
        // Kept past the pointer's leaving, for the press that pins it.
        if (now) hovered.current = now;
        setRead(now);
      });
      detach = drawings.attach(chart);
      fit(chart, element, bars.length);
      setReady((charts.current += 1));
    });
    return () => {
      live = false;
      detach?.();
      setReady(0);
      chartRef.current = null;
      delete element.dataset.axis;
      if (made) void import('klinecharts').then(library => library.dispose(element));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature names the bars: the same history is the same chart
  }, [signature]);

  const readingAt = reading ? bars.findIndex(bar => bar.timestamp === reading.timestamp) : bars.length - 1;
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      drawings.cancel();
      setRead(null);
      setPinned(null);
      return;
    }
    if (drawings.key(event)) return;
    const to =
      event.key === 'ArrowLeft'
        ? Math.max(0, readingAt - 1)
        : event.key === 'ArrowRight'
          ? Math.min(bars.length - 1, readingAt + 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? bars.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    setRead(bars[to]!);
    setPinned(bars[to]!);
    setSpoken(true);
    chartRef.current?.scrollToDataIndex(Math.min(bars.length - 1, to + 10));
  };
  // A bar within a day says its time too (the exchange's own clock, as the history gives it): otherwise every bar of
  // the day would read alike.
  const withinDay = points.some(p => p.time);
  const date = (bar: KLineData) =>
    new Date(bar.timestamp).toLocaleString(appLocale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(withinDay ? { hour: '2-digit', minute: '2-digit' } : {}),
      timeZone: 'UTC',
    });
  const fitAll = () => {
    if (chartRef.current && holder.current) fit(chartRef.current, holder.current, bars.length);
  };
  const savePicture = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const link = document.createElement('a');
    link.href = chart.getConvertPictureUrl(true, 'png', palette().paper);
    link.download = `${symbol}.png`;
    link.click();
  };
  // Each pane under the price past the first makes the plot taller.
  const panes = studies.drawn.filter(study => !onPrice(study)).length;
  return (
    <div className={`price-chart pro-chart${full ? ' full' : ''}`} ref={frame}>
      {/* In full screen the page's heading is out of sight: the chart says what it is. */}
      {full && (
        <p className="pro-full-name">
          <strong>{name}</strong> <span>{symbol}</span>
        </p>
      )}
      <Toolbar
        frame={frame}
        ready={ready > 0}
        history={history}
        look={look}
        onLook={setLook}
        log={log}
        onLog={setLog}
        tools={tools}
        onTools={open => setTools(open ? 'on' : 'off')}
        studies={studies}
        menus={menus}
        screen={screen}
        onFit={fitAll}
        onPicture={savePicture}
      />
      <ReadOut
        pending={Boolean(pending)}
        reading={reading}
        before={bars[readingAt - 1]}
        candles={look !== 'area'}
        hasVolume={hasVolume}
        name={name}
        compare={compare}
        since={since}
        date={date}
        format={format}
        spoken={spoken}
      />
      {/* The chart in a sentence, for a screen reader: the drawing itself is a canvas. */}
      {bars.length > 1 && (
        <p className="sr-only price-chart-summary">
          {t('price.summary', {
            label: compare ? t('price.compared', { label, name, other: compare.name }) : label,
            from: date(bars[0]!),
            to: date(last!),
            first: format(bars[0]!.close),
            last: format(last!.close),
            low: format(Math.min(...bars.map(bar => bar.low))),
            high: format(Math.max(...bars.map(bar => bar.high))),
          })}
        </p>
      )}
      <div className="pro-body" dir="ltr" style={{ height: full ? undefined : height + Math.max(0, panes - 1) * 96 }}>
        <DrawingTools drawings={drawings} ready={ready > 0} open={tools} />
        <div
          className="pro-plot price-chart-plot"
          ref={holder}
          role="group"
          tabIndex={pending ? -1 : 0}
          aria-hidden={pending ? true : undefined}
          onKeyDown={step}
          onFocus={event => event.currentTarget.matches(':focus-visible') && drawings.startAim()}
          // A press on a trade's badge opens its trades below; anywhere else it pins the bar under the crosshair (Escape
          // lets it go). Neither while a line is being drawn.
          onClick={event => {
            if (drawings.tool) return;
            const box = event.currentTarget.getBoundingClientRect();
            if (badges.press(event.clientX - box.left, event.clientY - box.top)) return;
            if (hovered.current) setPinned(hovered.current);
          }}
          onBlur={() => setSpoken(false)}
          // The library says where the crosshair is, never that it has gone: the pointer leaving says that.
          onMouseLeave={() => setRead(null)}
          // Badges move with the chart's size, zoom and scroll: their places are read again as the pointer comes in.
          onPointerEnter={badges.place}
          aria-label={t('pro.summary', {
            name,
            look: t(`pro.drawnAs.${LOOKS[look]}`),
            from: bars[0] ? date(bars[0]) : '',
            to: last ? date(last) : '',
            last: last ? formatNow.current(last.close) : '',
          })}
          data-ready={ready > 0}
          data-studies={studies.drawn.join(' ')}
          data-look={LOOKS[look]}
          data-drawn={drawings.drawn}
          data-periods={Object.entries(studies.periods)
            .map(
              ([study, list]) =>
                `${study}:${chartRef.current?.getIndicators({ name: study })[0]?.calcParams.join('/') ?? list?.join('/')}`,
            )
            .join(' ')}
          data-bars={bars.length}
          data-compare={compare?.name ?? ''}
          data-compared={compared}
          data-trades={(marks ?? []).length}
        />
        {pending && <div className="pro-pending">{pending}</div>}
      </div>
      <YourDrawings drawings={drawings} ready={ready > 0} />
      {marks && marks.length > 0 && <TradeList marks={marks} badges={badges} />}
    </div>
  );
}
