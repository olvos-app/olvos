// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Keyboard and touch share a persistent read-out; selection survives pointer exit without a covering tooltip.
import '../../i18n/text/chart';

import {
  type CSSProperties,
  type FocusEvent as Focusing,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { useChartStyle } from '../../app/chartStyles';
import { LoadState } from '../ui/LoadState';
import { UnknownValue } from '../ui/UnknownValue';
import { ChartStyle } from './ChartStyle';
import { Plot } from './Plot';

/** The smallest bar a finger can hit (WCAG 2.5.8). */
const TARGET = 24;
/** A chart's columns: how wide they are together, and whether each is too narrow to be a target of its own. */
function columns(box: HTMLElement, count: number) {
  const { width } = box.getBoundingClientRect();
  const gap = Number.parseFloat(getComputedStyle(box).columnGap) || 0;
  return { width: Math.floor(width), tiny: width > 0 && (width - gap * (count - 1)) / Math.max(1, count) < TARGET };
}
const isRtl = (element: HTMLElement) => getComputedStyle(element).direction === 'rtl';
/** A key held with one of these belongs to the browser or the assistive technology. */
const modified = (e: KeyboardEvent) => e.altKey || e.ctrlKey || e.metaKey;
const SLIDER_KEY = /^(Arrow|Home$|End$|Page)/;
export type MonthBar = {
  label: string;
  /** Null when unknown. */
  value: number | null;
  tone: 'up' | 'down' | 'plan' | 'past';
};
export type Month = { id: string; short: string; long: string; bars: MonthBar[]; headline?: string };
export function MonthBars({
  months,
  format,
  label: labelProp,
  rest,
  onPin,
  styles = ['columns', 'line', 'area', 'table'],
  loading = false,
  legend,
  signed = false,
}: {
  /** The months are known but their figures are on their way: the chart's frame with empty columns, the same height. */
  loading?: boolean;
  /** The ways it may be drawn. A total that arrives on single days (income paid out) is columns or a table: a line
   * between monthly totals would show money arriving in between. */
  styles?: ('columns' | 'line' | 'area' | 'table')[];
  months: Month[];
  format: (n: number) => string;
  label?: string;
  /** Which bar the read-out shows when nothing is hovered or pinned; the latest with a value by default. */
  rest?: number;
  /** Told the id of the month kept selected, or null when none is. */
  onPin?: (id: string | null) => void;
  /** The colours' key, on the View menu's row. */
  legend?: ReactNode;
  /** Results that can be losses: columns rise above a zero line for a gain and fall below it for a loss. */
  signed?: boolean;
}) {
  const { t } = useTranslation('chart');
  const label = labelProp ?? t('monthlyValues');
  const [style, setStyle] = useChartStyle(`monthly:${label}`, 'columns', styles);
  // The pointer and the keyboard each have their bar, so a mouse leaving never takes the keyboard's away.
  // Bars are held by their month: after a filter the same place may be another month's.
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const idAt = (i: number | null) => (i === null ? null : (months[i]?.id ?? null));
  const placeOf = (id: string | null) => {
    const i = id === null ? -1 : months.findIndex(m => m.id === id);
    return i < 0 ? null : i;
  };
  const setHover = (i: number | null) => setHoverId(idAt(i));
  const setCursor = (i: number | null) => setCursorId(idAt(i));
  const hover = placeOf(hoverId);
  const cursor = placeOf(cursorId);
  const pinned = placeOf(pinnedId);
  const bars = useRef<HTMLDivElement>(null);
  // When the bars are too narrow to tap one by one the chart is one target: a slider for the keyboard and assistive
  // technology, and tapped by where it is touched.
  const [{ width, tiny }, setColumns] = useState({ width: 0, tiny: false });
  const slider = useRef<HTMLInputElement>(null);
  /** Focus is in the read-out or the bars: whatever takes the focused element's place takes the focus too. */
  const inside = useRef(false);
  // The last control with the focus, to tell a control removed from a Tab moving on.
  const focused = useRef<Element | null>(null);
  // Kept as the focus moves, not when the chart draws: a press on Unpin month moves it without a redraw.
  useEffect(() => {
    const moved = (e: FocusEvent) => {
      focused.current = e.target as Element;
    };
    document.addEventListener('focusin', moved);
    return () => document.removeEventListener('focusin', moved);
  }, []);
  const pressed = useRef(false);
  const wasTiny = useRef(tiny);
  const ids = useRef<string[]>([]);
  const pin = useRef<{ id: string | null; tell?: (id: string | null) => void }>({ id: null });
  useLayoutEffect(() => {
    ids.current = months.map(m => m.id);
    pin.current = { id: pinnedId, tell: onPin };
  });
  // The pin goes with the chart, so whatever followed it doesn't stay on its month.
  useEffect(
    () => () => {
      if (pin.current.id !== null) pin.current.tell?.(null);
    },
    [],
  );
  useEffect(() => {
    const box = bars.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      const next = columns(box, months.length);
      if (next.tiny !== wasTiny.current) {
        wasTiny.current = next.tiny;
        setHoverId(null);
        // The bar that has the keyboard keeps it on the other side.
        const held = [...box.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
        if (held >= 0) setCursorId(ids.current[held] ?? null);
        else if (!inside.current) setCursorId(null);
      }
      setColumns(next);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [style, loading, months.length]);
  // Month labels need about 36px each; when the bars are narrower than that, only every nth label is drawn,
  // counted back from the latest month so it always keeps its own.
  const every = width > 0 && months.length > 0 ? Math.max(1, Math.ceil((36 * months.length) / width)) : 1;
  const dense = width > 0 && width / Math.max(1, months.length) < 44;
  /** The bar under a pointer, by where across the chart it is. */
  const at = (e: { clientX: number; currentTarget: HTMLElement }) => {
    const box = e.currentTarget.getBoundingClientRect();
    const across = (isRtl(e.currentTarget) ? box.right - e.clientX : e.clientX - box.left) / box.width;
    return Math.max(0, Math.min(months.length - 1, Math.floor(across * months.length)));
  };
  /** Where a key moves to from bar `i`: the arrows follow the reading direction. Null for any other key. */
  const moved = (e: KeyboardEvent<HTMLElement>, i: number) => {
    if (e.key === 'Home') return 0;
    if (e.key === 'End') return months.length - 1;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return null;
    const step = (e.key === 'ArrowRight') === isRtl(e.currentTarget) ? -1 : 1;
    return Math.max(0, Math.min(months.length - 1, i + step));
  };
  const setPinned = (i: number | null) => {
    setPinnedId(idAt(i));
    onPin?.(idAt(i));
  };
  // A filter that takes the pinned month away takes its pin too.
  const gone = !loading && pinnedId !== null && pinned === null;
  useEffect(() => {
    if (!gone) return;
    setPinnedId(null);
    onPin?.(null);
  }, [gone, onPin]);
  const read = (value: number | null) => (value === null ? t('unknown') : format(value));
  const shown = (value: number | null) => (value === null ? <UnknownValue /> : format(value));
  const max = Math.max(1, ...months.flatMap(m => m.bars.map(b => Math.abs(b.value ?? 0))));
  // Signed with any loss: the track spans the largest gain above zero and the largest loss below it.
  const values = months.flatMap(m => m.bars.map(b => b.value ?? 0));
  const below = signed ? Math.max(0, ...values.map(v => -v)) : 0;
  const span = below ? Math.max(0, ...values) + below : max;
  const zero = below ? (below / span) * 100 : 0;
  const bar = (b: MonthBar) => {
    const className = !b.value ? `${b.tone} zero` : b.tone;
    const height = `${(Math.abs(b.value ?? 0) / span) * 100}%`;
    if (!below) return <span key={b.label} className={className} style={{ height }} />;
    const loss = (b.value ?? 0) < 0;
    return (
      <span key={b.label} className="signed-slot">
        <span
          className={`${className}${loss ? ' below' : ''}`}
          style={loss ? { top: `${100 - zero}%`, height } : { bottom: `${zero}%`, height }}
        />
      </span>
    );
  };
  const help = useId();
  // At rest, the latest month that has something to show, not an empty one.
  const latest = months.map(m => m.bars.some(b => b.value)).lastIndexOf(true);
  const atRest = rest ?? (latest >= 0 ? latest : months.length - 1);
  /** The bar the keyboard and assistive technology are on; the pointer only previews another. */
  const held = Math.min(pinned ?? cursor ?? atRest, months.length - 1);
  const index = Math.min(pinned ?? hover ?? held, months.length - 1);
  const current = months[index];
  /** Move the keyboard to a bar; a pinned one moves along, so what is shown is always what is selected. */
  const choose = (i: number) => {
    setHover(null);
    setCursor(i);
    if (pinned !== null) setPinned(i);
  };
  /** Pin bar `i`, or let the pinned one go where it is. */
  const toggle = (i: number) => {
    setHover(null);
    // Only where focus can take the bar away again: without it, a mouse that let go would leave it lit.
    if (inside.current) setCursor(pinned ?? i);
    setPinned(pinned === null ? i : null);
  };
  const release = () => pinned !== null && toggle(pinned);
  /** The keyboard came in: the read-out follows it, not what the pointer happens to be over. */
  const entered = (e: Focusing<HTMLElement>, i: number) => {
    if (!e.currentTarget.matches(':focus-visible')) return;
    setHover(null);
    setCursor(i);
  };
  // A slider takes a modified arrow from the browser's own shortcuts, and some move on it too. Off for that one key
  // press, it leaves the key alone.
  const aside = useRef<{ slider: HTMLInputElement; timer: number; end: AbortController } | null>(null);
  const comeBack = () => {
    const away = aside.current;
    if (!away) return;
    aside.current = null;
    clearTimeout(away.timer);
    away.end.abort();
    away.slider.disabled = false;
    // Some browsers took the focus with it: back to this very slider, unless another control has it.
    if (inside.current && document.activeElement === document.body) away.slider.focus({ preventScroll: true });
  };
  const stepAside = (control: HTMLInputElement) => {
    const end = new AbortController();
    aside.current = { slider: control, timer: 0, end };
    // Another control got the focus: the wait is over, and with it any claim to the focus.
    const elsewhere = (e: FocusEvent) => {
      if (e.target === control) return;
      if (!control.closest('.month-columns')?.contains(e.target as Node)) {
        inside.current = false;
        setCursor(null);
      }
      comeBack();
    };
    document.addEventListener('focusin', elsewhere, { signal: end.signal });
    control.disabled = true;
    aside.current.timer = window.setTimeout(comeBack);
  };
  useLayoutEffect(
    () => () => {
      clearTimeout(aside.current?.timer);
      aside.current?.end.abort();
      aside.current = null;
    },
    [tiny, style, loading],
  );
  useLayoutEffect(() => {
    if (loading || !bars.current) inside.current = false;
    if (!inside.current || aside.current || document.activeElement !== document.body) return;
    // A Tab moving on passes through the page for a moment; only a control that left the page gives its focus back.
    if (focused.current?.isConnected) return;
    // What had the focus is gone: the bars crossed over, or Unpin month left with its pin.
    (tiny ? slider.current : bars.current?.querySelectorAll('button')[held])?.focus({ preventScroll: true });
  });
  if (loading) {
    return (
      <div className="month-chart" role="status" aria-busy="true" aria-label={label}>
        <div className="chart-head">
          {legend}
          <ChartStyle label={label} value={style} options={styles} onChange={setStyle} />
        </div>
        {style === 'columns' ? (
          <>
            <div className="month-readout" aria-hidden="true">
              <span className="loading-line" />
            </div>
            <div className="month-bars" aria-hidden="true" ref={bars}>
              {months.map((m, i) => (
                <span key={m.id} className="month-bar">
                  <span className="month-track loading-track" />
                  <span className={`month-label${(months.length - 1 - i) % every ? ' month-label-skip' : ''}`}>
                    {m.short}
                  </span>
                </span>
              ))}
            </div>
          </>
        ) : (
          <LoadState kind="chart" label={label} />
        )}
      </div>
    );
  }
  if (!current) return <p className="chart-empty">{t('noMonths')}</p>;
  return (
    <div className="month-chart" onMouseLeave={() => setHover(null)}>
      <div className="chart-head">
        {legend}
        <ChartStyle label={label} value={style} options={styles} onChange={setStyle} />
      </div>
      {style === 'line' || style === 'area' ? (
        <Plot
          label={label}
          interactiveStyle={false}
          representation={style}
          series={[...new Set(months.flatMap(m => m.bars.map(b => b.label)))].map((name, i) => {
            const sample = months.flatMap(m => m.bars).find(b => b.label === name)!;
            const colors = {
              up: 'var(--positive)',
              down: 'var(--negative)',
              plan: 'var(--data)',
              past: 'var(--text-3)',
            };
            return {
              key: String(i),
              label: name,
              color: colors[sample.tone],
              dashed: sample.tone === 'plan',
              values: months.map(m => m.bars.find(b => b.label === name)?.value ?? null),
            };
          })}
          positions={months.map((_, i) => (i + 0.5) / months.length)}
          labels={months.map(m => m.long)}
          dateLabels={months.map(m => m.short)}
          format={format}
          floor={0}
          selection={pinned}
          onPin={i => setPinned(i)}
        />
      ) : style === 'table' ? (
        <div className="table-wrap">
          <table>
            <caption className="sr-only">{label}</caption>
            <thead>
              <tr>
                <th>{t('month')}</th>
                {[...new Set(months.flatMap(m => m.bars.map(b => b.label)))].map(name => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((m, i) => (
                <tr key={m.id}>
                  <th>
                    <button
                      type="button"
                      className="text-button"
                      aria-pressed={pinned === i}
                      onClick={() => setPinned(pinned === i ? null : i)}
                    >
                      {m.long}
                    </button>
                  </th>
                  {[...new Set(months.flatMap(m => m.bars.map(b => b.label)))].map(name => {
                    const bar = m.bars.find(b => b.label === name);
                    return (
                      <td className="num" key={name}>
                        {shown(bar?.value ?? null)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="month-columns"
          onFocus={() => (inside.current = true)}
          onBlur={e => {
            if (!aside.current && !e.currentTarget.contains(e.relatedTarget)) inside.current = false;
          }}
        >
          {/* The slider reads its bar out itself. */}
          <div className="month-readout" id={`${help}-shown`} aria-live={tiny ? 'off' : 'polite'} aria-atomic="true">
            <strong>{current.long}</strong>
            {current.bars.map(b => (
              <span key={b.label}>
                {b.label} <strong className="num">{shown(b.value)}</strong>
              </span>
            ))}
            {!tiny && pinned !== null && (
              <button
                className="text-button"
                onClick={release}
                onKeyDown={e => e.key === 'Escape' && !modified(e) && release()}
              >
                {t('unpinMonth')}
              </button>
            )}
          </div>
          {tiny ? (
            <div
              className="month-bars month-bars-dense month-bars-one"
              role="group"
              aria-label={label}
              ref={bars}
              onPointerMove={e => e.pointerType === 'mouse' && setHover(at(e))}
              onPointerDown={() => (pressed.current = true)}
              onPointerCancel={() => (pressed.current = false)}
              onClick={e => {
                const placed = pressed.current && e.detail > 0;
                pressed.current = false;
                // Activated without a place (assistive technology): what is shown is what is meant.
                if (!placed) {
                  toggle(held);
                  return;
                }
                const i = at(e);
                slider.current?.focus({ preventScroll: true });
                setCursor(null);
                setPinned(pinned === i ? null : i);
              }}
            >
              <input
                ref={slider}
                className="month-slider"
                type="range"
                min={0}
                max={months.length - 1}
                step={1}
                value={held}
                aria-label={label}
                aria-describedby={help}
                aria-valuetext={`${months[held].long}: ${months[held].bars.map(b => `${b.label} ${read(b.value)}`).join(', ')}`}
                onFocus={e => entered(e, held)}
                onChange={e => choose(Number(e.target.value))}
                onBlur={e => {
                  const toPin = (e.relatedTarget as HTMLElement | null)?.classList.contains('month-pin');
                  if (!aside.current && !toPin) setCursor(null);
                }}
                // A key right after one it stepped aside for finds it back at once.
                onKeyUp={comeBack}
                onKeyDown={e => {
                  comeBack();
                  if (modified(e)) {
                    if (SLIDER_KEY.test(e.key)) stepAside(e.currentTarget);
                    return;
                  }
                  const next = moved(e, held);
                  if (e.key === 'Escape') {
                    release();
                  } else if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!e.repeat) toggle(held);
                  } else if (next !== null) {
                    e.preventDefault();
                    choose(next);
                  }
                }}
              />
              {months.map((m, i) => (
                <span key={m.id} className={`month-bar${index === i ? ' active' : ''}`} aria-hidden="true">
                  {m.headline !== undefined && <span className="month-value">{m.headline}</span>}
                  <span
                    className={`month-track${below ? ' signed' : ''}`}
                    style={below ? ({ '--zero': `${zero}%` } as CSSProperties) : undefined}
                  >
                    {m.bars.map(bar)}
                  </span>
                  <span className={`month-label${(months.length - 1 - i) % every ? ' month-label-skip' : ''}`}>
                    {m.short}
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <div
              className={`month-bars${dense ? ' month-bars-dense' : ''}`}
              role="group"
              aria-label={label}
              aria-describedby={help}
              ref={bars}
            >
              {months.map((m, i) => (
                <button
                  type="button"
                  key={m.id}
                  className={`month-bar${index === i ? ' active' : ''}`}
                  aria-pressed={pinned === i}
                  onMouseEnter={() => setHover(i)}
                  onFocus={e => entered(e, i)}
                  onBlur={() => setCursor(null)}
                  onClick={() => setPinned(pinned === i ? null : i)}
                  onKeyDown={e => {
                    if (modified(e)) return;
                    if (e.key === 'Escape') {
                      setPinned(null);
                      return;
                    }
                    setHover(null);
                    setCursor(i);
                    const n = moved(e, i);
                    if (n !== null) {
                      e.preventDefault();
                      choose(n);
                      e.currentTarget.parentElement?.querySelectorAll('button')[n]?.focus();
                    }
                  }}
                >
                  {m.headline !== undefined && <span className="month-value">{m.headline}</span>}
                  <span
                    className={`month-track${below ? ' signed' : ''}`}
                    style={below ? ({ '--zero': `${zero}%` } as CSSProperties) : undefined}
                  >
                    {m.bars.map(bar)}
                  </span>
                  <span className={`month-label${(months.length - 1 - i) % every ? ' month-label-skip' : ''}`}>
                    {m.short}
                  </span>
                  {/* Starts with the visible label so voice control can target it; screen readers hear the rest. */}
                  <span className="sr-only">{`${m.long}: ${m.bars.map(b => `${b.label} ${read(b.value)}`).join(', ')}`}</span>
                </button>
              ))}
            </div>
          )}
          {/* After the slider for the keyboard; drawn beside the read-out. */}
          {tiny && (
            <button
              type="button"
              className="text-button month-pin"
              aria-pressed={pinned !== null}
              aria-describedby={`${help}-shown`}
              // Focus stays on the slider, and with it the bar to pin.
              onMouseDown={e => e.preventDefault()}
              // From the keyboard or assistive technology (no place), the slider's bar; a click, what the pointer shows.
              onClick={e => toggle(e.detail === 0 ? held : index)}
              onBlur={e => e.relatedTarget !== slider.current && setCursor(null)}
              onKeyDown={e => e.key === 'Escape' && !modified(e) && release()}
            >
              {t('pin')}
            </button>
          )}
        </div>
      )}
      <p className="sr-only" id={help}>
        {t('monthHelp')}
      </p>
    </div>
  );
}
