// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly investment-plan progress, with matched-buy evidence and year-to-date comparisons.
import '../../i18n/text/monthly';

import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { hashFor } from '../../../shared/app/routes.mjs';
import { DEPOSIT_REASONS } from '../../../shared/planning/planactual.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  getPlanActual,
  getPlanFollowed,
  type MonthlyPlanStatus,
  type PlanActualMeasure,
  type PlanActualStatus,
  type PlanFollowedMonth,
  type ReadFailure,
  readFailure,
} from '../../lib/api';
import { monthShort, monthYear } from '../../lib/dates';
import { shortDate } from '../../lib/model';
import { Held } from '../ui/Held';
import { InfoTip, ReadFailed, Segmented, useBarWidth } from '../ui/ui';

/** One line of the comparison: the bar (bought) against its mark (due so far), the figures, and how it stands. */
function Comparison({
  row,
  currency,
  kind = 'bought',
}: {
  row: PlanActualMeasure;
  currency: string;
  kind?: 'bought' | 'deposited';
}) {
  const { t } = useTranslation('monthly');
  const { format, hidden } = usePreferences();
  const barWidth = useBarWidth();
  const maximum = Math.max(Number(row.planned ?? 0), Number(row.actual ?? 0), 1);
  // What was due is unknown when a line has no exchange rate: said, never drawn or written as nothing.
  const due = row.due === null ? null : format(Number(row.due), currency);
  return (
    <span
      className="plan-comparison"
      title={row.planned === null ? undefined : t('actual.fullPlan', { amount: format(Number(row.planned), currency) })}
    >
      {!hidden && row.actual !== null && row.due !== null ? (
        <span
          className="plan-actual-track"
          role="img"
          aria-label={t(kind === 'bought' ? 'actual.trackBought' : 'actual.trackDeposited')}
        >
          <span className="plan-actual-fill" style={{ width: barWidth(Number(row.actual), maximum) }} />
          <span className="plan-actual-marker" style={{ left: barWidth(Number(row.due), maximum) }} />
        </span>
      ) : (
        <span />
      )}
      <span className={`plan-comparison-figures${due === null ? ' plan-comparison-reason' : ''}`}>
        {/* Nothing recorded: the chip says unknown rather than a dash standing for an amount. */}
        {due === null
          ? t('actual.dueUnknown')
          : row.actual === null
            ? t('actual.dueOnly', { due })
            : // Each amount kept with its word, so on a narrow screen they wrap as two pairs, never mid-figure.
              [
                <span className="plan-figure" key="actual">
                  {t(kind === 'bought' ? 'actual.actualBought' : 'actual.actualDeposited', {
                    actual: format(Number(row.actual), currency),
                  })}
                </span>,
                ', ',
                <span className="plan-figure" key="due">
                  {t('actual.dueOnly', { due })}
                </span>,
              ]}
      </span>
      <span className={`chip plan-status ${row.status}`}>{t(`actual.status.${row.status}`)}</span>
    </span>
  );
}

/** Six months of nothing yet, for the size of the card while the real ones are read. */
const STAND_IN = (month: string): PlanFollowedMonth[] =>
  Array.from({ length: 6 }, () => ({ month, checks: 1, followed: 0, behind: 0, ahead: 0, unknown: 0 }));

/** How many of the plan's checks (each scheduled buy, the money set aside) were on plan; unknowns are left out. */
function PlanFollowed({ plan, tolerance, onRead }: { plan: MonthlyPlanStatus; tolerance: number; onRead: () => void }) {
  const { t } = useTranslation('monthly');
  // A changed plan changes what was followed.
  const read = useRead(
    () => getPlanFollowed(6, tolerance).then(result => result.months),
    [tolerance],
    () => null,
    [plan],
  );
  const reading = !read.data && !read.failed;
  useEffect(() => {
    if (!reading) onRead();
  }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps
  const months = reading ? STAND_IN(plan.month) : read.data;
  const counted = (month: PlanFollowedMonth) => month.checks - month.unknown;
  // Nothing to count yet (no plan, or nothing knowable): the lines below say why, one by one.
  if (!months?.some(month => counted(month) > 0)) return null;
  const describe = (month: PlanFollowedMonth) =>
    [
      counted(month) > 0
        ? t('actual.followed.count', { followed: month.followed, counted: counted(month) })
        : t('actual.followed.nothing'),
      month.behind > 0 && t('actual.followed.behind', { count: month.behind }),
      month.ahead > 0 && t('actual.followed.ahead', { count: month.ahead }),
      month.unknown > 0 && t('actual.followed.unknown', { count: month.unknown }),
    ]
      .filter(Boolean)
      .join(', ');
  const latest = months.at(-1)!;
  const followed = (
    <div className="plan-followed">
      <p className="plan-followed-now">
        <strong>{t('actual.followed.title')}</strong> {describe(latest)}
      </p>
      {months.length > 1 && (
        <ol className="plan-followed-months" aria-label={t('actual.followed.months')}>
          {months.map((month, index) => (
            <li key={index} title={`${monthYear(month.month)}: ${describe(month)}`}>
              <span className="plan-followed-meter" aria-hidden>
                <span style={{ height: counted(month) > 0 ? `${(month.followed / counted(month)) * 100}%` : 0 }} />
              </span>
              <span aria-hidden>{monthShort(month.month)}</span>
              <span className="num" aria-hidden>
                {counted(month) > 0 ? `${month.followed}/${counted(month)}` : '—'}
              </span>
              <span className="sr-only">
                {monthYear(month.month)}: {describe(month)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
  return reading ? <Held label={t('actual.followed.title')}>{followed}</Held> : followed;
}

/** Reasons that several lines share, said once above them, naming those lines; each line keeps only its own. */
function sharedReasons(rows: PlanActualStatus['monthResult']['rows']) {
  const lines = new Map<string, string[]>();
  for (const row of rows) for (const reason of row.reasons) lines.set(reason, [...(lines.get(reason) ?? []), row.name]);
  return [...lines].filter(([, names]) => names.length > 1);
}

export function PlanActual({
  plan,
  leadOf,
  onRead,
}: {
  plan: MonthlyPlanStatus;
  /** Told once both parts are read (or couldn't be), so the card has its length. */
  onRead: () => void;
  /** The logo (or initials) a line goes by, by its id. */
  leadOf: (id: string | undefined, name: string) => ReactNode;
}) {
  const { t } = useTranslation('monthly');
  const [month, setMonth] = useState(plan.month);
  const [tolerance, setTolerance] = useState(5);
  const [result, setResult] = useState<PlanActualStatus | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [attempt, setAttempt] = useState(0);
  const { format } = usePreferences();
  useEffect(() => {
    let live = true;
    setResult(null);
    setFailed(false);
    getPlanActual(month, tolerance)
      .then(value => live && setResult(value))
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [month, tolerance, plan, attempt]);
  const [followedRead, setFollowedRead] = useState(false);
  const read = followedRead && Boolean(result || failed);
  useEffect(() => {
    if (read) onRead();
  }, [read]); // eslint-disable-line react-hooks/exhaustive-deps
  // The rows the answer will have, named and waiting for their figures, so nothing below moves when it comes.
  const waitingLine = (id: string | undefined, name: string, kind: string, index: number) => {
    const waiting = (
      <span className="plan-comparison">
        <span className="plan-actual-track" />
        <span className="plan-comparison-figures">…</span>
        <span className="chip plan-status unknown">…</span>
      </span>
    );
    // Each the element it will be (a line and deposits open, the year doesn't), so each keeps its height.
    return kind === 'year' ? (
      <div className="plan-actual-line" key={index} aria-hidden>
        <span className="plan-actual-name">
          <strong>{name}</strong>
        </span>
        {waiting}
      </div>
    ) : (
      <details className="plan-actual-line" key={index} data-line={kind === 'line' ? '' : undefined} aria-hidden inert>
        <summary>
          {kind === 'line' && leadOf(id, name)}
          {kind === 'line' ? (
            <span className="plan-actual-name">
              <strong>{name}</strong>
            </span>
          ) : (
            <strong>{name}</strong>
          )}
          {waiting}
        </summary>
      </details>
    );
  };
  return (
    <section className="plan-actual" aria-label={t('actual.section')} data-month={month}>
      <div className="card-title">
        <h3>{t('actual.title')}</h3>
        <InfoTip label={t('actual.title')}>{t('actual.intro')}</InfoTip>
      </div>
      <div className="plan-actual-controls">
        <label className="plan-actual-field">
          <span>{t('actual.month')}</span>
          <input
            aria-label={t('actual.monthLabel')}
            type="month"
            min="2000-01"
            max={plan.month}
            value={month}
            onChange={event => event.target.value && setMonth(event.target.value)}
          />
        </label>
        <div className="plan-actual-field">
          <span aria-hidden="true">{t('actual.tolerance')}</span>
          <Segmented<string>
            label={t('actual.toleranceLabel')}
            value={String(tolerance)}
            onChange={value => setTolerance(Number(value))}
            options={[0, 5, 10].map(value => ({ value: String(value), label: t('actual.toleranceValue', { value }) }))}
          />
        </div>
      </div>
      <PlanFollowed plan={plan} tolerance={tolerance} onRead={() => setFollowedRead(true)} />
      {failed ? (
        <ReadFailed what={t('actual.readWhat')} failed={failed} onRetry={() => setAttempt(n => n + 1)} />
      ) : !result ? (
        <div role="status" aria-label={t('actual.checking')} className="plan-actual-waiting">
          {plan.nativeLines.map((line, index) => waitingLine(line.id, line.name, 'line', index))}
          <div className="plan-actual-totals">
            {waitingLine(undefined, t('actual.yearSoFar'), 'year', 0)}
            {waitingLine(undefined, t('actual.deposits'), 'deposits', 1)}
          </div>
        </div>
      ) : (
        <>
          {result.monthResult.rows.length === 0 && <p className="muted">{t('actual.noSchedule')}</p>}
          {(() => {
            const shared = sharedReasons(result.monthResult.rows);
            const common = new Set(shared.map(([reason]) => reason));
            return (
              <>
                {shared.length > 0 && (
                  <ul className="plan-actual-notes">
                    {shared.map(([reason, names]) => (
                      <li key={reason}>
                        <span>{reason}</span>
                        <span className="muted">{names.join(', ')}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {result.monthResult.rows.map(row => {
                  const year = result.yearResult.rows.find(item => item.id === row.id);
                  const own = row.reasons.filter(reason => !common.has(reason));
                  const currency = row.currency ?? result.currency;
                  return (
                    <details className="plan-actual-line" key={row.id} data-line={row.id}>
                      <summary>
                        {leadOf(row.id, row.name)}
                        <span className="plan-actual-name">
                          <strong>{row.name}</strong>
                          {own[0] ? (
                            <span className="muted">{own[0]}</span>
                          ) : (
                            row.through && (
                              <span className="muted" title={t('actual.throughWhy', { date: shortDate(row.through) })}>
                                {t('actual.through', { date: shortDate(row.through) })}
                              </span>
                            )
                          )}
                        </span>
                        <Comparison row={row} currency={currency} />
                      </summary>
                      <div className="plan-actual-body">
                        {own.slice(1).map(reason => (
                          <p className="muted" key={reason}>
                            {reason}
                          </p>
                        ))}
                        {row.through && (
                          <p className="muted">{t('actual.throughWhy', { date: shortDate(row.through) })}</p>
                        )}
                        {!!row.observed?.length && (
                          <ul className="plan-actual-buys" aria-label={t('actual.observed')}>
                            {row.observed.map((seen, index) => (
                              <li key={`${seen.accountId}-${seen.from}-${index}`}>
                                <span>
                                  {t('actual.between', {
                                    from: shortDate(seen.from.slice(0, 10)),
                                    to: shortDate(seen.to.slice(0, 10)),
                                  })}
                                </span>
                                <span className="muted">{seen.accountName}</span>
                                <span className="num">
                                  {seen.amount === null ? '—' : format(Number(seen.amount), currency)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {row.buys.length === 0 ? (
                          !row.observed?.length && <p className="muted">{t('actual.noMatched')}</p>
                        ) : (
                          <ul className="plan-actual-buys" aria-label={t('actual.matched')}>
                            {row.buys.map((buy, index) => (
                              <li key={`${buy.accountId}-${buy.date}-${index}`}>
                                <span>{shortDate(buy.date)}</span>
                                <span className="muted">{buy.accountName}</span>
                                <span className="num">
                                  {buy.amount === null ? '—' : format(Number(buy.amount), currency)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {year && (
                          <p className="muted">
                            {year.due === null
                              ? t('actual.yearDueUnknown')
                              : year.actual === null
                                ? t('actual.yearDueOnly', {
                                    due: format(Number(year.due), year.currency ?? result.currency),
                                    status: t(`actual.status.${year.status}`),
                                  })
                                : t('actual.yearLine', {
                                    actual: format(Number(year.actual), year.currency ?? result.currency),
                                    due: format(Number(year.due), year.currency ?? result.currency),
                                    status: t(`actual.status.${year.status}`),
                                  })}
                            {year.through && `, ${t('actual.yearThrough', { date: shortDate(year.through) })}`}
                          </p>
                        )}
                        {year?.reasons
                          .filter(reason => !row.reasons.includes(reason))
                          .map(reason => (
                            <p className="muted" key={`year-${reason}`}>
                              {reason}
                            </p>
                          ))}
                      </div>
                    </details>
                  );
                })}
              </>
            );
          })()}
          {/* Totals, not more lines: a block of their own under the list. */}
          <div className="plan-actual-totals">
            <div className="plan-actual-line">
              <span className="plan-actual-name">
                <strong>{t('actual.yearSoFar')}</strong>
                {result.yearResult.throughMixed ? (
                  <span className="muted">{t('actual.throughMixed')}</span>
                ) : (
                  result.yearResult.through && (
                    <span className="muted">{t('actual.through', { date: shortDate(result.yearResult.through) })}</span>
                  )
                )}
              </span>
              <Comparison row={{ ...result.yearResult, reasons: [], buys: [] }} currency={result.currency} />
            </div>
            <details className="plan-actual-line">
              <summary>
                <strong>{t('actual.deposits')}</strong>
                <Comparison row={result.monthResult.deposits} currency={result.currency} kind="deposited" />
              </summary>
              <div className="plan-actual-body">
                <p className="muted">
                  {result.yearResult.deposits.due === null
                    ? t('actual.depositsYearDueUnknown')
                    : result.yearResult.deposits.actual === null
                      ? t('actual.depositsYearDueOnly', {
                          due: format(Number(result.yearResult.deposits.due), result.currency),
                        })
                      : t('actual.depositsYear', {
                          actual: format(Number(result.yearResult.deposits.actual), result.currency),
                          due: format(Number(result.yearResult.deposits.due), result.currency),
                        })}
                </p>
                <p className="muted">{t('actual.depositsNote')}</p>
                {result.monthResult.deposits.reasons.map(reason => (
                  <p className="muted" key={reason}>
                    {reason}
                    {/* A statement would answer it: the way there, where statements are imported. */}
                    {(reason === DEPOSIT_REASONS.statement || reason === DEPOSIT_REASONS.file) && (
                      <>
                        {' '}
                        <a className="text-button" href={hashFor('sources')}>
                          {t('actual.openSources')}
                        </a>
                      </>
                    )}
                  </p>
                ))}
              </div>
            </details>
          </div>
        </>
      )}
    </section>
  );
}
