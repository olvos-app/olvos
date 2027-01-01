// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// UI primitives every page shares.
import * as Popover from '@radix-ui/react-popover';
import type { TFunction } from 'i18next';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Info,
  Minus,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import {
  Fragment,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import type { ReadFailure } from '../../lib/api';
import { PHONE_BAR } from '../../lib/breakpoints';
import { dialogStep } from '../../lib/dialogsteps';
import { figureChunks } from '../../lib/figurebreaks.mjs';
import { reducedMotion } from '../../lib/motion';
import { formatPercent } from '../../lib/numbers.mjs';
import { currentOpener } from '../../lib/opener';
import { AskAbout } from '../shell/AskAbout';
import { Button } from './primitives/button';
import { useRepeatsPageName } from './SectionHeading';
import { SelectField } from './SelectField';

export type Surface = 'hero' | 'insight' | 'working' | 'setting';

export function Card({
  title,
  subtitle,
  action,
  children,
  footer,
  className = '',
  bodyClass = 'card-body',
  notes = [],
  surface,
}: {
  /** What the card is for, which sets how much it stands out (docs/design-guidelines.md, Surfaces): the page's answer
   *  (`hero`, one per page), an explanation (`insight`), a list to work in (`working`) or settings and assumptions
   *  (`setting`). Without it the card keeps the plain look. */
  surface?: Surface;
  /** Caveats about the figures. They sit behind an info icon by the title, not as loose text under the card. */
  notes?: (ReactNode | false | null | undefined)[];
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  const { t } = useTranslation();
  // On a page that already shows this name above the card, the heading stays for screen readers only.
  const repeats = useRepeatsPageName(title);
  return (
    <section className={`card${surface ? ` surface-${surface}` : ''} ${className}`}>
      {(title || action) && (
        <div className="card-head">
          <div>
            {title && (
              <div className="card-title">
                <h2 className={repeats ? 'sr-only' : undefined}>{title}</h2>
                {/* Beside the heading, not inside it: the heading's name stays the title alone. */}
                {notes.some(Boolean) && (
                  <InfoTip label={typeof title === 'string' ? t('ui.figuresOf', { title }) : t('ui.theseFigures')}>
                    <ul className="card-notes">
                      {notes.filter(Boolean).map((note, i) => (
                        <li key={i}>{note}</li>
                      ))}
                    </ul>
                  </InfoTip>
                )}
                {typeof title === 'string' && <AskAbout title={title} />}
              </div>
            )}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
      {footer && <div className="card-foot">{footer}</div>}
    </section>
  );
}

/** Small “i” that explains a number in plain language. Opens on click or keyboard. */
export function InfoTip({
  label,
  children,
  worded = false,
}: {
  label: string;
  children: ReactNode;
  /** The name itself opens the tip, dotted under, in place of an icon beside it: for a grid of many figures. */
  worded?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Popover.Root>
      <Popover.Trigger
        className={worded ? 'info-word' : 'info-tip'}
        aria-label={t('ui.whatIs', { label })}
        onClick={e => e.stopPropagation()}
      >
        {worded ? label : <Info size={13} />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="info-pop" side="top" sideOffset={6} collisionPadding={12}>
          <strong>{label}</strong>
          <p>{children}</p>
          <Popover.Arrow className="info-arrow" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A change shown as a chip under a figure: which way it went, in words, and whether that's good news. */
export type StatTrend = { text: string; direction: 'up' | 'down' | 'flat'; good?: boolean };

/** Animates a value only on changes after the first render, so a page opens complete; `key` restarts it. */
export function useChange(value: unknown) {
  const [previous, setPrevious] = useState(value);
  const [changes, setChanges] = useState(0);
  if (!Object.is(previous, value)) {
    setPrevious(value);
    // A figure arriving where a dash or an ellipsis waited is the page finishing, not the figure moving.
    if (previous !== '—' && previous !== '…') setChanges(changes + 1);
  }
  return { key: changes, className: changes ? 'value-in' : '' };
}

export function Stat({
  label,
  value,
  hint,
  icon,
  onClick,
  tone,
  info,
  trend: given,
  visual,
  explain,
  className,
}: {
  /** A look of its own beside the plain stat, e.g. the page's answer on a filled panel. */
  className?: string;
  /** Pressing the figure opens what it is made of; `label` is heard after the figure. Not with `onClick`, which makes
   * the whole stat a button. */
  explain?: { label: string; onOpen: () => void };
  /** A small drawing of the figure (a ring, a meter, a line), beside the number. */
  visual?: ReactNode;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  tone?: 'positive' | 'negative';
  info?: ReactNode;
  /** `reading`: its line is held until it is known. */
  trend?: StatTrend | 'reading' | null;
}) {
  const reading = given === 'reading';
  const trend = given === 'reading' ? null : given;
  const TrendIcon = trend?.direction === 'up' ? ArrowUpRight : trend?.direction === 'down' ? ArrowDownRight : Minus;
  const change = useChange(typeof value === 'string' || typeof value === 'number' ? value : null);
  const figure = useRef<HTMLElement>(null);
  const words = typeof value === 'string' && /\p{L}{3,}/u.test(value);
  useFitWidth(figure, words);
  // Too wide for its tile even at its smallest, an amount takes two lines: only ever after a digit group.
  const shown =
    typeof value === 'string' && !words
      ? figureChunks(value).map((chunk, index) => (
          <Fragment key={index}>
            {index > 0 && <wbr />}
            {chunk}
          </Fragment>
        ))
      : value;
  const content = (
    <>
      <span>
        {icon && (
          <span className="stat-icon" aria-hidden>
            {icon}
          </span>
        )}
        {label}
        {info && <InfoTip label={label}>{info}</InfoTip>}
      </span>
      {/* Words may wrap; amounts shrink first, then wrap only between digit groups. */}
      <strong ref={figure} className={[tone, words ? 'words' : ''].filter(Boolean).join(' ') || undefined}>
        {explain && !onClick ? (
          <button type="button" className="figure-explain" aria-haspopup="dialog" onClick={explain.onOpen}>
            <span className={change.className || undefined} key={change.key}>
              {shown}
            </span>
            {/* Heard after the figure, so its name keeps the amount: "€1,200, what makes up Money out". */}
            <span className="sr-only">, {explain.label}</span>
          </button>
        ) : (
          <span className={change.className || undefined} key={change.key}>
            {shown}
          </span>
        )}
      </strong>
      {hint && <small>{hint}</small>}
      {reading && (
        <span className="stat-trend held-shape" aria-busy="true">
          …
        </span>
      )}
      {trend && (
        <span
          className={`stat-trend${trend.good === undefined || trend.direction === 'flat' ? '' : trend.good ? ' good' : ' bad'}`}
        >
          <TrendIcon size={13} aria-hidden />
          {trend.text}
        </span>
      )}
      {visual && <span className="stat-visual">{visual}</span>}
    </>
  );
  const classes = className ? `stat ${className}` : 'stat';
  return onClick ? (
    <button className={classes} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={classes}>{content}</div>
  );
}

/**
 * An amount stays on one line, so a wide one in a narrow tile (Extra large text, four tiles to a row) shrinks until it
 * fits rather than losing its last digits; never below 60% of its size, and past that it wraps whole after its
 * digit groups (figureChunks). Measured before the screen is drawn, and again when the width, the figure, the font or the text size changes.
 */
function useFitWidth(ref: RefObject<HTMLElement | null>, off: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || off) return;
    const fit = () => {
      el.style.fontSize = '';
      el.classList.remove('wraps');
      if (el.scrollWidth <= el.clientWidth + 1 || !el.clientWidth) return;
      const size = parseFloat(getComputedStyle(el).fontSize);
      const scale = Math.max(0.6, el.clientWidth / el.scrollWidth);
      el.style.fontSize = `${Math.floor(size * scale * 2) / 2}px`;
      if (el.scrollWidth > el.clientWidth + 1) el.classList.add('wraps');
    };
    fit();
    // Only a new width needs a new size: the smaller figure's own change of height is no reason to measure again.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    const changes = new MutationObserver(fit);
    changes.observe(el, { childList: true, subtree: true, characterData: true });
    // A new font or text size changes the figure's width without changing its tile's: the root says so.
    const look = new MutationObserver(fit);
    look.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-text-size', 'data-text-beyond', 'data-font', 'data-density', 'style'],
    });
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      observer.disconnect();
      changes.disconnect();
      look.disconnect();
    };
  }, [ref, off]);
}

/**
 * Pending money beside a figure, signed (a pending refund is less), or unknown without an exchange rate; nothing when
 * there is none.
 */
export function PendingNote({ value, format }: { value?: number | null; format: (n: number) => string }) {
  const { t } = useTranslation();
  // None, or an answer from before pending was reported: nothing to add.
  if (value === 0 || value === undefined) return null;
  return (
    <>
      {value === null
        ? t('pending.unknown')
        : value > 0
          ? t('pending.plus', { amount: format(value) })
          : t('pending.less', { amount: format(-value) })}
    </>
  );
}

/** Pending money in and out of a period, in a few words, or null when there is none; an unknown amount says so. */
export function pendingFlowText(
  t: TFunction<'common'>,
  pending: { income: number | null; spending: number | null } | undefined,
  format: (n: number) => string,
) {
  if (!pending) return null; // an answer from before pending was reported
  const shown = (n: number | null) => (n === null ? t('pending.amountUnknown') : format(n));
  if (pending.income !== 0 && pending.spending !== 0) {
    return t('pending.flow', { in: shown(pending.income), out: shown(pending.spending) });
  }
  if (pending.income !== 0) return t('pending.flowIn', { amount: shown(pending.income) });
  if (pending.spending !== 0) return t('pending.flowOut', { amount: shown(pending.spending) });
  return null;
}

/** Pending money in and out of a period, beside its figures. */
export function PendingFlow({
  pending,
  format,
}: {
  pending?: { income: number | null; spending: number | null };
  format: (n: number) => string;
}) {
  const { t } = useTranslation();
  const text = pendingFlowText(t, pending, format);
  return text ? <p className="pending-note">{text}</p> : null;
}

/** "Deleted X." with a way back: `onUndo` puts it back; it says why if that fails. */
export function UndoNotice({
  name,
  onUndo,
  onDone,
}: {
  name: string;
  onUndo: () => Promise<unknown>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <p className="notice info" role="status">
      <span>
        {t('undo.deleted', { name })}
        {error ? ` ${error}` : ''}
      </span>
      {!error && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onUndo()
              .then(onDone)
              .catch(e => setError(e instanceof Error ? e.message : ''))
              .finally(() => setBusy(false));
          }}
        >
          <Undo2 size={13} /> {t('undo.button')}
        </button>
      )}
    </p>
  );
}

/** A signed percentage in the reader's format: +3.2%, −0.4%, 0.0%. */
export const signedPercent = (percent: number, digits = 1) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'percent',
    signDisplay: 'exceptZero',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(percent / 100);

/** A gain or loss as a tinted chip ("+€120.40 (+3.2%)"); unknown is a dash, never zero. Tone follows the amount. */
export function ChangeChip({
  value = null,
  percent = null,
  format,
  digits = 1,
}: {
  value?: number | null;
  percent?: number | null;
  format?: (n: number) => string;
  digits?: number;
}) {
  const hasValue = value !== null && Number.isFinite(value) && !!format;
  const hasPercent = percent !== null && Number.isFinite(percent);
  if (!hasValue && !hasPercent) return <span className="change-chip flat">—</span>;
  const basis = hasValue ? value : percent!;
  const tone = Math.abs(basis) < (hasValue ? 0.005 : 0.05) ? 'flat' : basis > 0 ? 'up' : 'down';
  return (
    <span className={`change-chip ${tone}`}>
      {hasValue && format(value)}
      {hasValue && hasPercent ? ` (${signedPercent(percent!, digits)})` : hasPercent && signedPercent(percent!, digits)}
    </span>
  );
}

/** A signed change with arrow, coloured by direction. */
export function Delta({
  value,
  format,
  percent,
  amount = false,
}: {
  value: number | null;
  format: (n: number) => string;
  percent?: number | null;
  /** The percentage is a total's change, hidden like an amount, not performance. */
  amount?: boolean;
}) {
  const { share } = usePreferences();
  const change = useChange(`${value}:${percent ?? ''}`);
  if (value === null) return <span className="delta flat">—</span>;
  const tone = Math.abs(value) < 0.005 ? 'flat' : value > 0 ? 'up' : 'down';
  const Icon = value > 0 ? TrendingUp : TrendingDown;
  return (
    <span className={`delta ${tone} ${change.className}`.trim()} key={change.key}>
      {tone !== 'flat' && <Icon size={14} />}
      {format(value)}
      {percent != null && Number.isFinite(percent) && (
        <span> ({amount ? share(percent, 1, { sign: true }) : formatPercent(percent, 1, { sign: true })})</span>
      )}
    </span>
  );
}

/**
 * A read that failed: said as such (never shown as empty or zero), with a way to try again. `failed` may say why
 * instead: what is saved can't be read, which trying again doesn't change.
 */
export function ReadFailed({ what, failed, onRetry }: { what: string; failed?: ReadFailure; onRetry: () => void }) {
  const { t } = useTranslation();
  if (typeof failed === 'string' && failed) {
    return (
      <p className="read-failed" role="alert">
        {failed}
      </p>
    );
  }
  return (
    <p className="read-failed" role="alert">
      {t('errors.notLoaded', { what })}{' '}
      <button type="button" className="text-button" onClick={onRetry}>
        {t('errors.tryAgain')}
      </button>
    </p>
  );
}

export function Empty({
  icon,
  title,
  children,
  actions,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      {icon}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

const ALL = '__all__';

/**
 * One sliding highlight under a `.segmented` group's pressed button, tracking resizes and font loading. Decorative:
 * the buttons keep `aria-pressed`, and CSS stops the slide under reduced motion.
 */
function useSlidingThumb(ref: RefObject<HTMLDivElement | null>, value: unknown, drawn = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>(':scope > button[aria-pressed="true"]');
      el.style.setProperty('--thumb-x', `${on?.offsetLeft ?? 0}px`);
      el.style.setProperty('--thumb-y', `${on?.offsetTop ?? 0}px`);
      el.style.setProperty('--thumb-w', `${on?.offsetWidth ?? 0}px`);
      el.style.setProperty('--thumb-h', `${on?.offsetHeight ?? 0}px`);
      // Choices on more than one line (Settings lets them wrap): a pill's ends would cut into the corners.
      const all = el.querySelectorAll<HTMLElement>(':scope > button');
      el.classList.toggle('wrapped', all.length > 1 && all[all.length - 1]!.offsetTop > all[0]!.offsetTop);
    };
    place();
    // The first placement shouldn't animate in from the left edge.
    const ready = requestAnimationFrame(() => el.classList.add('thumb-ready'));
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(ready);
      observer.disconnect();
    };
  }, [ref, value, drawn]);
}

/** One choice as a row of buttons; above `collapseAfter` options a dropdown, so it never overflows a phone. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  collapseAfter,
  mobileSelect,
  shortcuts,
  quiet = false,
}: {
  label: string;
  value: T;
  /** `count`: how many things a choice holds, shown small beside its name (for the eye; the name stays the name). */
  options: { value: T; label: ReactNode; count?: number }[];
  onChange: (value: T) => void;
  collapseAfter?: number;
  /** On a phone, one labelled chooser instead of the buttons. On by itself from four choices: a row that long would
   *  run off the screen or shrink each choice below a finger's width. */
  mobileSelect?: boolean;
  /** A chart's range on a phone: these choices stay buttons, the chosen one stays in sight, and every choice is in
   *  More. */
  shortcuts?: T[];
  /** A chart's range: a supporting control, drawn without the enclosure so it doesn't read as the page's navigation. */
  quiet?: boolean;
}) {
  const { t } = useTranslation();
  const group = useRef<HTMLDivElement>(null);
  // As a dropdown there is no row to measure: it is placed once the buttons are drawn.
  const collapsed = collapseAfter !== undefined && options.length > collapseAfter;
  useSlidingThumb(group, value, !collapsed);
  const short = Boolean(shortcuts && options.length > shortcuts.length);
  const chooser = !short && (mobileSelect ?? (!quiet && options.length >= 4));
  // Where the choices scroll sideways (a phone), the chosen one is brought into sight, without moving the page.
  useEffect(() => {
    const chosen = group.current?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    // The row that scrolls is the group itself or the strip it sits in.
    const row = [group.current, group.current?.parentElement].find(el => el && el.scrollWidth > el.clientWidth + 1);
    if (!row || !chosen) return;
    const offset = chosen.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    row.scrollTo({ left: offset - (row.clientWidth - chosen.offsetWidth) / 2, behavior: 'instant' });
  }, [value]);
  const dropdown = () => (
    // The dropdown can't hold an empty value (used for "All …"), so it gets a stand-in key.
    <SelectField
      label={label}
      value={value || ALL}
      onChange={v => onChange((v === ALL ? '' : v) as T)}
      options={options.map(o => ({
        value: o.value || ALL,
        label: typeof o.label === 'string' ? o.label : String(o.value),
      }))}
    />
  );
  if (collapsed) return dropdown();
  const buttons = (
    <div
      className={`segmented has-thumb${quiet ? ' quiet' : ''}${short ? ' has-shortcuts' : ''}${chooser ? ' choice-buttons' : ''}`}
      role="group"
      aria-label={label}
      ref={group}
    >
      {options.map(o => (
        // A choice, never a submit: segmented controls sit inside forms too.
        <button
          type="button"
          key={o.value}
          aria-pressed={o.value === value}
          // Past the shortcuts, a choice is in More on a phone, which then names it.
          data-more={short && !shortcuts!.includes(o.value) ? '' : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count !== undefined && (
            <span className="seg-count num" aria-hidden>
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
  if (short) {
    return (
      <>
        {buttons}
        <div className={`range-more${shortcuts!.includes(value) ? '' : ' chosen'}`}>
          {/* Says More while a shortcut is chosen, and the range itself when it was picked here. */}
          <SelectField
            label={t('shell.moreRanges', { what: label })}
            value={shortcuts!.includes(value) ? '' : value}
            placeholder={t('shell.more')}
            onChange={v => onChange(v as T)}
            options={options.map(o => ({
              value: o.value,
              label: typeof o.label === 'string' ? o.label : String(o.value),
            }))}
          />
        </div>
      </>
    );
  }
  if (!chooser) return buttons;
  // The chooser sits beside the buttons, not around them, so a layout that places the buttons still finds them.
  return (
    <>
      {buttons}
      <div className="choice-select">{dropdown()}</div>
    </>
  );
}

export type Sort<K extends string> = { key: K; dir: 'asc' | 'desc' };

export function SortHeader<K extends string>({
  label,
  column,
  sort,
  onSort,
  align,
  className = '',
}: {
  label: string;
  column: K;
  sort: Sort<K>;
  onSort: (sort: Sort<K>) => void;
  align?: 'right';
  className?: string;
}) {
  const active = sort.key === column;
  return (
    <th
      className={[align, className].filter(Boolean).join(' ') || undefined}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button onClick={() => onSort({ key: column, dir: active && sort.dir === 'desc' ? 'asc' : 'desc' })}>
        {label}
        {active && (sort.dir === 'desc' ? <ChevronDown size={13} /> : <ChevronUp size={13} />)}
      </button>
    </th>
  );
}

/** How far down a sheet is pulled before letting go closes it. */
const SHEET_PULL = 100;

/**
 * Modal dialog: Escape closes, focus stays inside and returns to the opener.
 * Rendered as a fixed layer (not <dialog>) so Radix popovers inside stay on top.
 */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
  guard = false,
  saved = 0,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /**
   * A form whose typing would be lost: once something is typed, Escape, Back, a tap outside, the close button or a
   * pull ask first, inside the dialog, rather than closing. Saving closes through the form itself.
   */
  guard?: boolean;
  /**
   * For a guarded form that stays open after saving (a list with its own add form): raise this number when the form
   * has been saved or put back, and the fields as they are then count as nothing typed.
   */
  saved?: number;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const [typed, setTyped] = useState(false);
  const [asking, setAsking] = useState(false);
  // The form's values on opening, to tell whether anything changed.
  const opening = useRef<string | null>(null);
  // Whether the person has pressed or typed in the form yet. Until then a value that changes is the form filling in
  // its own defaults (an account chosen once the list loads), so the baseline is taken again at the first touch.
  const touched = useRef(false);
  const touch = (key?: string) => {
    if (!guard || touched.current || key === 'Escape') return;
    touched.current = true;
    opening.current = fields();
  };
  const resume = useRef<HTMLElement | null>(null);
  const fields = () =>
    JSON.stringify(
      [...(ref.current?.querySelectorAll<HTMLElement>('input, select, textarea, .select-trigger') ?? [])].map(el =>
        el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
          ? el.checked
          : el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement
            ? el.value
            : (el.dataset.value ?? el.textContent),
      ),
    );
  // Taken when guarding starts (a dialog can become a form, as adding an account does after its type is chosen).
  useEffect(() => {
    if (!guard) return;
    touched.current = false;
    const timer = window.setTimeout(() => (opening.current = fields()), 0);
    return () => clearTimeout(timer);
  }, [guard]);
  // As the saved form lands (not a moment later), so Escape right after a save closes without asking.
  const savedBefore = useRef(saved);
  useLayoutEffect(() => {
    if (savedBefore.current === saved) return;
    savedBefore.current = saved;
    setTyped(false);
    touched.current = false;
    opening.current = fields();
  }, [saved]);
  // A phone sheet leaves the way it came (down), then closes; under reduced motion, or a dialog without that motion,
  // it closes at once. Asked again meanwhile, nothing more happens.
  const [leaving, setLeaving] = useState(false);
  const leave = () => {
    const sheet = ref.current;
    const moves = sheet && getComputedStyle(sheet).animationName === 'sheet-up';
    if (!moves || reducedMotion()) return onClose();
    setLeaving(true);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sheet.removeEventListener('animationend', ended);
      onClose();
    };
    // Its own motion only: a figure animating inside it ends too, and mustn't close it.
    const ended = (event: AnimationEvent) => event.target === sheet && finish();
    sheet.addEventListener('animationend', ended);
    window.setTimeout(finish, 260);
  };
  // Every way of closing comes here; while the question shows, only Discard throws the typing away.
  const requestClose = () => {
    if (asking || leaving) return;
    const changed = typed || (touched.current && opening.current !== null && opening.current !== fields());
    if (guard && changed) {
      // Back to where the typing was, once the question is answered with Keep editing.
      resume.current = ref.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
      setAsking(true);
    } else {
      leave();
    }
  };
  const close = useRef(requestClose);
  // Kept current as each render lands (not a moment later), so Escape right after a save sees the saved form.
  useLayoutEffect(() => {
    close.current = requestClose;
  });
  useEffect(() => {
    const opener = currentOpener();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // The page and any dialog beneath this one are out of reach (inert): Tab, a screen reader and a pointer stay here.
    // Popovers opened from inside it are portalled beside it, after it, and stay reachable.
    const backdrop = ref.current?.parentElement;
    const behind = [
      document.getElementById('root'),
      ...document.querySelectorAll<HTMLElement>('.dialog-backdrop'),
    ].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== backdrop && !el.inert);
    for (const el of behind) el.inert = true;
    // Back closes the dialog as its Cancel does, before it changes the page (dialogsteps.ts).
    const release = dialogStep(() => close.current());
    const timer = window.setTimeout(() => {
      // Never take focus from a field that autoFocus or the person already chose.
      if (ref.current?.contains(document.activeElement)) return;
      // On a touch screen a text field would bring the keyboard up over the sheet before anything is read: the
      // dialog itself takes focus there, and a field waits for a tap.
      const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
      const target = touch
        ? null
        : ref.current?.querySelector<HTMLElement>(
            'input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(.dialog-close):not(:disabled)',
          );
      (target ?? ref.current)?.focus();
    }, 0);
    function keydown(event: KeyboardEvent) {
      // Nested tasks close one layer at a time; popovers get first refusal on Escape.
      if (
        event.defaultPrevented ||
        [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].at(-1) !== ref.current
      ) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      }
      if (event.key !== 'Tab' || !ref.current) return;
      const focusable = [
        ...ref.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select,textarea,a[href],[tabindex="0"]',
        ),
      ].filter(el => el.getClientRects().length && !el.closest('[inert]'));
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener('keydown', keydown);
    return () => {
      release();
      clearTimeout(timer);
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', keydown);
      for (const el of behind) el.inert = false;
      opener?.focus();
      // Giving the scrolling back can bring back a scrollbar and narrow the page across a width edge, which hides or
      // shows the opener a moment later; if it couldn't take the focus yet, it takes it once the page has settled. Only
      // focus left on the page itself counts as lost: focus anywhere else is where the person put it, and stays.
      if (opener && document.activeElement !== opener) {
        requestAnimationFrame(() => {
          const lost = !document.activeElement || document.activeElement === document.body;
          if (lost && opener.isConnected) opener.focus();
        });
      }
    };
  }, []);
  // What a save refused is said in view, wherever the form is scrolled to.
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet) return;
    const watch = new MutationObserver(changes => {
      for (const node of changes.flatMap(change => [...change.addedNodes])) {
        if (!(node instanceof HTMLElement)) continue;
        const alert = node.matches('[role="alert"]') ? node : node.querySelector('[role="alert"]');
        if (alert) return alert.scrollIntoView({ block: 'nearest' });
      }
    });
    watch.observe(sheet, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);
  // While Discard what you typed? is asked, it is all there is: the form under it can't be reached until it's answered.
  const discard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = ref.current;
    if (!asking || !sheet) return;
    const rest = [...sheet.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== discard.current && !el.inert,
    );
    for (const el of rest) el.inert = true;
    return () => {
      for (const el of rest) el.inert = false;
    };
  }, [asking]);
  // On a phone the sheet closes when pulled down by its heading (not the close button), so its content is unaffected.
  const pull = useRef<{ from: number; pointer: number } | null>(null);
  const pulling = {
    onPointerDown(event: ReactPointerEvent<HTMLElement>) {
      if (event.pointerType !== 'touch' || !window.matchMedia(PHONE_BAR).matches) return;
      if ((event.target as Element).closest('button')) return;
      pull.current = { from: event.clientY, pointer: event.pointerId };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // A pointer that can't be captured still sends its moves to the heading while it stays on it.
      }
    },
    onPointerMove(event: ReactPointerEvent<HTMLElement>) {
      if (pull.current?.pointer !== event.pointerId || !ref.current) return;
      ref.current.style.transition = 'none';
      ref.current.style.transform = `translateY(${Math.max(0, event.clientY - pull.current.from)}px)`;
    },
    onPointerUp(event: ReactPointerEvent<HTMLElement>) {
      if (pull.current?.pointer !== event.pointerId || !ref.current) return;
      const pulled = event.clientY - pull.current.from;
      pull.current = null;
      const sheet = ref.current;
      const settle = () => {
        sheet.style.transition = '';
        sheet.style.transform = '';
        sheet.style.removeProperty('--pulled');
      };
      if (pulled <= SHEET_PULL) return settle();
      // It leaves from where the finger let go, on down; a sheet that declines to close (something is still being
      // saved, or it asks first) goes back to its place.
      sheet.style.setProperty('--pulled', `${pulled}px`);
      requestClose();
      requestAnimationFrame(() => {
        if (!sheet.closest('[data-leaving]')) settle();
      });
    },
    onPointerCancel() {
      pull.current = null;
      if (ref.current) ref.current.style.transform = '';
    },
  };
  // Portalled to the body: a card's blur, transform or overflow would trap a fixed dialog inside it.
  return createPortal(
    <div
      className="dialog-backdrop"
      data-leaving={leaving ? '' : undefined}
      onMouseDown={event => event.target === event.currentTarget && requestClose()}
    >
      <section
        ref={ref}
        tabIndex={-1}
        className={`dialog${wide ? ' wide-dialog' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-guarded={guard || undefined}
        onPointerDownCapture={guard ? () => touch() : undefined}
        onKeyDownCapture={guard ? event => touch(event.key) : undefined}
        onInput={guard ? () => setTyped(true) : undefined}
        onChange={guard ? () => setTyped(true) : undefined}
      >
        <header className="dialog-heading" {...pulling}>
          <h2 id={titleId}>{title}</h2>
          <button className="dialog-close" aria-label={t('ui.closeDialog')} onClick={requestClose}>
            <X size={19} />
          </button>
        </header>
        {children}
        {asking && (
          <div ref={discard} className="dialog-discard" role="alertdialog" aria-label={t('ui.discardTitle')}>
            <p>{t('ui.discardTitle')}</p>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => {
                setAsking(false);
                const back = resume.current?.isConnected ? resume.current : ref.current;
                window.setTimeout(() => back?.focus(), 0);
              }}
            >
              {t('ui.keepEditing')}
            </Button>
            <Button variant="danger" onClick={onClose}>
              {t('ui.discard')}
            </Button>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}

/**
 * A bar's width: nothing for zero, never too thin to see for any other amount, and nothing while amounts are hidden,
 * since a length gives the size away. `performance`: a return or a published share, not your money, so it stays drawn.
 */
export function useBarWidth({ performance = false } = {}) {
  const hidden = usePreferences().hidden && !performance;
  return (value: number, max: number) =>
    hidden || !(max > 0) || !(Math.abs(value) > 0)
      ? '0px'
      : `max(6px, ${Math.min(100, (Math.abs(value) / max) * 100)}%)`;
}

export function Bar({
  value,
  max,
  color,
  performance,
}: {
  value: number;
  max: number;
  color?: string;
  performance?: boolean;
}) {
  const barWidth = useBarWidth({ performance });
  return (
    <span className="bar">
      <i style={{ width: barWidth(value, max), background: color }} />
    </span>
  );
}

/** An on/off control with a visible state, named for screen readers. Shared by Settings and the rule editor. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch"
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}
