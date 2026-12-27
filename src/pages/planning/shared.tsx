// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What the planning calculators share: the number field, the form beside the answers, and their return cases.
import '../../i18n/text/planning';

import type { TFunction } from 'i18next';
import {
  Children,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import type { PlanFieldKey, PlanValues, Waiting } from '../../app/usePlanning';
import { SignButton } from '../../components/ui/SignButton';
import { amountText, decimalText, editableText } from '../../lib/numbers.mjs';

/**
 * A number field; empty counts as 0 while typing. A number outside `min`/`max` is shown as not accepted and isn't
 * used, rather than quietly clamped.
 */
export function Field({
  label,
  value,
  onChange,
  suffix,
  hint,
  plain = false,
  min = 0,
  max,
  onRejected,
  onShown,
  unset = false,
}: {
  /** Told when the field is on the page (and returns what to do when it leaves), so a count covers only shown fields. */
  onShown?: () => () => void;
  /** Nothing known to fill it with yet: it shows empty (and counts as 0) until something is typed. */
  unset?: boolean;
  /** Told when the field starts or stops holding a number it doesn't take. */
  onRejected?: (rejected: boolean) => void;
  /** The lowest value that means something here: 0 for amounts and ages, below 0 for a return that can be a loss. */
  min?: number;
  /** The highest value taken, where one exists (a share above 100% is a typo). */
  max?: number;
  label: ReactNode;
  value: number;
  onChange: (n: number) => void;
  suffix?: string;
  hint?: ReactNode;
  /** Not an amount (an age, a rate, a number of years): it stays readable while amounts are hidden. */
  plain?: boolean;
}) {
  const { t } = useTranslation('planning');
  // In the region's decimal mark and without grouping, so editing it reads back the same number.
  const shown = (n: number) => (unset && n === 0 ? '' : editableText(n));
  const [text, setText] = useState(shown(value));
  // A number kept from before the limits (or from another device) is checked like a typed one.
  const check = (n: number) => (n < min ? 'low' : max !== undefined && n > max ? 'high' : null);
  const [off, setOff] = useState<'low' | 'high' | 'invalid' | null>(() => check(value));
  const limit = (n: number) => new Intl.NumberFormat(appLocale()).format(n);
  const input = useRef<HTMLInputElement>(null);
  // Money is read in the region's format; a rate, an age or a count keeps a lone mark as its decimal.
  const read = plain ? decimalText : amountText;
  // A field that goes (another tool) takes its rejection with it: it comes back showing the last number taken.
  useEffect(() => () => onRejected?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onShown?.(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const follow = () => {
    setText(shown(value));
    setOff(check(value));
    onRejected?.(false);
  };
  // A value set from outside (Reset, another tool, a default that arrives late) replaces what was typed and its
  // rejection, but never while the person is in the field: it would land mid-typing and mix with their digits. It
  // follows when they leave, unless what they left there is a number the field doesn't take, which stays to be fixed.
  // Knowing later that there is nothing to fill it from empties it too. A layout effect, so the field can't be entered
  // between this check and the new text.
  useLayoutEffect(() => {
    const emptied = (text === '') !== (shown(value) === '');
    if (document.activeElement !== input.current && (Number(read(text)) !== value || emptied)) follow();
  }, [value, unset]); // eslint-disable-line react-hooks/exhaustive-deps
  const labelId = useId();
  const type = (typed: string) => {
    setText(typed);
    const n = Number(read(typed));
    // Text that isn't a number is kept to be fixed, never read as the last number taken.
    const now = Number.isFinite(n) ? check(n) : 'invalid';
    setOff(now);
    onRejected?.(now !== null);
    if (!now) onChange(n);
  };
  return (
    <label className="plan-field">
      {/* Named by its own words alone: the sign button inside the label is no part of the field's name. */}
      {min < 0 ? <span id={labelId}>{label}</span> : label}
      <span className={`plan-input${plain ? ' plain' : ''}`}>
        <input
          ref={input}
          inputMode="decimal"
          value={text}
          onBlur={() => {
            if (!off && Number(read(text)) !== value) follow();
          }}
          aria-invalid={off ? true : undefined}
          aria-labelledby={min < 0 ? labelId : undefined}
          onChange={e => type(e.target.value)}
        />
        {suffix && <span>{suffix}</span>}
        {min < 0 && <SignButton value={text} onChange={type} />}
      </span>
      {off ? (
        <small className="field-error">
          {off === 'invalid'
            ? t('notNumber')
            : off === 'low'
              ? t('belowMin', { min: limit(min) })
              : t('aboveMax', { max: limit(max ?? 0) })}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  );
}

/** Below this page width the form can't sit beside the answers (pages/planning.css). */
const NARROW = 700;

/** Opened once, the folded inputs stay open across the calculators for this visit (memory only, never stored). */
let inputsOpen = false;

/** How many numbers were typed in, and the way back to the ones from your accounts: shown beside closed inputs. */
export const PlanChanges = createContext<{ count: number; reset: ReactNode }>({ count: 0, reset: null });

/** A tool: its form beside the answers when the page is wide enough. Narrower, the first answers lead, then the inputs
 * folded under Assumptions with the values that drive the result in sight, then the chart and the rest. The order on
 * the page is the order in the document, so the keyboard follows it. */
export function Layout({ form, summary, children }: { form: ReactNode; summary: string[]; children: ReactNode }) {
  const { t } = useTranslation('planning');
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= NARROW);
  const [open, setOpen] = useState(inputsOpen);
  const changes = useContext(PlanChanges);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setNarrow(el.clientWidth <= NARROW);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  if (!narrow) {
    return (
      <div className="plan-tool" ref={box}>
        <div className="plan-layout">
          <section className="card plan-form">{form}</section>
          <div className="stack">{children}</div>
        </div>
      </div>
    );
  }
  const [first, ...rest] = Children.toArray(children);
  return (
    <div className="plan-tool" ref={box}>
      <div className="stack">
        {first}
        <details
          className="card plan-form plan-inputs"
          open={open}
          onToggle={e => {
            inputsOpen = e.currentTarget.open;
            setOpen(inputsOpen);
          }}
        >
          <summary>
            <strong>{t('assumptions')}</strong>
            <span className="assumption-chips">
              {summary.map(value => (
                <span className="chip" key={value}>
                  {value}
                </span>
              ))}
            </span>
          </summary>
          {form}
        </details>
        {/* With the inputs closed on a phone, typed numbers still say so, with the way back in reach. */}
        {!open && changes.count > 0 && (
          <div className="plan-changed">
            <span className="muted">{t('changed', { count: changes.count })}</span>
            {changes.reset}
          </div>
        )}
        {rest}
      </div>
    </div>
  );
}

export const duration = (t: TFunction<'planning'>, months: number) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? t('years', { count: y }) : '', m ? t('months', { count: m }) : ''].filter(Boolean).join(' ') || t('now');
};

export type ToolProps = {
  v: PlanValues;
  /** Inputs nothing is known for yet: the results that need them wait for a number instead of using 0. */
  unknown?: string[];
  /** Why they aren't known, when it is only that the usual month is being read or couldn't be. */
  waiting?: Waiting;
  field: (key: PlanFieldKey, label: ReactNode, hint?: ReactNode, fallback?: number) => ReactNode;
  actions: ReactNode;
  hint?: string;
  saveHint?: ReactNode;
  format: (n: number) => string;
  /** A field holds something it didn't take: nothing is saved until it's fixed. */
  blocked?: boolean;
};

/** What an answer without its inputs says: that they're being read, that they couldn't be, or which number to enter. */
export const needs = (t: TFunction<'planning'>, waiting: ToolProps['waiting'], ask: string) =>
  waiting ? t(`waiting.${waiting}`) : ask;

/** What a layout is drawn from while its numbers are read: ordinary amounts, for its size alone. */
const STAND_IN = { start: 50000, goalSaved: 5000, balance: 5000, monthly: 500, spend: 2000 } as const;
type StandIn = keyof typeof STAND_IN;

/**
 * Whether any of the inputs an answer `uses` is only being read. Its cards then stand unseen at the size they will have
 * (Held.tsx), drawn from stand-ins for those inputs and with every digit of an amount a 0.
 */
export function heldFrom(
  { v, unknown = [], waiting, format }: Pick<ToolProps, 'v' | 'unknown' | 'waiting' | 'format'>,
  uses: StandIn[],
) {
  const reading = waiting === 'reading' && uses.some(key => unknown.includes(key));
  if (!reading) return { reading, v, format };
  // All of them, known or not, so the size stays the same as one after another is read.
  const stand = Object.fromEntries(uses.map(key => [key, STAND_IN[key]]));
  return { reading, v: { ...v, ...stand } as PlanValues, format: (n: number) => format(n).replace(/\p{Nd}/gu, '0') };
}

// The lower and higher returns each have a line pattern of their own, so the three read apart without colour.
export const CASES = [
  { key: 'rateLow', color: 'var(--chart-compare)', pattern: 'dots' },
  { key: 'rate', color: 'var(--data)' },
  { key: 'rateHigh', color: 'var(--chart-2)', pattern: 'dashdot' },
] as const;

/** The assumptions behind a plan: folded away, because the defaults are reasonable, with their values in sight. */
export function Assumptions({ values, children }: { values: string[]; children: ReactNode }) {
  const { t } = useTranslation('planning');
  return (
    <details className="plan-assumptions">
      <summary>
        {t('moreAssumptions')}
        <span className="assumption-chips">
          {values.map(value => (
            <span className="chip" key={value}>
              {value}
            </span>
          ))}
        </span>
      </summary>
      <div className="assumption-grid">{children}</div>
    </details>
  );
}

/** A return case's label with the colour its line has in the charts. */
export const caseLabel = (key: string, text: string) => (
  <span className="case-label">
    <i className="case-dot" style={{ background: CASES.find(c => c.key === key)?.color }} />
    {text}
  </span>
);

/** The largest growth result shown: far past any plan, and still a number a format can write. */
export const RESULT_MAX = 1e15;
