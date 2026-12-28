// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A person's own lines on the chart: drawn by pointer or keyboard, kept for the listing, hidden, removed and put back.
import '../../../i18n/text/chart';

import type { Chart, KLineData } from 'klinecharts';
import {
  AlignJustify,
  ArrowUpRight,
  Equal,
  Menu,
  Minus,
  MoveRight,
  Pencil,
  SeparatorVertical,
  Slash,
  Tag,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type ChartDrawing, readFailure } from '../../../lib/api';
import { DRAWINGS_MERGED, drawingsFull, drawingsNow, keepDrawings, readDrawings } from '../../../lib/chartDrawings';
import type { Plot } from './plot';

// `points`: how many each takes when placed by keyboard (a freehand line is then a straight stroke).
export const TOOLS = [
  { name: 'segment', icon: Slash, points: 2 },
  { name: 'rayLine', icon: ArrowUpRight, points: 2 },
  { name: 'horizontalRayLine', icon: MoveRight, points: 2 },
  { name: 'horizontalStraightLine', icon: Minus, points: 1 },
  { name: 'verticalStraightLine', icon: SeparatorVertical, points: 1 },
  { name: 'parallelStraightLine', icon: Equal, points: 3 },
  { name: 'priceChannelLine', icon: Menu, points: 3 },
  { name: 'fibonacciLine', icon: AlignJustify, points: 2 },
  { name: 'priceLine', icon: Tag, points: 1 },
  { name: 'brush', icon: Pencil, points: 2 },
] as const;
export type Tool = (typeof TOOLS)[number]['name'];
type Anchor = { timestamp: number; value: number };
const DRAWN = 'drawn';
// Where the keyboard would set the next point, and the drawing so far: shown, never kept.
const AIMED = 'aimed';
export type Drawings = ReturnType<typeof useDrawings>;

export function useDrawings(
  { chart: chartRef, holder, ready }: Plot,
  {
    symbol,
    bars,
    signature,
    reading,
    theme,
    format,
  }: {
    /** What the drawings are kept by. */
    symbol: string;
    bars: KLineData[];
    signature: string;
    /** The bar being read, where the keyboard sets a point. */
    reading: KLineData | null;
    theme: number;
    format: (n: number) => string;
  },
) {
  const { t } = useTranslation('chart');
  const [tool, setTool] = useState<Tool | null>(null);
  // Drawing by keyboard: the price the next point goes at (on the bar being read), the points set, and what was said.
  const [aim, setAim] = useState<number | null>(null);
  const [anchors, setAnchors] = useState<Anchor[]>([]);
  const [said, setSaid] = useState('');
  const pendingId = useRef<string | null>(null);
  /** The drawings on the chart, without the one still being drawn. */
  const finished = (chart: Chart) =>
    chart.getOverlays({ groupId: DRAWN }).filter(overlay => overlay.id !== pendingId.current);
  const [magnet, setMagnet] = useState(false);
  const [shown, setShown] = useState(true);
  // Read by a chart made or filled later, which puts the drawings back as they were: seen or hidden.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [drawn, setDrawn] = useState(0);
  // The drawings last removed all at once, to put back.
  const [cleared, setCleared] = useState<{ symbol: string; drawings: ChartDrawing[]; at: number } | null>(null);
  const placeRef = useRef<(drawings: ChartDrawing[]) => void>(() => {});

  /**
   * Puts the listing's drawings on a chart just made, and keeps them in step with this person's other tabs. Returns
   * what ends that.
   */
  function attach(chart: Chart) {
    let live = true;
    setLost('');
    // The same hooks a new drawing has, so moving or removing one is kept too. What this page last had shows at once;
    // the server's copy (with anything drawn here meanwhile) then takes its place.
    const place = (drawings: ChartDrawing[]) => {
      if (!live) return;
      placing.current = true;
      try {
        // The line being drawn stays: only finished ones are replaced.
        for (const { id } of finished(chart)) chart.removeOverlay({ id });
        for (const drawing of drawings) {
          chart.createOverlay({
            name: drawing.name,
            groupId: DRAWN,
            points: drawing.points,
            visible: shownRef.current,
            onPressedMoveEnd: () => saveRef.current(),
            onRemoved: () => saveRef.current(),
          });
        }
      } finally {
        // Even if the chart refused one, the person's own changes are kept again from here.
        placing.current = false;
      }
      setDrawn(finished(chart).length);
    };
    placeRef.current = place;
    const first = drawingsNow(symbol);
    if (first) place(first);
    void readDrawings(symbol)
      .then(drawings => drawings && place(drawings))
      .catch(failure => live && setLost(readFailure(failure, '')));
    const merged = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== symbol) return;
      place(drawingsNow(symbol) ?? []);
      setCrowded(drawingsFull(symbol));
    };
    window.addEventListener(DRAWINGS_MERGED, merged);
    setDrawn(finished(chart).length);
    return () => {
      live = false;
      window.removeEventListener(DRAWINGS_MERGED, merged);
    };
  }

  function toggleShown() {
    chartRef.current?.overrideOverlay({ groupId: DRAWN, visible: !shown });
    setShown(!shown);
  }

  function clear() {
    if (!ready || !chartRef.current) return;
    const was = drawingsNow(symbol);
    chartRef.current.removeOverlay({ groupId: DRAWN });
    keepDrawings(symbol, []);
    setCleared(was?.length ? { symbol, drawings: was, at: Date.now() } : null);
    setTooMany(false);
    setCrowded(false);
    setDrawn(0);
    setTool(null);
  }

  const saveRef = useRef<() => boolean>(() => true);
  // Set while the saved drawings are being put back: removing and adding them is no change to keep.
  const placing = useRef(false);
  const [tooMany, setTooMany] = useState(false);
  // This tab's drawings and another's, together more than the listing keeps: unsaved here until one is removed.
  const [crowded, setCrowded] = useState(false);
  // Why the saved drawings aren't here, when they can't be read: what is drawn now isn't kept either.
  const [lost, setLost] = useState('');
  /** Keeps what is drawn now; false when that is more than a listing can keep. */
  const save = () => {
    const chart = chartRef.current;
    if (!chart || placing.current) return true;
    const all = finished(chart);
    setDrawn(all.length);
    const kept = keepDrawings(
      symbol,
      all.map(overlay => ({
        name: overlay.name,
        points: overlay.points.map(({ timestamp, value }) => ({ timestamp, value })),
      })),
    );
    setTooMany(!kept);
    setCrowded(drawingsFull(symbol));
    return kept;
  };
  saveRef.current = save;

  const draw = (next: Tool) => {
    const chart = chartRef.current;
    if (!chart) return;
    dropPending();
    setTool(next);
    setAnchors([]);
    setAim(null);
    setSaid('');
    setShown(true);
    chart.overrideOverlay({ groupId: DRAWN, visible: true });
    arm(chart, next);
  };
  /** Has the chart take the tool's points from the pointer. */
  const arm = (chart: Chart, next: Tool) => {
    const id = chart.createOverlay({
      name: next,
      groupId: DRAWN,
      mode: magnet ? 'strong_magnet' : 'normal',
      onDrawEnd: ({ overlay }) => {
        pendingId.current = null;
        setTool(null);
        // One more than the listing can keep is taken off again, once the chart has finished drawing it; the note says why.
        if (save()) return;
        window.setTimeout(() => {
          chart.removeOverlay({ id: overlay.id });
          setDrawn(chart.getOverlays({ groupId: DRAWN }).length);
        });
      },
      onPressedMoveEnd: save,
      onRemoved: save,
    });
    pendingId.current = typeof id === 'string' ? id : null;
  };
  // A chart made again (another interval) doesn't know the tool chosen on the last one.
  useEffect(() => {
    if (ready && tool && chartRef.current) arm(chartRef.current, tool);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a chart is made: choosing a tool arms it itself
  }, [ready]);
  /** Takes away the drawing still waiting for a pointer, which is no change to keep. */
  const dropPending = () => {
    const chart = chartRef.current;
    if (!chart || !pendingId.current) return;
    placing.current = true;
    try {
      chart.removeOverlay({ id: pendingId.current });
    } finally {
      placing.current = false;
      pendingId.current = null;
    }
  };
  // How far Up and Down move the price a point goes at: a fiftieth of the history's range.
  const highest = bars.length ? Math.max(...bars.map(bar => bar.high)) : 0;
  const lowest = bars.length ? Math.min(...bars.map(bar => bar.low)) : 0;
  const priceStep = highest > lowest ? (highest - lowest) / 50 : Math.abs(bars.at(-1)?.close ?? 1) / 100 || 1;
  const toolPoints = (name: Tool) => TOOLS.find(item => item.name === name)!.points;
  /** Enter on the plot with a tool chosen: a point on the bar being read at the aimed price; the last one draws it. */
  const setPoint = (name: Tool, bar: KLineData) => {
    const chart = chartRef.current;
    if (!chart) return;
    const next = [...anchors, { timestamp: bar.timestamp, value: aim ?? bar.close }];
    const of = toolPoints(name);
    if (next.length < of) {
      setAnchors(next);
      setAim(aim ?? bar.close);
      setSaid(t('pro.aim', { n: next.length + 1, of, price: format(aim ?? bar.close) }));
      return;
    }
    dropPending();
    // A level ray keeps its first point's price, as it does drawn by pointer.
    const points = name === 'horizontalRayLine' ? next.map(point => ({ ...point, value: next[0]!.value })) : next;
    const id = chart.createOverlay({ name, groupId: DRAWN, points, onPressedMoveEnd: save, onRemoved: save });
    setTool(null);
    if (save()) return setSaid(t('pro.placed'));
    if (typeof id === 'string') chart.removeOverlay({ id });
    setDrawn(chart.getOverlays({ groupId: DRAWN }).length);
    setSaid('');
  };
  const aimAt = (price: number, n: number, name: Tool) => {
    setAim(price);
    setSaid(t('pro.aim', { n, of: toolPoints(name), price: format(price) }));
  };
  /** A key on the plot with a tool chosen: Enter sets a point, Up and Down move its price. True when it was one. */
  const key = (event: KeyboardEvent) => {
    if (!tool || !reading || !['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return false;
    event.preventDefault();
    if (event.key === 'Enter') {
      setPoint(tool, reading);
    } else {
      aimAt((aim ?? reading.close) + (event.key === 'ArrowUp' ? priceStep : -priceStep), anchors.length + 1, tool);
    }
    return true;
  };
  /** The plot reached by keyboard with a tool chosen: the aim shows at once, on the bar read and its close. */
  const startAim = () => {
    if (tool && aim === null && reading) aimAt(reading.close, anchors.length + 1, tool);
  };
  /** Back to the cursor, without the drawing begun. */
  const stop = () => {
    dropPending();
    setTool(null);
  };
  /** As `stop`, saying so when there was a drawing to leave. */
  const cancel = () => {
    if (!tool) return;
    stop();
    setSaid(t('pro.cancelled'));
  };
  // Once no tool is chosen, nothing is aimed; while one is, the aim and the drawing so far are shown on the plot.
  const aimedAt = tool && aim !== null && reading ? reading.timestamp : null;
  const anchorKey = anchors.map(point => `${point.timestamp}:${point.value}`).join(',');
  useEffect(() => {
    if (!tool) {
      setAim(null);
      setAnchors([]);
    }
  }, [tool]);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ready) return;
    chart.removeOverlay({ groupId: AIMED });
    if (!tool || aimedAt === null || aim === null) return;
    const here = { timestamp: aimedAt, value: aim };
    chart.createOverlay({ name: 'horizontalStraightLine', groupId: AIMED, lock: true, points: [here] });
    chart.createOverlay({ name: 'verticalStraightLine', groupId: AIMED, lock: true, points: [here] });
    if (anchors.length) {
      const of = toolPoints(tool);
      const points = [...anchors, ...Array.from({ length: of - anchors.length }, () => here)];
      chart.createOverlay({ name: tool, groupId: AIMED, lock: true, points });
    }
    // Which point is aimed, for tests (the drawing is a canvas).
    const plot = holder.current;
    if (plot) plot.dataset.aimed = String(anchors.length + 1);
    return () => {
      chart.removeOverlay({ groupId: AIMED });
      if (plot) delete plot.dataset.aimed;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `anchorKey` names the points set and the signature the bars
  }, [ready, tool, aimedAt, aim, anchorKey, theme, signature]);

  /** Puts back the drawings last removed all at once. */
  const restore = async () => {
    if (!cleared) return;
    keepDrawings(symbol, cleared.drawings);
    placeRef.current(cleared.drawings);
  };
  return {
    tool,
    draw,
    stop,
    cancel,
    key,
    startAim,
    said,
    magnet,
    setMagnet,
    shown,
    toggleShown,
    drawn,
    clear,
    cleared: cleared?.symbol === symbol && !drawn ? cleared : null,
    restore,
    forget: () => setCleared(null),
    tooMany,
    crowded,
    lost,
    attach,
  };
}
