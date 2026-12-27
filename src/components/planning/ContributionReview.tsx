// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The month's contribution review: what the plan asked for, what was recorded, and the room known in each allowance,
// each step pointing to the card that answers it. Reads only what those cards read; works nothing out of its own.
import '../../i18n/text/monthly';

import { Check, ChevronRight, CircleAlert, CircleHelp, Minus } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { onSaved } from '../../lib/api/client';
import { type ContributionLimit, getContributionLimits } from '../../lib/api/investments';
import { getMonthlyPlan, getPlanActual } from '../../lib/api/planning';
import { monthLong } from '../../lib/dates';
import { scrollMotion } from '../../lib/motion';
import { HeldText } from '../ui/Held';
import { Card, InfoTip } from '../ui/ui';

type State = 'done' | 'look' | 'unknown' | 'none' | 'checking';
const MARKS = { done: Check, look: CircleAlert, unknown: CircleHelp, none: Minus, checking: Minus };
/** What "on plan" allows, as the plan against actual card opens with. */
const TOLERANCE = 5;
/** Changes that move what this card sums up: the plan, its month, buys recorded, allowances. */
const MOVES = /^(plan|limits|holdings)\b/;
type Step = {
  key: 'plan' | 'recorded' | 'allowance';
  state: State;
  text: string;
  note?: string;
  target: string;
  /** The step's latest read failed: what it shows is the last known, and it offers to read again. */
  retry?: () => void;
  /** A plan line worth opening first, its name for the button, and the month it is off in. */
  line?: { id: string; name: string; month: string };
};

/** Brings the card that answers a step into view, and its heading into focus so a keyboard follows; for a plan line,
 * that line opened in the card while the card shows the review's month, else the card itself. */
function show(selector: string, line?: { id: string; month: string }) {
  const behavior = scrollMotion();
  const row = line
    ? document.querySelector<HTMLDetailsElement>(
        `.plan-actual[data-month="${CSS.escape(line.month)}"] .plan-actual-line[data-line="${CSS.escape(line.id)}"]`,
      )
    : null;
  if (row) {
    row.open = true;
    row.scrollIntoView({ behavior, block: 'start' });
    row.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
    return;
  }
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) return;
  target.scrollIntoView({ behavior, block: 'start' });
  const heading = target.querySelector<HTMLElement>('h2, h3');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

/** `children` come under it once it is read (or couldn't be): its length isn't known before. */
export function ContributionReview({ children }: { children: ReactNode }) {
  const [read, setRead] = useState(false);
  return (
    <>
      <Review onRead={() => setRead(true)} />
      {/* Drawn but unseen until then, so its own reads don't wait. */}
      <div className="stack" hidden={!read}>
        {children}
      </div>
    </>
  );
}

function Review({ onRead }: { onRead: () => void }) {
  const { t } = useTranslation('monthly');
  const { revision } = useData();
  const { currency, format } = usePreferences();
  // The plan and allowance cards beside it reload themselves after their own saves; this reads again with them.
  const [saved, setSaved] = useState(0);
  useEffect(() => onSaved(path => MOVES.test(path) && setSaved(n => n + 1)), []);
  const plan = useRead(
    () => getMonthlyPlan(currency),
    ['plan', currency],
    () => null,
    [revision, saved],
  );
  const month = plan.data?.month;
  const actual = useRead(
    () => (month ? getPlanActual(month, TOLERANCE) : Promise.resolve(null)),
    ['plan-actual', month],
    () => null,
    [revision, saved],
  );
  const limits = useRead(
    () => getContributionLimits().then(result => result.limits),
    ['limits'],
    () => null,
    [revision, saved],
  );
  const lines = plan.data?.rows ?? [];
  const allowances = limits.data ?? [];
  const failed = plan.failed || limits.failed;
  const read = Boolean(plan.data && limits.data && (actual.data || actual.failed || !lines.length));
  useEffect(() => {
    if (read || failed) onRead();
  }, [read, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  // While its reads are on their way the card keeps its place, so the page doesn't move when they land.
  if (!plan.data || !limits.data) {
    const none = format(0, currency);
    const later = {
      plan: t('review.planned', { planned: none, due: none }),
      recorded: t('review.recorded', { actual: none, status: t('actual.status.on-plan'), tolerance: TOLERANCE }),
      allowance: t('review.noAllowance'),
    };
    return (
      <Card title={t('review.title', { month: monthLong(localDate().slice(0, 7)) })} className="contribution-review">
        {failed ? (
          <p className="alert error" role="alert">
            {t('review.failed')}{' '}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (plan.failed) plan.retry();
                if (limits.failed) limits.retry();
              }}
            >
              {t('review.retry')}
            </button>
          </p>
        ) : (
          <ol className="contribution-review-steps" aria-busy="true">
            {(['plan', 'recorded', 'allowance'] as const).map(key => (
              <li key={key} className="review-step unknown">
                <span className="review-step-state" aria-hidden="true">
                  …
                </span>
                <div>
                  <small className="muted">{t(`review.step.${key}`)}</small>
                  <p>
                    <HeldText later={later[key]}>{t('review.checking')}</HeldText>
                  </p>
                </div>
                <span className="icon-btn held-shape" aria-hidden="true" />
              </li>
            ))}
          </ol>
        )}
      </Card>
    );
  }
  // Nothing to review: no plan and no allowance. The cards below say how to start either.
  if (!lines.length && !allowances.length) return null;

  const steps: Step[] = [];
  // Plan against actual follows each line's saved schedule; a month with none has nothing to compare.
  const result = actual.data?.monthResult.rows.length ? actual.data.monthResult : null;
  // Amounts you set for this month change the plan, not what was bought: said, so one isn't taken for the other.
  const changed = lines.filter(line => line.logged).length;
  if (lines.length) {
    steps.push({
      key: 'plan',
      // A failed read again keeps the last plan shown, but never as known for now; nor a total that leaves out a line
      // without an exchange rate.
      state: plan.failed || lines.some(line => line.unconverted) ? 'unknown' : 'done',
      ...(plan.failed && { note: t('review.stale'), retry: plan.retry }),
      // Planned and due from the one schedule, in the currency the plan's card shows. An amount set for the month or a
      // line without a rate makes the schedule and the card differ: then only the card's own total.
      text:
        result &&
        result.planned !== null &&
        result.due !== null &&
        actual.data!.currency === plan.data.currency &&
        !changed &&
        !lines.some(line => line.unconverted)
          ? t('review.planned', {
              planned: format(Number(result.planned!), plan.data.currency),
              due: format(Number(result.due!), plan.data.currency),
            })
          : lines.some(line => line.unconverted)
            ? t('review.plannedPartial', {
                planned: format(plan.data.invest, plan.data.currency),
                count: lines.filter(line => line.unconverted).length,
              })
            : t('review.plannedOnly', { planned: format(plan.data.invest, plan.data.currency) }),
      target: '.plan-month-card',
    });
    const unknownLines = result ? result.rows.filter(row => row.actual === null).length : 0;
    // Lines off their own schedule, counted for themselves: a total on plan doesn't mean each line was, and a total
    // behind doesn't say which line. With one line, the total already says it.
    const known = result && result.actual !== null && !actual.failed && result.rows.length > 1;
    const off = known ? result.rows.filter(row => row.status === 'behind' || row.status === 'ahead') : [];
    const behind = off.filter(row => row.status === 'behind').length;
    const ahead = off.filter(row => row.status === 'ahead').length;
    const first = off.find(row => row.status === 'behind') ?? off[0];
    steps.push({
      key: 'recorded',
      state: actual.failed
        ? 'unknown'
        : !actual.data
          ? 'checking'
          : !result || result.status === 'unknown'
            ? 'unknown'
            : result.status === 'on-plan' && !off.length
              ? 'done'
              : 'look',
      text: actual.failed
        ? t('review.recordedFailed')
        : !actual.data
          ? t('review.checking')
          : !result
            ? t('actual.noSchedule')
            : result.actual === null
              ? unknownLines
                ? t('review.recordedUnknown', { count: unknownLines })
                : t('review.recordedUnknownTotal')
              : t('review.recorded', {
                  actual: format(Number(result.actual), actual.data!.currency),
                  status: t(`actual.status.${result.status}`),
                  tolerance: TOLERANCE,
                }),
      // Why it isn't known, in the line's own words, then any amount set for the month.
      note:
        [result?.actual === null ? result.rows.find(row => row.actual === null)?.reasons[0] : undefined]
          .concat(
            off.length
              ? t('review.linesOff', {
                  parts: [
                    behind ? t('review.linesBehind', { count: behind }) : '',
                    ahead ? t('review.linesAhead', { count: ahead }) : '',
                  ]
                    .filter(Boolean)
                    .join(', '),
                })
              : undefined,
          )
          .concat(changed ? t('review.changed', { count: changed }) : undefined)
          .filter(Boolean)
          .join(' ') || undefined,
      target: '.plan-actual',
      ...(actual.failed && { retry: actual.retry }),
      ...(first && { line: { id: first.id, name: first.name, month: plan.data.month } }),
    });
  }
  const allowance: Step = allowances.length
    ? {
        key: 'allowance',
        state: allowances.some(isOver)
          ? 'look'
          : allowances.every(limit => limit.remaining !== null)
            ? 'done'
            : 'unknown',
        text: allowances
          .map(limit =>
            limit.remaining === null
              ? t('review.roomUnknown', { name: limit.name })
              : isOver(limit)
                ? t('review.over', { name: limit.name, over: format(-Number(limit.remaining), limit.currency) })
                : t('review.room', { name: limit.name, room: format(Number(limit.remaining), limit.currency) }),
          )
          .join(' '),
        target: '.contribution-limits',
      }
    : { key: 'allowance', state: 'none', text: t('review.noAllowance'), target: '.contribution-limits' };
  // Room worked out from allowances that couldn't be read again may be out of date: shown, never as known.
  steps.push(
    limits.failed ? { ...allowance, state: 'unknown', note: t('review.stale'), retry: limits.retry } : allowance,
  );
  // The first step that needs a look leads; with none, the review says it's all known.
  const next = steps.find(step => step.state === 'look' || step.state === 'unknown');
  // While any of its reads is under way again, what it shows isn't yet confirmed for now.
  const reading = plan.reading || actual.reading || limits.reading;
  return (
    <Card title={t('review.title', { month: monthLong(plan.data.month) })} className="contribution-review">
      <ol className="contribution-review-steps" aria-busy={reading || undefined}>
        {steps.map(step => {
          const Mark = MARKS[step.state];
          // Why something isn't known waits behind the tip; what asks for a look is said outright.
          const quiet = step.state === 'unknown' && !step.retry;
          return (
            <li
              key={step.key}
              className={`review-step ${step.state}`}
              aria-current={step === next ? 'step' : undefined}
            >
              <span className="review-step-state">
                <Mark size={18} aria-hidden="true" />
                <span className="sr-only">{t(`review.state.${step.state}`)}</span>
              </span>
              <div>
                <small className="muted">{t(`review.step.${step.key}`)}</small>
                <p>
                  {step.text}
                  {quiet && step.note && <InfoTip label={t(`review.step.${step.key}`)}>{step.note}</InfoTip>}
                </p>
                {!quiet && step.note && <p className="muted">{step.note}</p>}
                {step.retry && (
                  <button type="button" className="text-button" onClick={step.retry}>
                    {t('review.retry')}
                  </button>
                )}
              </div>
              {step.line ? (
                <button type="button" className="text-button" onClick={() => show(step.target, step.line)}>
                  {t('review.goLine', { name: step.line.name })}
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t(`review.go.${step.key}`)}
                  title={t(`review.go.${step.key}`)}
                  onClick={() => show(step.target)}
                >
                  <ChevronRight size={16} />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {!next && !reading && steps.every(step => step.state !== 'checking') && (
        <p className="muted">{t('review.allKnown')}</p>
      )}
    </Card>
  );
}

/** An allowance used past its amount. */
const isOver = (limit: ContributionLimit) => limit.remaining !== null && Number(limit.remaining) < 0;
