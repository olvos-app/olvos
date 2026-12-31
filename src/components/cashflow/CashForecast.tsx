// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where cash is heading in the next weeks: the lowest point, a warning if it could go below zero, and the assumptions.
import '../../i18n/text/explain';
import '../../i18n/text/forecast';

import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { locked } from '../../../shared/accounts/accountstatus.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  type CashForecast as Forecast,
  type CashRunway,
  editRecurring,
  getForecast,
  getRunway,
  peek,
} from '../../lib/api';
import { factsText, sentencesText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { formatNumber } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { LinesChart } from '../charts/LinesChart';
import { Sparkline } from '../charts/Sparkline';
import { ForecastLowExplain } from '../overview/Explain';
import { Card, ReadFailed, Segmented, Stat } from '../ui/ui';
import { PlannedTransfers, type TransferDraft } from './PlannedTransfers';
import { UsableCash } from './UsableCash';

const DAYS = [30, 60, 90];
const NONE = { none: true } as const;
/** A transfer can shape a forecast when there is cash to reach and a second account to move it to or from. */
const canPlan = (accounts: Account[]) =>
  accounts.some(a => a.kind === 'Cash' && !a.status && !locked(a)) &&
  accounts.filter(a => a.kind !== 'Debt' && !a.status).length > 1;

export function CashForecast() {
  const { t } = useTranslation('forecast');
  const { workspace, revision } = useData();
  const { currency, format } = usePreferences();
  const [days, setDays] = useState(30);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<TransferDraft | null>(null);
  const { t: te } = useTranslation('explain');
  const [explaining, setExplaining] = useState(false);
  // A failed read keeps the card with a retry; the read waits for a workspace rather than failing.
  const read = useRead<Forecast | typeof NONE | null>(
    () =>
      workspace
        ? getForecast({ currency, days }).then(answer => answer ?? NONE)
        : new Promise<Forecast | null>(() => {}),
    [currency, days, Boolean(workspace)],
    () => null,
    // A saved edit, another household view or coming back online: the same question, read again.
    [revision],
  );
  // Whether there is a second account a transfer could come from.
  const another = (workspace?.accounts ?? []).filter(a => a.kind !== 'Debt' && !a.status).length > 1;
  const data = read.data === NONE ? null : (read.data as Forecast | null);
  // What counts in the total but on no one account, only the parts there are.
  const apart = (['everyday', 'cards', 'loans', 'bills', 'income'] as const)
    .filter(part => (data?.apart?.[part] ?? 0) > 0)
    .map(part => t(`byAccount.parts.${part}`, { amount: format(data!.apart![part] ?? 0) }));
  // Detection can mistake a one-off for regular income: a person's word wins, and can be taken back.
  async function mark(id: string, regular: boolean) {
    setError('');
    try {
      await editRecurring({ id, status: regular ? null : 'wrong' });
      read.retry();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (!data) {
    return read.failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={read.retry} />
      </Card>
    ) : read.data === NONE && canPlan(workspace?.accounts ?? []) ? (
      // Nothing regular seen yet, but a planned transfer is enough to start a forecast.
      <Card title={t('title')} subtitle={t('nothingYet')}>
        <PlannedTransfers transfers={[]} draft={draft} onDraft={setDraft} onChanged={read.retry} />
      </Card>
    ) : null;
  }
  // Below what the accounts are meant to keep, while still above zero: a warning of its own, one step milder.
  const thin = !data.firstNegative && data.belowReserve ? data.belowReserve : null;
  // The amount to keep is drawn only near the line's own range: far from it, the scale would flatten the forecast.
  const balances = data.points.map(p => p.balance);
  const [least, most] = [Math.min(...balances), Math.max(...balances)];
  const reserveNear =
    !!data.reserve && Math.max(least - data.reserve, data.reserve - most, 0) <= Math.max(most - least, 1);
  const monthlyNet = data.assumes.income - data.assumes.bills - data.assumes.other;
  return (
    <Card
      title={t('title')}
      subtitle={read.failed ? <ReadFailed what={t('readWhat')} onRetry={read.retry} /> : undefined}
      notes={[
        t('subtitle', { days: data.days }),
        t('assumes', {
          income: format(data.assumes.income),
          bills: format(data.assumes.bills),
          other: format(data.assumes.other),
          start: format(data.start),
        }),
        data.accounts?.length ? t('byAccount.note') : '',
      ]}
      action={
        <Segmented
          label={t('length')}
          value={String(days)}
          onChange={v => setDays(Number(v))}
          options={DAYS.map(n => ({ value: String(n), label: t('days', { count: n }) }))}
        />
      }
    >
      {/* One answer, what it rests on, then the line: the first day short if there is one, else the lowest point. */}
      <div className="stats answer">
        <Stat
          className="stat-answer"
          label={t(data.firstNegative ? 'shortFrom' : data.partial ? 'lowestKnown' : 'lowest')}
          value={data.firstNegative ? shortDate(data.firstNegative.date) : format(data.lowest.balance)}
          // Pressing it opens how cash gets there: what comes in and goes out by that day.
          explain={
            data.toLowest
              ? { label: te(data.partial ? 'forecast.titleKnown' : 'forecast.open'), onOpen: () => setExplaining(true) }
              : undefined
          }
          hint={
            data.partial ? (
              t('knownOnly')
            ) : (
              <>
                {/* Below zero is a fact; anything above it is said as such, not graded against a made-up threshold. */}
                <span className="risk-badge">
                  {data.lowest.balance < 0
                    ? t('belowZero')
                    : thin
                      ? t('belowReserve')
                      : data.reserve
                        ? t('aboveReserve')
                        : t('aboveZero')}
                </span>{' '}
                {data.firstNegative
                  ? t('lowestAt', { amount: format(data.lowest.balance), date: shortDate(data.lowest.date) })
                  : t('expectedOn', { date: shortDate(data.lowest.date) })}
              </>
            )
          }
        />
        <Stat
          label={t('projected')}
          value={format(data.end.balance)}
          hint={t('by', { date: shortDate(data.end.date) })}
        />
        <Stat
          label={t('pace')}
          value={data.lacks?.flows ? '—' : format(monthlyNet, undefined, { sign: true })}
          hint={t('paceNote')}
        />
      </div>
      {explaining && <ForecastLowExplain forecast={data} onClose={() => setExplaining(false)} />}

      {data.firstNegative && (
        <div className="alert warning" role="alert">
          {t('warning', { date: shortDate(data.firstNegative.date) })}
        </div>
      )}

      {thin && (
        <div className="alert warning" role="alert">
          {t('reserveWarning', { date: shortDate(thin.date), reserve: format(data.reserve!) })}
        </div>
      )}

      <LinesChart
        projected
        floor={null}
        format={format}
        // The axis reads at a glance, as other charts' do: whole, compact amounts.
        axisFormat={n => format(n, undefined, { compact: true })}
        labels={data.points.map(p => shortDate(p.date))}
        dates={data.points.map(p => p.date)}
        label={t('series')}
        series={[
          { key: 'cash', label: t('series'), color: 'var(--data)', values: data.points.map(p => p.balance) },
          // What the accounts are meant to keep, as a level to read the line against.
          ...(reserveNear
            ? [
                {
                  key: 'reserve',
                  label: t('reserveLine'),
                  color: 'var(--text-3)',
                  values: data.points.map(() => data.reserve!),
                  dashed: true,
                },
              ]
            : []),
        ]}
      />

      <div className="forecast-chips">
        <span className="forecast-chip">{t('incomeChip', { amount: format(data.assumes.income) })}</span>
        <span className="forecast-chip">{t('billsChip', { amount: format(data.assumes.bills) })}</span>
        <span className="forecast-chip">{t('otherChip', { amount: format(data.assumes.other) })}</span>
        <span className="forecast-chip">{t('startsFrom', { amount: format(data.start) })}</span>
        {!!data.reserve && <span className="forecast-chip">{t('keepChip', { amount: format(data.reserve) })}</span>}
      </div>

      {data.usable && <UsableCash usable={data.usable} />}

      {(data.stale.length > 0 ||
        data.left.length > 0 ||
        data.lacks?.flows ||
        !!data.unknown?.length ||
        !!data.freed?.length) && (
        <p className="form-hint">
          {sentencesText([
            data.stale.length > 0 &&
              t('outOfDate', { list: data.stale.map(a => `${a.name} (${shortDate(a.asOf)})`).join(', ') }),
            data.left.length > 0 && t('leftOut', { list: data.left.join(', ') }),
            !!data.unknown?.length && t('leftUnknown', { list: data.unknown.join(', ') }),
            data.lacks?.flows && t('flowsLeft'),
            !!data.freed?.length &&
              t('freed', {
                list: data.freed.map(f => `${f.name} (${format(f.amount)}, ${shortDate(f.date)})`).join(', '),
              }),
          ])}
        </p>
      )}
      {/* Account by account, when there is more than one, or the only one would fall short or under what it keeps. */}
      {data.accounts && (data.accounts.length > 1 || data.accounts.some(a => a.short || a.under)) && (
        <section className="forecast-accounts" aria-label={t('byAccount.title')}>
          <h3>{t('byAccount.title')}</h3>
          <ul>
            {data.accounts.map(a => (
              <li key={a.id} className={a.short ? 'short' : a.under ? 'under' : undefined}>
                <span className="forecast-account-name">
                  <strong>{a.name}</strong>
                  <small className="muted">
                    {factsText([
                      a.arrives
                        ? t('byAccount.arrives', { amount: format(a.arrives.amount), date: shortDate(a.arrives.date) })
                        : factsText([
                            // Each said only when there is some: no "€0.00 of income".
                            a.bills && t('byAccount.bills', { amount: format(a.bills) }),
                            a.income && t('byAccount.income', { amount: format(a.income) }),
                            a.cards && t('byAccount.cards', { cards: format(a.cards) }),
                            a.loans && t('byAccount.loans', { loans: format(a.loans) }),
                            a.movedIn && t('byAccount.movedIn', { amount: format(a.movedIn) }),
                            a.movedOut && t('byAccount.movedOut', { amount: format(a.movedOut) }),
                          ]) || t('byAccount.still'),
                      !!a.reserve && !a.short && !a.under && t('byAccount.keeps', { reserve: format(a.reserve) }),
                    ])}
                  </small>
                </span>
                <Sparkline
                  values={a.balances}
                  fit
                  baseline={a.short ? 0 : a.under ? a.reserve! : null}
                  color={a.short ? 'var(--negative)' : a.under ? 'var(--warning)' : 'var(--data)'}
                  label={t('byAccount.line', { name: a.name, start: format(a.start), end: format(a.end) })}
                />
                <span className="forecast-account-figures">
                  <strong className={`num${a.end < 0 ? ' negative' : ''}`}>{format(a.end)}</strong>
                  <small className="muted num">{t('byAccount.from', { start: format(a.start) })}</small>
                </span>
                {!a.short && a.under && (
                  <span className="forecast-account-short under" role="status">
                    {t('byAccount.under', {
                      reserve: format(a.reserve!),
                      date: shortDate(a.under.date),
                      amount: format(a.reserve! - a.lowest.balance),
                      day: shortDate(a.lowest.date),
                    })}
                  </span>
                )}
                {a.short && (
                  <span className="forecast-account-short" role="status">
                    {t('byAccount.short', {
                      date: shortDate(a.short.date),
                      amount: format(Math.abs(a.lowest.balance)),
                      day: shortDate(a.lowest.date),
                    })}
                  </span>
                )}
                {/* What would cover it: to this account, by the day it runs out, for what is missing. */}
                {(a.short || a.under) && another && (
                  <button
                    className="text-button forecast-account-plan"
                    onClick={() =>
                      setDraft(
                        a.short
                          ? { to: a.id, date: a.short.date, amount: Math.abs(a.lowest.balance) }
                          : { to: a.id, date: a.under!.date, amount: a.reserve! - a.lowest.balance },
                      )
                    }
                  >
                    {t('transfers.planFor')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {apart.length > 0 && <p className="form-hint">{t('byAccount.apart', { list: apart.join(', ') })}</p>}
        </section>
      )}
      <PlannedTransfers transfers={data.transfers ?? []} draft={draft} onDraft={setDraft} onChanged={read.retry} />
      {(!!data.income?.length || !!data.incomeHidden?.length) && (
        <details className="forecast-income">
          <summary>{t('incomeCounted')}</summary>
          <ul>
            {data.income?.map(item => (
              <li key={item.id}>
                <span>{t('aMonth', { name: item.name, amount: format(item.monthly) })}</span>
                <button className="text-button" onClick={() => void mark(item.id, false)}>
                  {t('notRegular')}
                </button>
              </li>
            ))}
            {data.incomeHidden?.map(item => (
              <li key={item.id} className="muted">
                <span>{t('notCounted', { name: item.name })}</span>
                <button className="text-button" onClick={() => void mark(item.id, true)}>
                  {t('countAgain')}
                </button>
              </li>
            ))}
          </ul>
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
        </details>
      )}
      {(!!data.cards?.length || !!data.cardsUnknown?.length) && (
        <details className="forecast-income">
          <summary>{t('cardsCounted')}</summary>
          <ul>
            {data.cards?.map(card => (
              <li key={card.id}>
                <span>
                  {sentencesText([
                    t(card.from === 'set' ? 'cardDaySet' : 'cardDayLearned', { name: card.name, day: card.day }),
                    card.due[0] &&
                      t(card.pays === 'balance' ? 'nextDueWhole' : 'nextDue', {
                        date: shortDate(card.due[0].date),
                        amount: format(card.due[0].amount),
                      }),
                    card.payer
                      ? t(card.payer.from === 'set' ? 'cardPayerSet' : 'payerLearned', { account: card.payer.name })
                      : t('cardPayerUnknown'),
                  ])}
                </span>
              </li>
            ))}
            {data.cardsUnknown?.map(card => (
              <li key={card.id} className="muted">
                <span>{t('cardUnknown', { name: card.name })}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {(!!data.loans?.length || !!data.loansUnknown?.length) && (
        <details className="forecast-income">
          <summary>{t('loansCounted')}</summary>
          <ul>
            {data.loans?.map(loan => (
              <li key={loan.id}>
                <span>
                  {sentencesText([
                    t('loanFromLearned', { name: loan.name }),
                    loan.due[0] &&
                      t('nextDue', { date: shortDate(loan.due[0].date), amount: format(loan.due[0].amount) }),
                    loan.payer
                      ? t(loan.payer.from === 'set' ? 'loanPayerSet' : 'payerLearned', { account: loan.payer.name })
                      : t('loanPayerUnknown'),
                  ])}
                </span>
              </li>
            ))}
            {data.loansUnknown?.map(loan => (
              <li key={loan.id} className="muted">
                <span>{t('loanUnknown', { name: loan.name })}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** The runway read whole, for a card that says when it failed. */
export function useRunwayRead() {
  const { workspace, revision } = useData();
  const { currency } = usePreferences();
  // The read waits for a workspace rather than failing.
  return useRead(
    () => (workspace ? getRunway(currency) : new Promise<CashRunway | null>(() => {})),
    [currency, Boolean(workspace)],
    () => (workspace ? (peek<CashRunway | null>('runway', { currency }) ?? null) : null),
    [revision],
  );
}

/** One decimal under two years; whole months and years are enough beyond that. */
function runwayText(t: TFunction<'forecast'>, months: number) {
  if (months >= 24) return t('years', { years: formatNumber(months / 12) });
  const rounded = months < 10 ? Math.round(months * 10) / 10 : Math.round(months);
  return t('months', { count: rounded });
}

/** How long money lasts, as far as it is known: at least that long without some cash, unknown without some spending. */
function runwaySaid(t: TFunction<'forecast'>, data: CashRunway, months: number, least?: boolean) {
  if (data.lacks?.spending) return t('runwayUnknown');
  return least ? t('atLeast', { runway: runwayText(t, months) }) : runwayText(t, months);
}

/** The runway on a scale to a year, with the marks people compare against; at least that long isn't graded low. */
function RunwayGauge({ data }: { data: CashRunway }) {
  const { t } = useTranslation('forecast');
  const { months } = data;
  if (data.lacks?.spending) return null;
  return (
    <>
      <span
        className="runway-gauge"
        role="img"
        aria-label={t('gauge', { runway: runwaySaid(t, data, months, data.lacks?.cash) })}
      >
        <i
          className={months >= 6 ? 'good' : data.lacks?.cash ? 'least' : months < 3 ? 'low' : 'mid'}
          style={{ width: `${Math.min(100, (months / 12) * 100)}%` }}
        />
        {[3, 6].map(mark => (
          <b key={mark} style={{ insetInlineStart: `${(mark / 12) * 100}%` }} />
        ))}
      </span>
      <span className="runway-scale" aria-hidden="true">
        {[
          [0, '0'],
          [25, t('scale3')],
          [50, t('scale6')],
          [100, t('scaleYear')],
        ].map(([at, text]) => (
          <span key={text} style={{ insetInlineStart: `${at}%` }}>
            {text}
          </span>
        ))}
      </span>
    </>
  );
}

/** What the runway counts and what it couldn't, shown only when there is something to say. */
function RunwayBasis({ data }: { data: CashRunway }) {
  const { t } = useTranslation('forecast');
  const { format } = usePreferences();
  const said = sentencesText([
    data.loans && t('withLoans', { amount: format(data.loans) }),
    !!data.loansUnknown?.length &&
      t('runwayLoansUnknown', { list: data.loansUnknown.map(loan => loan.name).join(', ') }),
    !!data.left?.length && t('leftOut', { list: data.left.join(', ') }),
    !!data.unknown?.length && t('leftUnknown', { list: data.unknown.join(', ') }),
    data.lacks?.spending && t('flowsLeft'),
  ]);
  return said ? <p className="form-hint">{said}</p> : null;
}

export function RunwayDetails({ data }: { data: CashRunway }) {
  const { t } = useTranslation('forecast');
  const { format } = usePreferences();
  return (
    <>
      <div className="runway">
        <strong className="num">{runwaySaid(t, data, data.months, data.lacks?.cash)}</strong>
        <RunwayGauge data={data} />
      </div>
      {/* Cash alone first; selling investments is a separate, broader case on its own line. */}
      <p className="form-hint">{t('cashDivided', { cash: format(data.cash), monthly: format(data.monthly) })}</p>
      {data.investments > 0 && !data.lacks?.spending && (
        <p className="runway-also">
          {t('withInvestments', {
            runway: runwaySaid(t, data, data.withInvestments, data.lacks?.cash || data.lacks?.investments),
          })}
        </p>
      )}
      <RunwayBasis data={data} />
    </>
  );
}

export function RunwayCard() {
  const { t } = useTranslation('forecast');
  const { format } = usePreferences();
  const { data, failed, reading, retry } = useRunwayRead();
  if (!data) {
    if (reading) return null;
    return (
      <Card title={t('runwayTitle')}>
        {failed ? <ReadFailed what={t('runwayReadWhat')} onRetry={retry} /> : <p>{t('runwayNeeds')}</p>}
      </Card>
    );
  }
  return (
    <Card title={t('runwayTitle')} notes={[t('runwaySubtitle')]}>
      {failed && <ReadFailed what={t('runwayReadWhat')} onRetry={retry} />}
      <div className="stats answer">
        <Stat
          className="stat-answer"
          label={t('runwayCash')}
          value={runwaySaid(t, data, data.months, data.lacks?.cash)}
          hint={t('cashDivided', { cash: format(data.cash), monthly: format(data.monthly) })}
        />
        {data.investments > 0 && !data.lacks?.spending && (
          <Stat
            label={t('runwayWith')}
            value={runwaySaid(t, data, data.withInvestments, data.lacks?.cash || data.lacks?.investments)}
          />
        )}
      </div>
      {!data.lacks?.spending && (
        <div className="runway">
          <RunwayGauge data={data} />
        </div>
      )}
      <RunwayBasis data={data} />
    </Card>
  );
}
