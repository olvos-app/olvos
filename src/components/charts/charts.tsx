// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The area chart, donut and treemap, in the theme's tokens.
import '../../i18n/text/chart';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { timePositions } from '../../../shared/markets/chart.mjs';
import { treemapLayout } from '../../../shared/markets/treemap.mjs';
import { useChartStyle } from '../../app/chartStyles';
import { usePreferences } from '../../app/preferences';
import { factsText } from '../../lib/listText';
import { shareText, shortDate } from '../../lib/model';
import { formatPercent } from '../../lib/numbers.mjs';
import { Segmented } from '../ui/ui';
import { ChartStyle } from './ChartStyle';
import { Plot } from './Plot';

const SERIES_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
  'var(--chart-7)',
  'var(--chart-8)',
];
/** The series colour at `index`; the catch-all "Other" slice is always the neutral one. */
export const colorAt = (index: number, other = false) =>
  other ? 'var(--chart-other)' : SERIES_COLORS[index % SERIES_COLORS.length];
/** Sixteen categorical colours, for a breakdown with more parts than the series colours: none repeats before 16. */
const CATEGORY_COLORS = [
  'green',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'pink',
  'rose',
  'red',
  'orange',
  'amber',
  'lime',
  'olive',
  'brown',
  'slate',
].map(name => `var(--cat-${name})`);
/** A slice's colour: its own, else the series colour, else (past eight parts) one of sixteen, so two never match. */
const sliceColor = (slice: Slice, index: number, count: number) =>
  slice.color ??
  (slice.other
    ? colorAt(index, true)
    : count > SERIES_COLORS.length
      ? CATEGORY_COLORS[index % CATEGORY_COLORS.length]
      : colorAt(index));

/** Recorded values use actual elapsed time; unknown amounts leave a gap. */
export function AreaChart({
  points,
  format,
  axisFormat,
  axisLabels,
  height = 180,
  label,
  notes,
  notesLabel,
  viewItems,
  owed = false,
}: {
  /** An amount owed: a fall is the good direction, drawn as a gain. */
  owed?: boolean;
  /** More choices for the chart's View menu (menu items). */
  viewItems?: ReactNode;
  /** Dated notes drawn as marks on the line; one outside the dates shown is left out. */
  notes?: { date: string; text: string }[];
  notesLabel?: string;
  points: { date: string; value: number | null; estimated?: boolean }[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  /** All value-tick labels at once, top first (see Plot). */
  axisLabels?: (ticks: number[]) => string[];
  height?: number;
  label: string;
}) {
  const { t } = useTranslation('chart');
  const rows = [...new Map(points.map(point => [point.date, point])).values()].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  // Estimated days draw dashed as their own series, joined to the recorded line where they meet.
  const anyEstimated = rows.some(p => p.estimated);
  const joins = (i: number) => Boolean(rows[i].estimated || rows[i - 1]?.estimated || rows[i + 1]?.estimated);
  // A short note, not a chart-sized blank: the card keeps its place without a tall empty box.
  if (rows.length < 2) return <div className="chart-empty">{t('notEnough')}</div>;
  const first = rows.find(p => p.value !== null)?.value;
  const last = [...rows].reverse().find(p => p.value !== null)?.value;
  // Gain or loss over what is shown (docs/design-guidelines.md#chart-colours); a fall is filled more softly.
  const falling = first != null && last != null && last < first;
  const rising = first != null && last != null && last > first;
  const color = (owed ? rising : falling) ? 'var(--negative)' : 'var(--positive)';
  // A note sits on the nearest day drawn (a long range is thinned), and says its own date when that isn't the same day.
  const day = (date: string) => Date.parse(`${date}T12:00:00Z`);
  const marks = (notes ?? [])
    .filter(note => note.date >= rows[0].date && note.date <= rows.at(-1)!.date)
    .map(note => {
      let index = 0;
      for (let i = 1; i < rows.length; i++) {
        if (Math.abs(day(rows[i].date) - day(note.date)) < Math.abs(day(rows[index].date) - day(note.date))) index = i;
      }
      return { index, label: rows[index].date === note.date ? note.text : `${note.text} (${shortDate(note.date)})` };
    });
  return (
    <Plot
      viewItems={viewItems}
      marks={marks}
      marksLabel={notesLabel}
      series={
        anyEstimated
          ? [
              {
                key: 'value',
                label: t('recorded'),
                color,
                soft: falling,
                values: rows.map(p => (p.estimated ? null : p.value)),
                reads: rows.map(p => (p.estimated ? undefined : p.value)),
              },
              {
                key: 'estimated',
                label: t('estimated'),
                color,
                soft: falling,
                dashed: true,
                values: rows.map((p, i) => (joins(i) ? p.value : null)),
                reads: rows.map(p => (p.estimated ? p.value : undefined)),
              },
            ]
          : [{ key: 'value', label: t('value'), color, soft: falling, values: rows.map(p => p.value) }]
      }
      positions={timePositions(rows.map(p => p.date))}
      labels={rows.map(p => shortDate(p.date))}
      format={format}
      axisFormat={axisFormat}
      axisLabels={axisLabels}
      label={label}
      height={height}
      area
    />
  );
}

/**
 * Which part of a ring is being looked at: a pointer resting on it, a tap (again to clear), or arrow keys on the
 * focused ring; Escape, leaving with the mouse, or a tap elsewhere clears it.
 */
export function useParts(count: number) {
  const [picked, setPicked] = useState<number | null>(null);
  const ring = useRef<HTMLDivElement>(null);
  // A part the mouse opened by resting on it stays open when then clicked; a second click closes it.
  const hovered = useRef<number | null>(null);
  const active = picked != null && picked < count ? picked : null;
  useEffect(() => {
    if (active == null) return;
    const away = (e: PointerEvent) => {
      if (!ring.current?.contains(e.target as Node)) setPicked(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [active]);
  const step = (by: number) => setPicked(a => (a == null ? (by > 0 ? 0 : count - 1) : (a + by + count) % count));
  return {
    active,
    ref: ring,
    ring: {
      tabIndex: count ? 0 : -1,
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
        else if (e.key === 'Escape') setPicked(null);
        else return;
        e.preventDefault();
      },
      onBlur: () => setPicked(null),
      onPointerLeave: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') setPicked(null);
      },
    },
    /** A legend the mouse leaves lets go of its part too. */
    leave: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') setPicked(null);
    },
    /** For one part's hit area, and its legend row. */
    part: (i: number) => ({
      onPointerEnter: (e: React.PointerEvent) => {
        if (e.pointerType !== 'mouse') return;
        hovered.current = i;
        setPicked(i);
      },
      onClick: () => {
        const opened = hovered.current === i;
        hovered.current = null;
        setPicked(a => (a === i && !opened ? null : i));
      },
    }),
  };
}

/** Where a part's card sits: at the middle of its arc, as percentages of the ring's box, kept inside it. */
export function partPoint(cx: number, cy: number, r: number, angle: number, width: number, height: number) {
  const x = ((cx + r * Math.cos(angle)) / width) * 100;
  const y = ((cy + r * Math.sin(angle)) / height) * 100;
  return { x: Math.min(78, Math.max(22, x)), y, below: y > 62 };
}

/** The card a pointed-at part opens beside it: its name, amount and share, and what it is made of when known. */
export function PartCard({
  point,
  color,
  name,
  amount,
  share,
  inside,
}: {
  point: { x: number; y: number; below: boolean };
  color: string;
  name: string;
  amount: string;
  share: string;
  inside?: { name: string; amount: string }[];
}) {
  return (
    <div
      className={`part-card${point.below ? ' below' : ''}`}
      style={{ left: `${point.x}%`, top: `${point.y}%` }}
      aria-hidden="true"
    >
      <p className="part-card-name">
        <i style={{ background: color }} />
        <span>{name}</span>
      </p>
      <p className="part-card-figures">
        <strong className="num">{amount}</strong>
        <span className="num">{share}</span>
      </p>
      {inside && inside.length > 0 && (
        <ul>
          {inside.map(part => (
            <li key={part.name}>
              <span>{part.name}</span>
              <span className="num">{part.amount}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * `change` is the slice's open return as a fraction (null: unknown). `other` is the catch-all, drawn neutral and never
 * opened.
 */
export type Slice = {
  label: string;
  value: number;
  color?: string;
  change?: number | null;
  other?: boolean;
  /** What it stands for, when two slices could share a label. */
  id?: string;
};

/** Donut with a legend. Values must be non-negative. */
export function Donut({
  slices: given,
  format,
  centerLabel,
  label = centerLabel,
  onSelect,
  vertical = false,
  initialStyle = 'donut',
  styleKey,
  top,
}: {
  /** As bars, how many of the largest show at first; the rest unfold. */
  top?: number;
  /** The key its chosen style is kept under, when the label is made of changing words (an assistant's answer). */
  styleKey?: string;
  slices: Slice[];
  format: (n: number) => string;
  centerLabel: string;
  label?: string;
  onSelect?: (slice: Slice) => void;
  vertical?: boolean;
  /** The representation until someone picks another (remembered per chart). */
  initialStyle?: 'donut' | 'bars' | 'treemap';
}) {
  const { t } = useTranslation('chart');
  const { hidden } = usePreferences();
  // Hidden amounts draw every part the same size: a ring's proportions are the shares they hide.
  const slices = hidden ? given.map(slice => ({ ...slice, value: slice.value > 0 ? 1 : 0 })) : given;
  const [style, setStyle] = useChartStyle(`allocation:${styleKey ?? label}`, initialStyle, [
    'donut',
    'bars',
    'treemap',
  ]);
  const [all, setAll] = useState(false);
  const folded = style === 'bars' && top !== undefined && slices.length > top + 1;
  const listed = folded && !all ? slices.slice(0, top) : slices;
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  // Where each slice starts and how long it is along the ring.
  const arcs = slices.reduce<{ start: number; length: number }[]>((list, slice) => {
    const start = list.length ? list.at(-1)!.start + list.at(-1)!.length : 0;
    return [...list, { start, length: total > 0 ? (Math.max(0, slice.value) / total) * circumference : 0 }];
  }, []);
  const parts = useParts(style === 'donut' && total > 0 ? slices.length : 0);
  const on = parts.active == null ? null : slices[parts.active];
  const shareOf = (slice: Slice) => (hidden ? '••%' : `${total ? shareText((slice.value / total) * 100) : '0.0'}%`);
  const colorOf = (slice: Slice, i: number) => sliceColor(slice, i, slices.length);
  return (
    <div className="allocation-chart">
      <ChartStyle label={label} value={style} options={['donut', 'bars', 'treemap']} onChange={setStyle} />
      <div className={`donut-wrap${vertical || style !== 'donut' ? ' vertical' : ''}`}>
        {style === 'treemap' ? (
          <Treemap slices={slices} total={total} format={format} label={centerLabel} onSelect={onSelect} />
        ) : style === 'bars' ? (
          <p className="allocation-total">
            {centerLabel} <strong>{format(total)}</strong>
          </p>
        ) : (
          <div
            dir="ltr"
            className="part-ring donut-ring"
            ref={parts.ref}
            {...parts.ring}
            role="group"
            aria-label={t('partsHelp', { title: label })}
          >
            <svg viewBox="0 0 150 150" width="150" height="150" role="img" aria-label={centerLabel}>
              <circle cx="75" cy="75" r={radius} fill="none" stroke="var(--surface-2)" strokeWidth="16" />
              {total > 0 &&
                slices.map((slice, i) => (
                  <circle
                    key={i}
                    className={`ring-part${parts.active == null ? '' : parts.active === i ? ' is-on' : ' is-dim'}`}
                    cx="75"
                    cy="75"
                    r={radius}
                    fill="none"
                    stroke={colorOf(slice, i)}
                    strokeWidth="16"
                    strokeDasharray={`${Math.max(0, arcs[i].length - 1.5)} ${circumference}`}
                    strokeDashoffset={-arcs[i].start}
                    transform="rotate(-90 75 75)"
                  />
                ))}
              {/* Wider than the slice it answers for, so a finger finds it. */}
              {total > 0 &&
                slices.map((slice, i) => (
                  <circle
                    key={`hit-${slice.label}`}
                    className="ring-hit"
                    cx="75"
                    cy="75"
                    r={radius}
                    fill="none"
                    strokeWidth="34"
                    strokeDasharray={`${Math.max(0.5, arcs[i].length)} ${circumference}`}
                    strokeDashoffset={-arcs[i].start}
                    transform="rotate(-90 75 75)"
                    {...parts.part(i)}
                  />
                ))}
              {/* The pointed-at part answers in the middle, where nothing it says can be cut off by the card around it. */}
              <text x="75" y={on ? 64 : 70} textAnchor="middle" className="donut-center">
                {on ? on.label : centerLabel}
              </text>
              <text x="75" y={on ? 84 : 90} textAnchor="middle" className="donut-total">
                {format(on ? on.value : total)}
              </text>
              {on && (
                <text x="75" y="101" textAnchor="middle" className="donut-center donut-share">
                  {shareOf(on)}
                </text>
              )}
            </svg>
            <span className="sr-only" aria-live="polite">
              {on ? `${on.label}: ${format(on.value)}, ${shareOf(on)}` : ''}
            </span>
          </div>
        )}
        {/* A map's tiles carry their own names and figures; it lists only the ones too small to (see Treemap). */}
        {style !== 'treemap' && (
          <div className="legend" onPointerLeave={parts.leave}>
            {listed.map((slice, i) => {
              const row = (
                <>
                  <i style={{ background: colorOf(slice, i) }} />
                  <span title={slice.label}>{slice.label}</span>
                  <strong>{format(slice.value)}</strong>
                  <small>{shareOf(slice)}</small>
                  {style === 'bars' && (
                    <span className="allocation-bar" aria-hidden="true">
                      <span
                        style={{
                          width: `${total ? (Math.max(0, slice.value) / total) * 100 : 0}%`,
                          background: colorOf(slice, i),
                        }}
                      />
                    </span>
                  )}
                </>
              );
              return onSelect && !slice.other ? (
                <button
                  key={i}
                  className={`legend-row${parts.active === i ? ' is-on' : ''}`}
                  onPointerEnter={parts.part(i).onPointerEnter}
                  style={{ border: 0, background: 'none', padding: 0, textAlign: 'start', color: 'inherit' }}
                  onClick={() => onSelect(slice)}
                >
                  {row}
                </button>
              ) : (
                <div
                  key={i}
                  className={`legend-row${parts.active === i ? ' is-on' : ''}`}
                  onPointerEnter={parts.part(i).onPointerEnter}
                >
                  {row}
                </div>
              );
            })}
          </div>
        )}
        {folded && (
          <button type="button" className="text-button legend-more" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t('showFewer') : t('showMore', { count: slices.length - top })}
          </button>
        )}
      </div>
    </div>
  );
}

/** A tile's fill tinted by its open return: positive, negative or neutral when unknown. */
const returnFill = (change: number | null | undefined) => {
  if (change == null) return 'var(--surface-2)';
  // A 2% move is a faint tint, 25% and more the strongest; the ink stays the normal text colour on every step.
  const strength = Math.round(Math.min(42, 10 + Math.abs(change) * 130));
  return `color-mix(in srgb, var(${change >= 0 ? '--positive' : '--negative'}) ${strength}%, var(--surface))`;
};
const percentChange = (change: number) => formatPercent(change * 100, 1, { sign: true });

/**
 * Treemap: area by value, a tinted fill so labels keep the normal text colour. Tiles too small for their figures are
 * listed under the map. Tiles can instead be tinted by open return.
 */
function Treemap({
  slices,
  total,
  format,
  label,
  onSelect,
}: {
  slices: Slice[];
  total: number;
  format: (n: number) => string;
  label: string;
  onSelect?: (slice: Slice) => void;
}) {
  // Laid out at the width it is shown at, so tiles use the whole card and text stays its normal size.
  const wrap = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  useEffect(() => {
    if (!wrap.current) return;
    const observer = new ResizeObserver(([entry]) => setMeasured(Math.floor(entry.contentRect.width)));
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  const width = Math.max(240, measured || 320);
  const height = Math.round(Math.min(380, Math.max(200, width * 0.42)));
  const hasReturn = slices.some(slice => slice.change !== undefined);
  const { t } = useTranslation('chart');
  const { hidden } = usePreferences();
  const sharePart = (percent: number) => (hidden ? '••%' : formatPercent(percent, 1));
  const [tint, setTint] = useChartStyle(`treemap-tint:${label}`, 'share', ['share', 'return']);
  const byReturn = hasReturn && tint === 'return';
  const rects = treemapLayout(
    // By place, not name: two accounts can share one.
    slices.map((slice, i) => ({ key: String(i), value: Math.max(0, slice.value) })),
    width,
    height,
  );
  const colorOf = (slice: Slice, i: number) => sliceColor(slice, i, slices.length);
  type Tile = (typeof rects)[number];
  // A label only where it fits: roughly 7 units per character at this size, with 14 of padding each side. The floor
  // stops a short ticker being squeezed into a sliver.
  const fits = (rect: Tile) => rect.h >= 34 && rect.w >= Math.max(40, slices[Number(rect.key)]!.label.length * 7 + 28);
  // With its share and its amount, a tile says everything a list under it would.
  const full = (rect: Tile) => fits(rect) && rect.h >= 70 && rect.w >= 96;
  const listed = slices.filter((_, i) => {
    const rect = rects.find(r => r.key === String(i));
    return !rect || !full(rect);
  });
  return (
    <div className="treemap-wrap" ref={wrap}>
      {hasReturn && (
        // The shared segmented control: its own contrast in both themes, as the other choices on a page.
        <div className="treemap-tint">
          <Segmented<'share' | 'return'>
            label={t('tint', { label })}
            value={byReturn ? 'return' : 'share'}
            onChange={setTint}
            options={[
              { value: 'share', label: t('byShare') },
              { value: 'return', label: t('byReturn') },
            ]}
          />
        </div>
      )}
      {/* A picture when nothing in it can be pressed; with pressable cells, a group of buttons, each named. */}
      <svg
        className="treemap"
        viewBox={`0 0 ${width} ${height}`}
        role={onSelect ? 'group' : 'img'}
        aria-label={t('treemapLabel', { label, total: format(total) })}
      >
        {rects.map((rect, i) => {
          const slice = slices[Number(rect.key)]!;
          const color = colorOf(slice, Number(rect.key));
          const percent = total ? (slice.value / total) * 100 : 0;
          const change = slice.change == null ? null : percentChange(slice.change);
          const roomy = fits(rect);
          const body = (
            <g key={rect.key} className={onSelect && !slice.other ? 'treemap-cell clickable' : 'treemap-cell'}>
              <title>{`${slice.label}: ${format(slice.value)} (${sharePart(percent)})${hasReturn ? `, ${t('openReturn', { change: change ?? t('unknownLower') })}` : ''}`}</title>
              <rect
                x={rect.x + 2}
                y={rect.y + 2}
                width={Math.max(1, rect.w - 4)}
                height={Math.max(1, rect.h - 4)}
                rx={Math.min(8, rect.w / 4, rect.h / 4)}
                fill={
                  byReturn
                    ? returnFill(slice.change)
                    : `color-mix(in srgb, ${color} ${slice.other ? 18 : 34}%, var(--surface))`
                }
              />
              {roomy && (
                <text x={rect.x + 14} y={rect.y + 22} className="treemap-name">
                  {slice.label}
                </text>
              )}
              {roomy && rect.h >= 48 && (
                <text x={rect.x + 14} y={rect.y + 39} className="treemap-value">
                  {byReturn ? (change ?? t('unknownLower')) : sharePart(percent)}
                </text>
              )}
              {full(rect) && (
                <text x={rect.x + 14} y={rect.y + 60} className="treemap-value">
                  {format(slice.value)}
                </text>
              )}
            </g>
          );
          return onSelect && !slice.other ? (
            <g
              key={`${rect.key}-${i}`}
              onClick={() => onSelect(slice)}
              role="button"
              tabIndex={0}
              aria-label={t('openCell', { name: slice.label })}
              onKeyDown={e => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                onSelect(slice);
              }}
            >
              {body}
            </g>
          ) : (
            body
          );
        })}
      </svg>
      {/* The tiles too small to say it all, each with its amount and share; every part, for a screen reader. */}
      {listed.length > 0 && (
        <ul className="treemap-rest" aria-hidden="true">
          {listed.map(slice => (
            <li key={slices.indexOf(slice)}>
              <i style={{ background: colorOf(slice, slices.indexOf(slice)) }} />
              <span title={slice.label}>{slice.label}</span>
              <strong>{format(slice.value)}</strong>
              <small>{sharePart(total ? (slice.value / total) * 100 : 0)}</small>
            </li>
          ))}
        </ul>
      )}
      <ul className="sr-only">
        {slices.map((slice, i) => (
          <li key={i}>
            {factsText([
              `${slice.label}: ${format(slice.value)}`,
              sharePart(total ? (slice.value / total) * 100 : 0),
              hasReturn &&
                t('openReturn', { change: slice.change == null ? t('unknownLower') : percentChange(slice.change) }),
            ])}
          </li>
        ))}
      </ul>
      {byReturn && (
        <p className="treemap-caption muted" aria-hidden="true">
          {t('returnCaption')}
        </p>
      )}
    </div>
  );
}
