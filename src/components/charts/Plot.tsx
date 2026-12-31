// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Shared chart axes and an exact read-out, available by pointer, touch and keyboard.
import '../../i18n/text/chart';

import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  nearestPoint,
  plotSegments,
  segmentPath,
  smoothPath,
  validCandle,
  valueScale,
} from '../../../shared/markets/chart.mjs';
import { useChartStyle } from '../../app/chartStyles';
import { usePreferences } from '../../app/preferences';
import { MASK } from '../../lib/numbers.mjs';
import { useChange } from '../ui/ui';
import { UnknownValue } from '../ui/UnknownValue';
import { ChartStyle } from './ChartStyle';
export type Candle = { open: number; high: number; low: number; close: number };

/** `dashed` marks a line that's an estimate, so it never reads as recorded values. `pattern` tells an alternative
 * apart from the path it's compared with by more than its colour (in grey, or where the lines cross); it says nothing
 * about the values, so it sits apart from `dashed`. */
export type PlotLine = {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
  hidden?: boolean;
  dashed?: boolean;
  pattern?: 'dots' | 'dashdot';
  /** A falling value: its area is filled more softly, so a down period informs rather than alarms. */
  soft?: boolean;
  /** What a reading says at each point, when that differs from what is drawn: a day is recorded or estimated, so each
   * line is read only on its own days. `undefined` leaves the line out of that reading; null still reads unknown. */
  reads?: (number | null | undefined)[];
};

/** The lines a reading at one point names, with their value there. */
const readings = (series: PlotLine[], at: number) =>
  series
    .filter(line => !line.reads || line.reads[at] !== undefined)
    .map(line => ({ line, value: line.reads ? (line.reads[at] ?? null) : line.values[at] }));

const PATTERNS = { dots: '0 5', dashdot: '9 4 0 4' } as const;
export type Trade = { index: number; kind: 'buy' | 'sell'; label: string };

/** Where a kept point is among these labels; null when it is gone, or when two points share its label. */
function placeOf(pin: { at: number; label: string } | null, labels: string[]) {
  if (!pin || labels[pin.at] === pin.label) return pin && pin.at;
  const first = labels.indexOf(pin.label);
  return first >= 0 && first === labels.lastIndexOf(pin.label) ? first : null;
}

export function Plot({
  series,
  positions,
  labels,
  dateLabels,
  format,
  axisFormat = format,
  axisLabels,
  label,
  styleKey,
  floor = null,
  ceiling = null,
  roof = null,
  height = 200,
  area = false,
  range,
  marks,
  marksLabel,
  trades,
  candles,
  interactiveStyle = true,
  viewItems,
  onPin,
  representation,
  selection,
  projected = false,
}: {
  /** Every line is worked out ahead, none recorded: said so to a screen reader. */
  projected?: boolean;
  onPin?: (index: number | null) => void;
  selection?: number | null;
  representation?: 'line' | 'area' | 'bars';
  candles?: (Candle | null)[];
  interactiveStyle?: boolean;
  /** More choices for the chart's View menu (menu items), below its styles. */
  viewItems?: ReactNode;
  series: PlotLine[];
  positions: number[];
  labels: string[];
  /** Shorter labels for the time axis ("Oct"), when `labels` are full read-outs; else `labels`. */
  dateLabels?: string[];
  format: (value: number) => string;
  axisFormat?: (value: number) => string;
  /** Labels for all value ticks at once, top first, so they can be chosen to stay apart; else `axisFormat` each. */
  axisLabels?: (ticks: number[]) => string[];
  label: string;
  /** What the chosen style is kept under, when it shouldn't follow the name (a name is in the person's language). */
  styleKey?: string;
  floor?: number | null;
  /** The axis stops here even when values go higher: they run off the top (a wide band beside a modest line). */
  ceiling?: number | null;
  /** No value goes above this (a drawdown, at most 0): the axis's top edge, labelled. */
  roof?: number | null;
  height?: number;
  area?: boolean;
  /** A shaded band between two (usually hidden) series; `label` names it in the legend. */
  range?: { lower: string; upper: string; label?: string };
  /** Dated events (by index into `positions`): a dashed rule, named in the reading, table and legend. */
  marks?: { index: number; label: string }[];
  /** The legend entry for `marks`. */
  marksLabel?: string;
  /** Buys and sells (by index into `positions`): a dot on the first line, named in the reading and the legend. */
  trades?: Trade[];
}) {
  const { t } = useTranslation('chart');
  const { hidden } = usePreferences();
  const options: ('line' | 'area' | 'step' | 'bars' | 'candles' | 'table')[] = ['line', 'area'];
  if (!range) options.push('step');
  if (!range && !series.some(s => s.dashed)) options.push('bars');
  if (series.length === 1 && candles?.some(validCandle)) options.push('candles');
  options.push('table');
  const [savedStyle, setStyle] = useChartStyle(`plot:${styleKey ?? label}`, area ? 'area' : 'line', options);
  const style = representation ?? savedStyle;
  const reveal = useChange(`${style}|${series.map(l => `${l.values.length}:${l.values.at(-1)}`).join('|')}`);
  const filled = style === 'area';
  const columns = style === 'bars' || style === 'candles';
  // Inset columns so the first and last observations aren't cut in half at the chart edge.
  const inset = columns ? Math.min(0.04, 0.4 / Math.max(1, positions.length)) : 0;
  const xs = positions.map(x => inset + x * (1 - 2 * inset));
  const marksAt = (i: number) => (marks ?? []).filter(m => m.index === i).map(m => m.label);
  const placed = (trades ?? []).filter(trade => trade.index >= 0 && trade.index < positions.length);
  const tradesAt = (i: number) => placed.filter(trade => trade.index === i);
  const gaps = xs
    .slice(1)
    .map((x, i) => x - xs[i])
    .filter(n => n > 0);
  const columnWidth = Math.max(0.5, Math.min(24, (gaps.length ? Math.min(...gaps) : 0.08) * 640 * 0.7));
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  // A finger drawn sideways across the plot reads it as it goes; up and down still scrolls the page (pan-y).
  const touch = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const skipClick = useRef(false);
  // Kept with its label: when other points arrive (a longer range), the reading stays on its day or lets go.
  const [ownPin, setOwnPin] = useState<{ at: number; label: string } | null>(null);
  const setPinned = (at: number | null) => setOwnPin(at === null ? null : { at, label: labels[at] });
  const pinned = selection === undefined ? placeOf(ownPin, labels) : selection;
  // Escape lets go of a pinned reading wherever focus is, and only that: an open dialog stays open.
  useEffect(() => {
    if (pinned === null) return;
    function unpin(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOwnPin(null);
      onPin?.(null);
    }
    document.addEventListener('keydown', unpin, true);
    return () => document.removeEventListener('keydown', unpin, true);
  }, [pinned, onPin]);
  const scaled =
    style === 'candles'
      ? (candles ?? []).filter(validCandle).flatMap(c => (c ? [c.low, c.high] : []))
      : series.flatMap(s => s.values);
  const scale = valueScale(
    ceiling === null ? scaled : scaled.map(v => (typeof v === 'number' && v > ceiling ? ceiling : v)),
    style === 'bars' ? 0 : floor,
    style === 'bars' ? null : roof,
  );
  const count = positions.length;
  if (!scale || !count) return <p className="chart-empty">{t('noValues')}</p>;
  const active = Math.min((dragging ? hover : null) ?? pinned ?? hover ?? count - 1, count - 1);
  const ticks: string[] = axisLabels ? axisLabels(scale.ticks) : scale.ticks.map((value: number) => axisFormat(value));
  // The ticks are drawn for the eye; the chart says its scale in words, and only that it is hidden when amounts are.
  const scaleText = hidden ? t('scaleHidden') : t('scale', { low: ticks.at(-1), high: ticks[0] });
  const reading = focused || hover !== null || pinned !== null;
  // The read point marked on both axes: its day under the plot and its value beside the scale, as the crosshair moves.
  const firstLine = series.find(line => !line.hidden);
  const readValue =
    !reading || style === 'bars' || style === 'table'
      ? null
      : style === 'candles'
        ? validCandle(candles?.[active])
          ? candles![active]!.close
          : null
        : (firstLine?.values[active] ?? null);
  const edge = (x: number) => (x < 0.12 ? '0' : x > 0.88 ? '-100%' : '-50%');
  const width = 640;
  const lower = series.find(s => s.key === range?.lower);
  const upper = series.find(s => s.key === range?.upper);
  // The band covers the points where both edges are known (an estimate's range starts where the record ends).
  const known = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
  const banded =
    lower && upper ? positions.map((_, i) => i).filter(i => known(lower.values[i]) && known(upper.values[i])) : [];
  const rangePoints =
    lower && upper && banded.length >= 2
      ? [
          ...banded.map(i => `${positions[i] * width},${scale.y(upper.values[i]!) * height}`),
          ...banded.map(i => `${positions[i] * width},${scale.y(lower.values[i]!) * height}`).reverse(),
        ].join(' ')
      : null;
  const baseline = floor === 0 || roof === 0 || (scale.low < 0 && scale.high > 0) ? scale.y(0) * height : height;
  // First, middle and last; a middle date that falls near an end (dates far apart) is left out so labels never overlap.
  const middle = nearestPoint(positions, 0.5);
  const apart = Math.min(positions[middle]! - positions[0]!, positions[count - 1]! - positions[middle]!) >= 0.25;
  const tickIndexes = [...new Set([0, ...(apart ? [middle] : []), count - 1])];
  function pointAt(clientX: number) {
    const rect = box.current!.getBoundingClientRect();
    return nearestPoint(positions, ((clientX - rect.left) / rect.width - inset) / (1 - 2 * inset));
  }
  // The table in place of the plot; the View control above both stays the same element, so focus survives a switch.
  const table = (
    <div className="table-wrap chart-table">
      <table>
        {/* A projection says so in every representation. */}
        <caption className="sr-only">{projected ? `${label}. ${t('projectedDesc')}` : label}</caption>
        <thead>
          <tr>
            <th scope="col">{t('date')}</th>
            {series.map(line => (
              <th scope="col" key={line.key}>
                {line.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((date, i) => (
            <tr key={i}>
              <th scope="row">
                {date}
                {marksAt(i).length > 0 && <small className="muted">, {marksAt(i).join(', ')}</small>}
              </th>
              {series.map(line => (
                <td className="num" key={line.key}>
                  {line.reads && line.reads[i] === undefined
                    ? '—'
                    : !known(line.values[i])
                      ? t('unknown')
                      : format(line.values[i]!)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  const plotted = style !== 'table';
  return (
    <div
      className={`time-chart${reading ? ' reading' : ''}`}
      role="group"
      aria-label={label}
      aria-describedby={plotted ? `${id}-scale` : undefined}
    >
      {(interactiveStyle || !plotted) && (
        <ChartStyle label={label} value={style} options={options} onChange={setStyle}>
          {viewItems}
        </ChartStyle>
      )}
      {!plotted ? (
        table
      ) : (
        <>
          {/* Phones keep room for the reading above the plot, so it never covers the chart. */}
          <div
            className="plot-grid"
            dir="ltr" // time runs left to right in every language
            style={{ '--readings': style === 'candles' || series.length > 2 ? 3 : 2 } as CSSProperties}
          >
            <div className="plot-values" aria-hidden="true" style={{ height }}>
              {ticks.map((text, i) => (
                <span key={i}>{text}</span>
              ))}
              {known(readValue) && (
                <b className="plot-axis-badge" style={{ top: scale.y(readValue!) * height }}>
                  {/* As short as the scale's ticks; the reading above the plot gives it in full. */}
                  {hidden ? MASK : axisLabels ? axisLabels([readValue!])[0] : axisFormat(readValue!)}
                </b>
              )}
            </div>
            <div
              className="plot-body"
              ref={box}
              style={{ height }}
              onPointerDown={e => {
                // A browser sends no click after a drag: this press's own must count.
                skipClick.current = false;
                if (e.pointerType === 'touch') touch.current = { x: e.clientX, y: e.clientY, dragging: false };
              }}
              onPointerMove={e => {
                if (e.pointerType !== 'touch') return setHover(pointAt(e.clientX));
                const start = touch.current;
                if (!start) return;
                // Past a small slop, and more sideways than up or down, the finger reads the chart.
                if (!start.dragging) {
                  const [dx, dy] = [Math.abs(e.clientX - start.x), Math.abs(e.clientY - start.y)];
                  if (dx < 6 || dx < dy) return;
                  start.dragging = true;
                  setDragging(true);
                }
                setHover(pointAt(e.clientX));
              }}
              onPointerUp={e => {
                const start = touch.current;
                touch.current = null;
                if (!start?.dragging) return;
                // Where the finger lifts, the reading stays, as a tap leaves it; a tap there lets go.
                const at = pointAt(e.clientX);
                setDragging(false);
                setHover(null);
                setPinned(at);
                onPin?.(at);
                skipClick.current = true;
              }}
              onPointerCancel={() => {
                touch.current = null;
                setDragging(false);
                setHover(null);
              }}
              onPointerLeave={e => {
                if (e.pointerType !== 'touch') setHover(null);
              }}
              onClick={e => {
                if (skipClick.current) {
                  skipClick.current = false;
                  return;
                }
                const next = pointAt(e.clientX);
                const selection = pinned === next ? null : next;
                setPinned(selection);
                onPin?.(selection);
              }}
            >
              <svg
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={label}
                className={ceiling === null ? undefined : 'capped'}
              >
                <desc>
                  {/* Said as drawn: with an estimate on the chart, it is never called recorded observations. */}
                  {projected
                    ? t('projectedDesc')
                    : style === 'candles'
                      ? t('candlesDesc')
                      : series.some(s => s.dashed && s.values.some(v => v !== null))
                        ? t('estimatesDesc')
                        : t('gapsDesc')}{' '}
                  {t('keyboardDesc')}
                </desc>
                {[0, 0.5, 1].map(tick => (
                  <line
                    key={tick}
                    x1={0}
                    x2={width}
                    y1={tick * height}
                    y2={tick * height}
                    stroke="var(--border)"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {scale.low < 0 && scale.high > 0 && (
                  <line
                    x1={0}
                    x2={width}
                    y1={scale.y(0) * height}
                    y2={scale.y(0) * height}
                    stroke="var(--border-strong)"
                    strokeDasharray="4 4"
                  />
                )}
                {/* Area fills fade from the line downwards, so the shape reads without a heavy block of colour. */}
                {filled && (
                  <defs>
                    {series.map(line => (
                      // Chart units, not each path's box, so a line's recorded and estimated pieces share one fade.
                      <linearGradient
                        key={line.key}
                        id={`${id}-fill-${line.key}`}
                        gradientUnits="userSpaceOnUse"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2={height}
                      >
                        <stop offset="0%" stopColor={line.color} stopOpacity={line.soft ? '0.16' : '0.32'} />
                        <stop offset="55%" stopColor={line.color} stopOpacity={line.soft ? '0.05' : '0.1'} />
                        <stop offset="100%" stopColor={line.color} stopOpacity="0" />
                      </linearGradient>
                    ))}
                  </defs>
                )}
                {rangePoints && <polygon className="plot-band" points={rangePoints} />}
                {style === 'candles' &&
                  candles?.map((c, i) =>
                    validCandle(c) && c ? (
                      <g
                        key={i}
                        className="plot-candle"
                        stroke={c.close >= c.open ? 'var(--positive)' : 'var(--negative)'}
                      >
                        <line
                          x1={xs[i] * width}
                          x2={xs[i] * width}
                          y1={scale.y(c.high) * height}
                          y2={scale.y(c.low) * height}
                          vectorEffect="non-scaling-stroke"
                        />
                        <rect
                          x={xs[i] * width - columnWidth / 2}
                          width={columnWidth}
                          y={scale.y(Math.max(c.open, c.close)) * height}
                          height={Math.max(1, Math.abs(scale.y(c.open) - scale.y(c.close)) * height)}
                          fill={c.close >= c.open ? 'var(--positive-soft)' : 'var(--negative)'}
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    ) : null,
                  )}
                {style === 'bars' &&
                  series
                    .filter(s => !s.hidden)
                    .flatMap((line, j, visible) =>
                      line.values.map((v, i) =>
                        v !== null && Number.isFinite(v) ? (
                          <rect
                            key={`${line.key}-${i}`}
                            className="plot-column"
                            x={xs[i] * width - columnWidth / 2 + (j * columnWidth) / visible.length}
                            width={columnWidth / visible.length}
                            y={Math.min(scale.y(v), scale.y(0)) * height}
                            height={Math.max(1, Math.abs(scale.y(v) - scale.y(0)) * height)}
                            fill={line.color}
                          />
                        ) : null,
                      ),
                    )}
                {/* The lines reveal left to right when the range or style changes after the chart is shown (CSS, off under
                reduced motion); a chart that opens with its page is simply drawn. */}
                <g className={`plot-series ${reveal.className ? 'reveal' : ''}`.trim()} key={reveal.key}>
                  {!columns &&
                    series
                      .filter(line => !line.hidden)
                      .flatMap(line =>
                        plotSegments(line.values, xs, scale, width, height).map((segment: number[][], i: number) => {
                          // Line and area are a monotone curve (no invented highs or lows); steps stay stepped.
                          const path = style === 'step' ? segmentPath(segment, true) : smoothPath(segment);
                          return (
                            <g key={`${line.key}-${i}`}>
                              {filled && segment.length > 1 && (
                                <path
                                  d={`${path} L${segment.at(-1)![0]},${baseline} L${segment[0][0]},${baseline} Z`}
                                  fill={`url(#${CSS.escape(id)}-fill-${line.key})`}
                                />
                              )}
                              <path
                                d={path}
                                stroke={line.color}
                                fill="none"
                                strokeWidth={line.pattern ? 2.5 : 2}
                                strokeLinecap={line.pattern ? 'round' : undefined}
                                strokeDasharray={
                                  line.pattern ? PATTERNS[line.pattern] : line.dashed ? '6 5' : undefined
                                }
                                vectorEffect="non-scaling-stroke"
                              />
                              {segment.length === 1 && (
                                <circle cx={segment[0][0]} cy={segment[0][1]} r={3} fill={line.color} />
                              )}
                            </g>
                          );
                        }),
                      )}
                </g>
                {(marks ?? [])
                  .filter(m => m.index >= 0 && m.index < xs.length)
                  .map(m => (
                    <line
                      key={`mark-${m.index}-${m.label}`}
                      className="plot-mark-rule"
                      x1={xs[m.index] * width}
                      x2={xs[m.index] * width}
                      y1={0}
                      y2={height}
                      stroke="var(--text-3)"
                      strokeDasharray="2 4"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                {reading && (
                  <line
                    x1={xs[active] * width}
                    x2={xs[active] * width}
                    y1={0}
                    y2={height}
                    stroke="var(--border-strong)"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
              {[...new Set((marks ?? []).map(m => m.index))]
                .filter(i => i >= 0 && i < xs.length)
                .map(i => (
                  <span
                    key={`mark-${i}`}
                    className="plot-mark"
                    aria-hidden="true"
                    style={{ left: `${xs[i] * 100}%` }}
                  />
                ))}
              {style !== 'bars' &&
                [...new Map(placed.map(trade => [`${trade.index}-${trade.kind}`, trade])).values()].map(trade => {
                  const value =
                    style === 'candles' && validCandle(candles?.[trade.index])
                      ? candles![trade.index]!.close
                      : series[0]?.values[trade.index];
                  return known(value) ? (
                    <span
                      key={`trade-${trade.index}-${trade.kind}`}
                      className={`plot-trade trade-${trade.kind}`}
                      aria-hidden="true"
                      style={{ left: `${xs[trade.index] * 100}%`, top: scale.y(value) * height }}
                    />
                  ) : null;
                })}
              {reading &&
                series
                  .filter(line => !line.hidden)
                  .map(line => {
                    const value = line.values[active];
                    return value != null && Number.isFinite(value) ? (
                      <span
                        key={line.key}
                        className="chart-dot"
                        style={{ left: `${xs[active] * 100}%`, top: scale.y(value) * height, background: line.color }}
                      />
                    ) : null;
                  })}
              {reading && (
                <div
                  className="chart-tip plot-tooltip"
                  id={`${id}-readout`}
                  // Where the reading floats beside the line; on phones CSS places it in the strip above the plot instead.
                  style={
                    {
                      '--reading-x': `${xs[active] * 100}%`,
                      '--reading-shift': xs[active] < 0.25 ? '8px' : xs[active] > 0.75 ? 'calc(-100% - 8px)' : '-50%',
                    } as CSSProperties
                  }
                >
                  <strong>{labels[active]}</strong>
                  {style === 'candles' ? (
                    validCandle(candles?.[active]) ? (
                      (['open', 'high', 'low', 'close'] as const).map(key => (
                        <span className="plot-reading" key={key}>
                          <span className="plot-reading-label">{t(`candle.${key}`)}</span>
                          <b>{format(candles![active]![key])}</b>
                        </span>
                      ))
                    ) : (
                      <span>{t('ohlcUnavailable')}</span>
                    )
                  ) : (
                    readings(series, active).map(({ line, value }) => (
                      <span className="plot-reading" key={line.key}>
                        <i style={{ background: line.color }} />
                        <span className="plot-reading-label">{line.label}</span>
                        <b>{!known(value) ? <UnknownValue /> : format(value!)}</b>
                      </span>
                    ))
                  )}
                  {marksAt(active).map(name => (
                    <span className="plot-reading plot-mark-note" key={name}>
                      <i className="mark" />
                      {name}
                    </span>
                  ))}
                  {tradesAt(active).map((trade, n) => (
                    <span className="plot-reading plot-mark-note" key={`trade-${n}`}>
                      <i className={`trade trade-${trade.kind}`} />
                      {trade.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div />
            <div className="plot-dates" aria-hidden="true">
              {tickIndexes.map(i => (
                <span
                  key={i}
                  style={{
                    left: `${positions[i] * 100}%`,
                    transform: `translateX(${i === 0 ? '0' : i === count - 1 ? '-100%' : '-50%'})`,
                    // A tick under the read day's badge steps aside rather than peek out around it.
                    visibility:
                      reading && style !== 'table' && Math.abs(positions[i] - xs[active]) < 0.12 ? 'hidden' : undefined,
                  }}
                >
                  {(dateLabels ?? labels)[i]}
                </span>
              ))}
              {reading && style !== 'table' && (
                <b
                  className="plot-axis-badge plot-date-badge"
                  style={{ left: `${xs[active] * 100}%`, transform: `translateX(${edge(xs[active])})` }}
                >
                  {labels[active]}
                </b>
              )}
            </div>
          </div>
          {style === 'candles' && <p className="form-hint">{t('candlesHint')}</p>}
          {(series.length > 1 || placed.length > 0 || Boolean(marksLabel && marks?.length)) && (
            <div className="plot-legend">
              {/* Drawn lines, a dashed swatch for an estimate and the line's own pattern for an alternative; the band's
                  hidden edges are one "range" entry. */}
              {series
                .filter(line => !(range && line.hidden && (line.key === range.lower || line.key === range.upper)))
                .map(line => (
                  <span className="plot-reading" key={line.key}>
                    <i
                      className={line.pattern ?? (line.dashed ? 'dashed' : undefined)}
                      style={
                        line.pattern
                          ? { color: line.color, borderColor: line.color }
                          : line.dashed
                            ? { borderColor: line.color }
                            : { background: line.color }
                      }
                    />
                    {line.label}
                  </span>
                ))}
              {range && rangePoints && (
                <span className="plot-reading" key="range">
                  <i className="band" />
                  {range.label ??
                    t('rangeLabel', {
                      lower: series.find(s => s.key === range.lower)?.label,
                      upper: series.find(s => s.key === range.upper)?.label,
                    })}
                </span>
              )}
              {(['buy', 'sell'] as const)
                .filter(kind => placed.some(trade => trade.kind === kind))
                .map(kind => (
                  <span className="plot-reading" key={kind}>
                    <i className={`trade trade-${kind}`} />
                    {t(kind === 'buy' ? 'buys' : 'sells')}
                  </span>
                ))}
              {marksLabel && marks?.length ? (
                <span className="plot-reading" key="marks">
                  <i className="mark" />
                  {marksLabel}
                </span>
              ) : null}
            </div>
          )}
          <div className="plot-keyboard">
            <input
              type="range"
              min={0}
              max={Math.max(0, count - 1)}
              value={active}
              aria-label={t('observation', { label })}
              aria-describedby={`${id}-scale ${id}-keys${reading ? ` ${id}-readout` : ''}`}
              aria-valuetext={`${labels[active]}. ${
                style === 'candles'
                  ? validCandle(candles?.[active])
                    ? (['open', 'high', 'low', 'close'] as const)
                        .map(key => `${t(`candle.${key}`)}: ${format(candles![active]![key])}`)
                        .join('. ')
                    : t('ohlcUnavailable')
                  : readings(series, active)
                      .map(({ line, value }) => `${line.label}: ${!known(value) ? t('unknown') : format(value!)}`)
                      .join('. ')
              }${tradesAt(active)
                .map(trade => `. ${trade.label}`)
                .join('')}${marksAt(active)
                .map(name => `. ${name}`)
                .join('')}`}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setHover(null);
                  setFocused(false);
                }
              }}
              onChange={e => {
                setFocused(true);
                setPinned(Number(e.target.value));
                onPin?.(Number(e.target.value));
              }}
            />
          </div>
          {/* The scale and the keys in words, for the group and the slider: the drawn ticks are for the eye. */}
          <p className="sr-only" id={`${id}-scale`}>
            {scaleText}
          </p>
          <p className="sr-only" id={`${id}-keys`}>
            {t('keyboardDesc')}
          </p>
        </>
      )}
    </div>
  );
}
