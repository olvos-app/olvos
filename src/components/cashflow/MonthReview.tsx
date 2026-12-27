// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly review: a month's figures, what is left to check, and a reviewed mark with a note. Nothing is closed:
// later changes show on the card. The summary saves as a local text file.
import '../../i18n/text/cashflow';

import { Check, ChevronLeft, ChevronRight, CircleAlert, Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { hashFor } from '../../../shared/app/routes.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate, shiftMonth } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import {
  closeMonthReview,
  getMonthReview,
  type MonthReview as Review,
  type ReadFailure,
  readFailure,
  reopenMonthReview,
  saveFile,
} from '../../lib/api';
import { monthShort, monthShortYear, monthYear } from '../../lib/dates';
import { useIssueText } from '../../lib/healthText';
import { listText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Card, InfoTip, PendingFlow, pendingFlowText, ReadFailed } from '../ui/ui';

const FIGURES = ['income', 'spending', 'saved', 'count'] as const;

export function MonthReview() {
  const { t } = useTranslation('cashflow');
  const { t: common } = useTranslation();
  const said = useIssueText();
  const { format, currency } = usePreferences();
  const [error, setError] = useState('');
  const thisMonth = localDate().slice(0, 7);
  const { period, revision } = useData();
  // The page's month when it is one whole month that is over; else the last month that is: the one a review is for.
  const pageMonth =
    period.start.endsWith('-01') && period.start.slice(0, 7) === period.end.slice(0, 7)
      ? period.start.slice(0, 7)
      : null;
  const followed = pageMonth && pageMonth < thisMonth ? pageMonth : null;
  const [month, setMonth] = useState(() => followed ?? shiftMonth(thisMonth, -1));
  // A new month chosen for the page brings the review with it; the review's own arrows still move it alone.
  useEffect(() => {
    if (followed) setMonth(followed);
  }, [followed]);
  // The page is on the month under way: the review says why it shows the one before. An older month was chosen here.
  const notOver = pageMonth === thisMonth && month === shiftMonth(thisMonth, -1);
  const [data, setData] = useState<Review | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const show = (review: Review) => {
    setData(review);
    setNote(review.record?.note ?? '');
  };
  // The review is re-read on every workspace revision; tracking the note's month keeps a refresh of the same month
  // from clearing typed words.
  const noted = useRef('');
  // What the card is showing now, for an answer that comes back late, and a count that asks for a fresh read.
  const wanted = useRef({ month, currency });
  wanted.current = { month, currency };
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setError('');
    getMonthReview(month, currency)
      .then(review => {
        if (!live) return;
        setData(review);
        if (noted.current !== review.month) setNote(review.record?.note ?? '');
        noted.current = review.month;
      })
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [month, currency, revision, again]);
  const primary = useRef<HTMLButtonElement>(null);
  // Busy is said, not done with `disabled`: a disabled button drops keyboard focus to the page.
  const act = async (work: () => Promise<Review>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const review = await work();
      // Saved, but the card has changed meanwhile (another currency): re-read instead of applying a stale answer.
      if (review.month === wanted.current.month && review.currency === wanted.current.currency) show(review);
      else setAgain(n => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setSettled(n => n + 1);
    }
  };
  // A button that went away (taking the review back) leaves focus nowhere: it goes to the main action. Checked once
  // the answer is on screen, not a frame later, which can come before the button is gone.
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (!settled) return;
    const at = document.activeElement;
    if (!at || at === document.body || !at.isConnected) primary.current?.focus();
  }, [settled]);
  // Only an answer for this month in this currency is shown: figures kept from another currency would wear the
  // wrong symbol while the new ones load.
  const current = data?.month === month && data.currency === currency ? data : null;
  const money = (n: number, code?: string) => format(n, code);
  const figure = (id: (typeof FIGURES)[number], n: number, code?: string) =>
    id === 'count' ? n.toLocaleString(appLocale()) : money(n, code);
  // The workspace-wide "transactions need categories" check names the very rows the sorting step counts when the two
  // counts agree; said once, under sorting. With more than this month's, it stays: it covers other months too.
  const sameAsSorting = (review: Review, issue: Review['steps']['issues'][number]) =>
    issue.id === 'categories:open' &&
    review.steps.uncategorized > 0 &&
    issue.params?.count === review.steps.uncategorized;
  const folded = (review: Review) => (review.steps.issues.some(issue => sameAsSorting(review, issue)) ? 1 : 0);
  const attentionOf = (review: Review) => review.steps.attention - folded(review);
  // What the data checks say: what needs attention first, then any check that couldn't run, then all clear.
  const healthText = (review: Review) =>
    attentionOf(review)
      ? t('monthReview.attention', { count: attentionOf(review) })
      : review.steps.unchecked
        ? t('monthReview.unchecked', { count: review.steps.unchecked })
        : folded(review)
          ? t('monthReview.healthyBesides')
          : t('monthReview.healthy');
  // The issues worth naming under that step: what needs attention, and the checks that couldn't run.
  const named = (issue: Review['steps']['issues'][number]) =>
    issue.severity === 'attention' || issue.id.endsWith(':unavailable');
  const unusualLine = (c: NonNullable<Review['steps']['unusual']>[number]) =>
    c.usual > 0
      ? t('monthReview.unusualLine', { name: c.name, current: money(c.current), usual: money(c.usual) })
      : t('monthReview.unusualNew', { name: c.name, current: money(c.current) });
  // A plain-text summary of the month as reviewed, for a person's own files.
  const summary = (review: Review) =>
    [
      `# ${t('monthReview.title')}: ${monthYear(review.month)}`,
      '',
      review.record
        ? t('monthReview.reviewedOn', { date: shortDate(review.record.closedAt.slice(0, 10)) })
        : t('monthReview.notReviewed'),
      ...(review.changed ? [t('monthReview.changedTitle')] : []),
      '',
      ...FIGURES.map(id => `- ${t(`monthReview.figures.${id}`)}: ${figure(id, review.figures[id])}`),
      ...[pendingFlowText(common, review.pending, money)].filter(Boolean).map(line => `- ${line}`),
      '',
      `- ${review.steps.uncategorized ? t('monthReview.unsorted', { count: review.steps.uncategorized }) : t('monthReview.sorted')}`,
      `- ${healthText(review)}`,
      ...review.steps.issues.filter(named).map(issue => `  - ${said(issue).title}: ${said(issue).detail}`),
      `- ${review.steps.unusual?.length ? t('monthReview.unusual', { count: review.steps.unusual.length }) : t('monthReview.usual')}`,
      ...(review.steps.unusual ?? []).map(c => `  - ${unusualLine(c)}`),
      `- ${review.ended ? t('monthReview.ended') : t('monthReview.running')}`,
      ...(review.record?.note ? ['', review.record.note] : []),
      '',
    ].join('\n');
  const steps = current
    ? [
        {
          id: 'sorted',
          done: current.steps.uncategorized === 0,
          text: current.steps.uncategorized
            ? t('monthReview.unsorted', { count: current.steps.uncategorized })
            : t('monthReview.sorted'),
          action: current.steps.uncategorized ? { label: t('monthReview.sort'), route: current.steps.sortRoute } : null,
        },
        {
          id: 'health',
          // A check that couldn't run says nothing either way: the step isn't done while one is missing.
          done: attentionOf(current) === 0 && current.steps.unchecked === 0,
          text: healthText(current),
          action: null,
        },
        {
          id: 'unusual',
          done: !current.steps.unusual?.length,
          text: current.steps.unusual?.length
            ? t('monthReview.unusual', { count: current.steps.unusual.length })
            : t('monthReview.usual'),
          action: null,
        },
        {
          id: 'ended',
          done: current.ended,
          text: current.ended ? t('monthReview.ended') : t('monthReview.running'),
          action: null,
        },
      ]
    : [];
  const flagged = current?.steps.issues.filter(issue => named(issue) && !sameAsSorting(current, issue)) ?? [];
  const open = steps.filter(s => !s.done);
  const passed = steps.filter(s => s.done);
  const renderStep = (s: (typeof steps)[number]) => (
    <li key={s.id} className={s.done ? 'done' : 'open'}>
      <span className="review-mark" aria-hidden="true">
        {s.done ? <Check size={14} /> : <CircleAlert size={14} />}
      </span>
      <span className="review-step">
        <span>
          <span className="sr-only">{s.done ? t('monthReview.done') : t('monthReview.toLook')} </span>
          {s.text}
        </span>
        {s.action && (
          <a className="text-button" href={s.action.route}>
            {s.action.label} <ChevronRight size={13} aria-hidden="true" />
          </a>
        )}
        {s.id === 'unusual' && !!current?.steps.unusual?.length && (
          <ul className="review-issues">
            {current.steps.unusual.map(c => (
              <li key={c.name}>{unusualLine(c)}</li>
            ))}
          </ul>
        )}
        {s.id === 'health' && flagged.length > 0 && (
          <ul className="review-issues">
            {flagged.map(issue => (
              <li key={issue.id}>
                <span>
                  {said(issue).title}
                  <small className="muted"> {said(issue).detail}</small>
                </span>
                <a className="text-button" href={issue.action.route}>
                  {said(issue).action} <ChevronRight size={13} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </span>
    </li>
  );
  return (
    <Card
      title={t('monthReview.title')}
      notes={[t('monthReview.subtitle'), t('monthReview.hint')]}
      action={
        <span className="review-months">
          {/* Not while a review is being saved: its answer belongs to the month it was asked for. */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMonth(shiftMonth(month, -1))}
            disabled={busy}
            aria-label={t('monthReview.previous')}
          >
            <ChevronLeft size={16} />
          </Button>
          <strong aria-live="polite">{monthYear(month)}</strong>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMonth(shiftMonth(month, 1))}
            disabled={busy || month >= thisMonth}
            aria-label={t('monthReview.next')}
          >
            <ChevronRight size={16} />
          </Button>
        </span>
      }
    >
      {notOver && <p className="muted review-why">{t('monthReview.notOver', { month: monthYear(thisMonth) })}</p>}
      {failed && <ReadFailed what={t('monthReview.readWhat')} failed={failed} onRetry={() => setAgain(n => n + 1)} />}
      {!current ? (
        !failed && <LoadState kind="line" label={t('monthReview.title')} />
      ) : (
        <>
          <p className="review-status">
            {current.record ? (
              <span className={`chip ${current.changed ? 'accent' : 'vote buy'}`}>
                {current.changed
                  ? t('monthReview.changedChip')
                  : t('monthReview.reviewedOn', { date: shortDate(current.record.closedAt.slice(0, 10)) })}
              </span>
            ) : (
              <span className="chip">{t('monthReview.notReviewed')}</span>
            )}
          </p>
          <dl className="review-figures">
            {FIGURES.map(id => (
              <div key={id}>
                <dt>{t(`monthReview.figures.${id}`)}</dt>
                <dd className={`num${id === 'saved' && current.figures.saved < 0 ? ' negative' : ''}`}>
                  {figure(id, current.figures[id])}
                </dd>
              </div>
            ))}
          </dl>
          <PendingFlow pending={current.pending} format={money} />
          {current.changed && current.record && (
            <div className="review-changed" role="status">
              <strong>{t('monthReview.changedTitle')}</strong>
              {current.changed.figures.length ? (
                <ul>
                  {current.changed.figures.map(f => (
                    <li key={f.id}>
                      {t('monthReview.moved', {
                        figure: t(`monthReview.figures.${f.id}`),
                        was: figure(f.id, f.was, current.changed!.currency),
                        now: figure(f.id, f.now, current.changed!.currency),
                      })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t('monthReview.changedSame')}</p>
              )}
              {current.changed.oldRule ? (
                <p>{t('monthReview.changedRule')}</p>
              ) : (
                !current.changed.transactions && <p>{t('monthReview.changedRates')}</p>
              )}
            </div>
          )}
          {/* What needs a look comes first; checks that passed fold into one line beneath. */}
          {open.length > 0 && (
            <ol className="review-steps" aria-label={t('monthReview.steps')}>
              {open.map(renderStep)}
            </ol>
          )}
          {passed.length > 0 && (
            <details className="review-passed">
              <summary>
                {open.length
                  ? t('monthReview.passed', { count: passed.length })
                  : t('monthReview.allPassed', { count: passed.length })}
              </summary>
              <ol className="review-steps" aria-label={t('monthReview.passedLabel')}>
                {passed.map(renderStep)}
              </ol>
            </details>
          )}
          {current.plan && <PlannedAndHappened plan={current.plan} />}
          <label className="review-note">
            <span>
              {t('monthReview.note')} <span className="optional">{t('monthReview.optional')}</span>
            </span>
            <textarea
              value={note}
              maxLength={500}
              rows={2}
              onChange={e => setNote(e.target.value)}
              placeholder={t('monthReview.notePlaceholder')}
            />
          </label>
          <div className="review-actions">
            <Button
              ref={primary}
              variant="primary"
              aria-disabled={busy || undefined}
              onClick={() => act(() => closeMonthReview(month, note, currency))}
            >
              {current.record
                ? current.changed
                  ? t('monthReview.again')
                  : t('monthReview.saveNote')
                : t('monthReview.close')}
            </Button>
            {current.record && (
              <Button
                variant="ghost"
                aria-disabled={busy || undefined}
                onClick={() => act(() => reopenMonthReview(month, currency))}
              >
                {t('monthReview.reopen')}
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() =>
                saveFile(`review-${current.month}.md`, summary(current), 'text/markdown').catch(e =>
                  setError((e as Error).message),
                )
              }
            >
              <Download size={15} aria-hidden="true" /> {t('monthReview.download')}
            </Button>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      {/* Outside the part that reloads: the month just picked keeps its button, and the keyboard its place. */}
      {!failed && data && (
        <ReviewedYear
          year={month.slice(0, 4)}
          selected={month}
          thisMonth={thisMonth}
          history={data.history ?? []}
          disabled={busy}
          onPick={setMonth}
        />
      )}
    </Card>
  );
}

/** A finished month against a usual one, its budgets and its investment plan: each said only when there is one. */
function PlannedAndHappened({ plan }: { plan: NonNullable<Review['plan']> }) {
  const { t } = useTranslation('cashflow');
  const { format } = usePreferences();
  const { kept, budgets, investing } = plan;
  const signed = (n: number) => format(n, undefined, { sign: n !== 0 });
  if (!kept && !budgets && !investing) return null;
  return (
    <section className="review-plan" aria-label={t('monthReview.plan.title')}>
      <h3 className="review-plan-title">{t('monthReview.plan.title')}</h3>
      {kept && (
        <div className="review-plan-part">
          <p>
            {kept.usual === null
              ? t('monthReview.plan.keptOnly', { kept: format(kept.kept) })
              : t('monthReview.plan.kept', { kept: format(kept.kept), usual: format(kept.usual) })}
          </p>
          {kept.parts ? (
            <div className="review-plan-row">
              <dl className="review-plan-parts">
                {(['income', 'spending', 'oneOffs'] as const).map(key => (
                  <div key={key}>
                    <dt>{t(`monthReview.plan.${key}`)}</dt>
                    <dd className={toneOf(kept.parts![key])}>
                      {kept.parts![key] === 0 ? t('monthReview.plan.same') : signed(kept.parts![key])}
                    </dd>
                  </div>
                ))}
              </dl>
              <InfoTip label={t('monthReview.plan.title')}>{t('monthReview.plan.partsInfo')}</InfoTip>
            </div>
          ) : (
            <p className="muted">{t('monthReview.plan.noUsual')}</p>
          )}
        </div>
      )}
      {budgets && (
        <div className="review-plan-part">
          {'unknown' in budgets ? (
            <p>{t('monthReview.plan.budgetsUnknown')}</p>
          ) : (
            <>
              <p>{t('monthReview.plan.budgets', { spent: format(budgets.spent), limit: format(budgets.limit) })}</p>
              {budgets.over.length > 0 && (
                <p className="muted">
                  {t('monthReview.plan.over', { count: budgets.over.length, list: listText(budgets.over) })}
                </p>
              )}
            </>
          )}
          <a className="text-button" href={hashFor('cash-flow', '', { section: 'budgets' })}>
            {t('monthReview.plan.budgetsLink')} <ChevronRight size={13} aria-hidden="true" />
          </a>
        </div>
      )}
      {investing && (
        <div className="review-plan-part">
          {/* Each kind of check said apart, only those that occur: ahead is not "not followed", unknown is not behind. */}
          <p>
            {t('monthReview.plan.investingList', {
              list: listText(
                (['followed', 'ahead', 'behind', 'unknown'] as const)
                  .filter(key => investing[key] > 0)
                  .map(key => t(`monthReview.plan.checks.${key}`, { count: investing[key] })),
              ),
            })}
          </p>
          <a className="text-button" href={hashFor('planning', 'month')}>
            {t('monthReview.plan.investingLink')} <ChevronRight size={13} aria-hidden="true" />
          </a>
        </div>
      )}
    </section>
  );
}

/** A year at a glance: which of its months have been reviewed, each a way to that month. */
function ReviewedYear({
  year,
  selected,
  thisMonth,
  history,
  disabled,
  onPick,
}: {
  year: string;
  selected: string;
  thisMonth: string;
  history: NonNullable<Review['history']>;
  disabled: boolean;
  onPick: (month: string) => void;
}) {
  const { t } = useTranslation('cashflow');
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const reviewed = new Map(history.map(record => [record.month, record]));
  const started = months.filter(m => m <= thisMonth);
  return (
    <nav className="review-year" aria-label={t('monthReview.year', { year })}>
      <span className="muted">
        {t('monthReview.yearCount', {
          year,
          reviewed: started.filter(m => reviewed.has(m)).length,
          count: started.length,
        })}
      </span>
      <ol>
        {months.map(m => {
          const record = reviewed.get(m);
          return (
            <li key={m}>
              <button
                type="button"
                className={`review-month${record ? ' reviewed' : ''}`}
                aria-current={m === selected ? 'true' : undefined}
                aria-label={t(record ? 'monthReview.monthReviewed' : 'monthReview.monthOpen', {
                  month: monthShortYear(m),
                })}
                title={record?.note || undefined}
                disabled={disabled || m > thisMonth}
                onClick={() => onPick(m)}
              >
                {record && <Check size={12} aria-hidden="true" />}
                {monthShort(m)}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
