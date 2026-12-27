// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reporting-period picker: presets, custom ranges and previous/next stepping.
import * as Popover from '@radix-ui/react-popover';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { dateValid } from '../../../shared/core/domain.mjs';
import {
  formatPeriod,
  isPayPeriod,
  localDate,
  modeOf,
  payPeriod,
  periodRange,
  shiftPayPeriod,
  shiftPeriod,
} from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { getPayDays } from '../../lib/api';
import { type Period } from '../../lib/dates';
import { Button, buttonVariants } from './primitives/button';
import { Dialog } from './ui';
const MODES = [
  'month',
  'payday',
  'year',
  'ytd',
  'day',
  '7days',
  '30days',
  '3months',
  '6months',
  '12months',
  'custom',
  'all',
] as const;
/** Controlled by the shared period. `compact` shows it small and without steps, for the phone's top bar. */
export function PeriodPicker({
  value: applied,
  onChange,
  compact = false,
}: {
  value: Period;
  onChange: (period: Period) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation('common');
  const { currency } = usePreferences();
  const { revision } = useData();
  // Pay periods are offered only when a pay that can be relied on is known.
  const pay = useRead(() => getPayDays(currency), [currency], undefined, [revision]).data;
  const plain = modeOf(applied);
  const appliedMode = pay && plain === 'custom' && isPayPeriod(applied, pay) ? 'payday' : plain;
  const options = MODES.filter(value => value !== 'payday' || pay).map(value => ({
    value,
    label: t(`period.modes.${value}`),
  }));
  const current = pay ? payPeriod(pay) : null;
  const phone = usePhone();
  const [open, setOpen] = useState(false),
    [mode, setMode] = useState('month'),
    [anchor, setAnchor] = useState(localDate()),
    [end, setEnd] = useState(localDate()),
    [yearDraft, setYearDraft] = useState(localDate().slice(0, 4));
  const valid =
    mode === 'all' ||
    (mode === 'payday' && !!current) ||
    (mode !== 'payday' &&
      dateValid(anchor) &&
      dateValid(end) &&
      (mode !== 'custom' || anchor <= end) &&
      (mode !== 'year' || (/^\d{4}$/.test(yearDraft) && Number(yearDraft) >= 1900)));
  function choose(m: string) {
    setMode(m);
    const now = localDate();
    setAnchor(now);
    setEnd(now);
    setYearDraft(now.slice(0, 4));
  }
  function apply() {
    if (!valid) return;
    if (mode === 'payday' && current) {
      onChange(current);
      setOpen(false);
      return;
    }
    const next = periodRange(mode, mode === 'year' ? `${yearDraft}-01-01` : anchor, end);
    onChange(next);
    setOpen(false);
  }
  const payStep = (direction: number) =>
    pay && appliedMode === 'payday' ? shiftPayPeriod(applied, pay, direction) : null;
  function shift(direction: number) {
    if (appliedMode === 'payday') {
      const next = payStep(direction);
      if (next) onChange(next);
      return;
    }
    onChange(shiftPeriod(applied, appliedMode, direction));
  }
  const label = formatPeriod(applied, t('period.modes.all'));
  // The next period would start after today: nothing in it has happened yet, so the arrow stops at the current one.
  const future =
    appliedMode !== 'all' &&
    (appliedMode === 'payday' ? (payStep(1)?.start ?? '') : shiftPeriod(applied, appliedMode, 1).start) > localDate();
  function openWith(next: boolean) {
    if (next) {
      setMode(appliedMode);
      setAnchor(
        (['ytd', '7days', '30days', '3months', '6months', '12months'].includes(appliedMode)
          ? applied.end
          : applied.start) || localDate(),
      );
      setEnd(applied.end || localDate());
      setYearDraft((applied.start || localDate()).slice(0, 4));
    }
    setOpen(next);
  }
  const body = (
    <div className="date-popover-body">
      <div className="date-presets">
        {/* Every kind of period, custom range included, is one press. */}
        {options.map(o => (
          <button
            key={o.value}
            aria-pressed={mode === o.value}
            className={mode === o.value ? 'active' : ''}
            onClick={() => choose(o.value)}
          >
            {o.label}
            {mode === o.value && <Check size={13} />}
          </button>
        ))}
      </div>
      <div className="date-fields">
        {mode === 'month' && (
          <label>
            {t('period.month')}
            <input
              type="month"
              aria-label={t('period.monthLabel')}
              value={anchor.slice(0, 7)}
              onChange={e => setAnchor(e.target.value ? `${e.target.value}-01` : '')}
            />
          </label>
        )}
        {mode === 'year' && (
          <label>
            {t('period.year')}
            <input
              type="number"
              min="1900"
              max="9999"
              aria-label={t('period.yearLabel')}
              value={yearDraft}
              onChange={e => setYearDraft(e.target.value)}
            />
          </label>
        )}
        {mode === 'day' && (
          <label>
            {t('period.date')}
            <input
              type="date"
              aria-label={t('period.dayLabel')}
              value={anchor}
              onChange={e => setAnchor(e.target.value)}
            />
          </label>
        )}
        {mode === 'custom' && (
          <>
            <label>
              {t('period.from')}
              <input
                type="date"
                aria-label={t('period.start')}
                value={anchor}
                onChange={e => setAnchor(e.target.value)}
              />
            </label>
            <label>
              {t('period.to')}
              <input
                type="date"
                aria-label={t('period.end')}
                min={anchor}
                value={end}
                onChange={e => setEnd(e.target.value)}
              />
            </label>
          </>
        )}
        {mode === 'payday' && current && pay && (
          <p className="date-explanation">
            {formatPeriod(current, t('period.modes.all'))}
            <br />
            <span className="muted">{t('period.payFrom', { name: pay.name })}</span>
          </p>
        )}
        {!['custom', 'month', 'year', 'day', 'payday'].includes(mode) && (
          <p className="date-explanation">{formatPeriod(periodRange(mode), t('period.modes.all'))}</p>
        )}
        {!valid && (
          <p className="date-error" role="alert">
            {t('period.invalid')}
          </p>
        )}
      </div>
    </div>
  );
  const footer = (cancel: ReactNode) => (
    <div className="date-popover-footer">
      {cancel}
      <Button variant="primary" disabled={!valid} onClick={apply}>
        {t('period.apply')}
      </Button>
    </div>
  );
  return (
    <div className={`period-control${compact ? ' compact' : ''}`}>
      {!compact && (
        <button
          className="period-step"
          aria-label={t('period.previous')}
          disabled={appliedMode === 'all' || (appliedMode === 'payday' && !payStep(-1))}
          onClick={() => shift(-1)}
        >
          <ChevronLeft size={16} />
        </button>
      )}
      {phone ? (
        // On a phone the choices come up from the bottom, as the app's other sheets do.
        <>
          <button
            type="button"
            className="date-range-trigger"
            aria-haspopup="dialog"
            aria-label={t('period.trigger', { period: label })}
            onClick={() => openWith(true)}
          >
            {!compact && <CalendarDays size={16} />}
            <span>{label}</span>
            <ChevronDown size={14} />
          </button>
          {open && (
            <Dialog title={t('period.title')} onClose={() => setOpen(false)}>
              <div className="period-sheet">
                {body}
                {footer(
                  <Button variant="secondary" onClick={() => setOpen(false)}>
                    {t('period.cancel')}
                  </Button>,
                )}
              </div>
            </Dialog>
          )}
        </>
      ) : (
        <Popover.Root open={open} onOpenChange={openWith}>
          <Popover.Trigger className="date-range-trigger" aria-label={t('period.trigger', { period: label })}>
            {!compact && <CalendarDays size={16} />}
            <span>{label}</span>
            <ChevronDown size={14} />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="date-popover"
              align="end"
              sideOffset={8}
              collisionPadding={12}
              aria-label={t('period.dates')}
            >
              <div className="date-popover-title">
                <strong>{t('period.title')}</strong>
              </div>
              {body}
              {footer(
                <Popover.Close className={buttonVariants({ variant: 'secondary' })} data-variant="secondary">
                  {t('period.cancel')}
                </Popover.Close>,
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {!compact && (
        <button
          className="period-step"
          aria-label={t('period.next')}
          disabled={appliedMode === 'all' || (appliedMode === 'payday' && !payStep(1)) || future}
          onClick={() => shift(1)}
        >
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  );
}

/**
 * On a phone, the page's period right under its heading, in that order for a screen reader too (on a wider screen it
 * is in the top bar). Nothing before the first account.
 */
export function PagePeriod() {
  const { workspace, period, setPeriod } = useData();
  const shown = Boolean(workspace?.accounts.length);
  // Once it has scrolled up under the top bar, the bar shows it small (App.tsx), so the period is always in
  // reach; scrolled back, the copy goes.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const root = document.documentElement;
    const bar = parseFloat(getComputedStyle(root).getPropertyValue('--topbar-h')) || 60;
    // Watched, not computed on scroll: a sheet closing can put the page back at the top without a scroll event.
    const observer = new IntersectionObserver(
      ([entry]) =>
        root.toggleAttribute('data-period-away', !entry.isIntersecting && entry.boundingClientRect.bottom <= bar),
      { rootMargin: `-${bar}px 0px 0px 0px` },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeAttribute('data-period-away');
    };
  }, [shown]);
  if (!shown) return null;
  return (
    <div ref={row} className="page-period show-sm-block">
      <PeriodPicker value={period} onChange={setPeriod} />
    </div>
  );
}
