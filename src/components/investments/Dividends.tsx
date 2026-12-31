// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Income as received, announced and estimated, never added together. Estimates need a full year of history;
// accounts without it are named, not guessed at.
import '../../i18n/text/dividends';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { formatPeriod, localDate } from '../../../shared/core/period.mjs';
import { announcedPayments } from '../../../shared/investments/exposure.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type DividendsResult, getDividends, peek } from '../../lib/api';
import { monthShort, monthYear } from '../../lib/dates';
import type { Holding } from '../../lib/investments';
import { shortDate } from '../../lib/model';
import { formatNumber } from '../../lib/numbers.mjs';
import { MonthBars } from '../charts/MonthBars';
import { Identity } from '../identity/Identity';
import { Bar, Card, InfoTip, ReadFailed, Segmented } from '../ui/ui';

function Bars({
  rows,
  estimate,
  format,
  onPin,
}: {
  rows: { month: string; amount: number }[];
  estimate?: boolean;
  format: (n: number) => string;
  onPin?: (month: string | null) => void;
}) {
  const { t } = useTranslation('dividends');
  return (
    <MonthBars
      months={rows.map(r => ({
        id: r.month,
        short: monthShort(r.month),
        long: monthYear(r.month),
        bars: [{ label: estimate ? t('estimatedIncome') : t('receivedIncome'), value: r.amount, tone: 'up' }],
      }))}
      format={format}
      onPin={onPin}
      styles={['columns', 'table']}
    />
  );
}

type AnnouncedPayment = {
  holding: Holding;
  name: string;
  exDate: string;
  payDate: string;
  currency: string;
  amount: string | null;
  unknown: string | null;
};
type View = 'received' | 'announced' | 'estimated';

function Announced({ holdings }: { holdings: Holding[] }) {
  const { t } = useTranslation('dividends');
  const { format } = usePreferences();
  const payments = announcedPayments(holdings, localDate(), currencies) as AnnouncedPayment[];
  const months = [...new Set(payments.map(p => p.payDate.slice(0, 7)))];
  return (
    <div className="stack">
      {months.map(month => (
        <section key={month} aria-label={monthYear(month)}>
          <h3>{monthYear(month)}</h3>
          <ul className="fee-list research-list">
            {payments
              .filter(p => p.payDate.startsWith(month))
              .map((p, i) => (
                <li key={`${p.holding.key}:${i}`}>
                  <span>
                    <strong>{p.name}</strong>
                    <small>{t('exPays', { ex: shortDate(p.exDate), pay: shortDate(p.payDate) })}</small>
                  </span>
                  <span className="num">
                    {p.amount === null ? t('amountUnknown') : format(Number(p.amount), p.currency)}
                    <small>{p.unknown ?? t('beforeTax', { currency: p.currency })}</small>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The biggest payers shown by name; the rest are counted, so the card stays short. */
const TOP_PAYERS = 4;

export function Dividends({ accountId, holdings = [] }: { accountId?: string; holdings?: Holding[] }) {
  const { t } = useTranslation('dividends');
  const { period, revision } = useData();
  const { currency, format } = usePreferences();
  const { data, failed, retry } = useRead(
    () => getDividends({ from: period.start, to: period.end, accountId, currency }),
    [period.start, period.end, accountId, currency],
    () => peek<DividendsResult>('dividends', { from: period.start, to: period.end, accountId, currency }) ?? null,
    [revision],
  );
  const [chosen, setChosen] = useState<View | null>(null);
  // A month kept selected on the chart: the payers list then shows that month instead of the whole period.
  const [month, setMonth] = useState<string | null>(null);
  const upcoming = announcedPayments(holdings, localDate(), currencies).length;
  const views: { value: View; label: string }[] = [
    // Payments all without a rate still show the card, with only the line naming them: never a total of zero.
    ...(data?.any || data?.unconverted ? [{ value: 'received' as View, label: t('received') }] : []),
    ...(upcoming ? [{ value: 'announced' as View, label: t('announced', { count: upcoming }) }] : []),
    ...(data?.next.length ? [{ value: 'estimated' as View, label: t('estimated') }] : []),
  ];
  if (!views.length) {
    return failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={retry} />
      </Card>
    ) : null;
  }
  const view = views.find(v => v.value === chosen)?.value ?? views[0].value;
  const picked = month ? data?.past.find(m => m.month === month) : undefined;
  const payers = picked ? picked.payers : (data?.holdings ?? []);
  const most = Math.max(0, ...payers.slice(0, TOP_PAYERS).map(h => h.amount));
  return (
    <Card
      title={t('title')}
      subtitle={view === 'received' ? undefined : t(`meaning.${view}`)}
      action={
        views.length > 1 && <Segmented<View> label={t('view')} value={view} options={views} onChange={setChosen} />
      }
    >
      {/* A refresh that failed keeps the last figures, said so beside them. */}
      {failed && <ReadFailed what={t('readWhat')} onRetry={retry} />}
      {view === 'received' && data?.any && (
        <>
          {/* The answer first: this period's total and who paid it, with the year beside them where there is room. */}
          <div className="income-body">
            <div className="income-grid">
              <div className="income-summary">
                <div className="performance">
                  <div>
                    {/* The period by name ("October 2026"), so the figure says what it covers. */}
                    <small>{formatPeriod(period, t('allTime'))}</small>
                    <strong className="num">{format(data.received)}</strong>
                    {data.taxes > 0 && <small>{t('taxWithheld', { amount: format(data.taxes) })}</small>}
                    {data.yieldOnCost !== null && (
                      <small>
                        {t('onCostOf', { value: formatNumber(data.yieldOnCost) })}{' '}
                        <InfoTip label={t('onCost')}>{t('onCostHint')}</InfoTip>
                      </small>
                    )}
                  </div>
                </div>
                {(picked || payers.length > 0) && (
                  <div className="income-payers">
                    <h3>{picked ? t('paidIn', { month: monthYear(picked.month) }) : t('biggestPayers')}</h3>
                    {picked && (picked.incomplete || !payers.length) && (
                      <p className="muted">{t(picked.incomplete ? 'monthUnrated' : 'nothingPaid')}</p>
                    )}
                    <ul className="fee-list">
                      {payers.slice(0, TOP_PAYERS).map(h => (
                        // Drawn on one scale like the costliest holdings under Fees, in the colour of income above.
                        <li key={h.name} className={h.identity ? 'bar-row fee-security' : 'bar-row'}>
                          {h.identity ? <Identity security={h.identity} size={24} /> : <span>{h.name}</span>}
                          <strong className="num">{format(h.amount)}</strong>
                          <Bar value={Math.max(0, h.amount)} max={most} color="var(--positive)" />
                        </li>
                      ))}
                    </ul>
                    {payers.length > TOP_PAYERS && (
                      <p className="form-hint">{t('morePayers', { count: payers.length - TOP_PAYERS })}</p>
                    )}
                  </div>
                )}
              </div>
              <div className="income-months">
                <h3>{t('last12')}</h3>
                <Bars rows={data.past} format={format} onPin={setMonth} />
              </div>
            </div>
          </div>
        </>
      )}
      {view === 'announced' && <Announced holdings={holdings} />}
      {view === 'estimated' && data && (
        <>
          <div className="performance">
            <div>
              <small>{t('next12')}</small>
              <strong className="num">
                {t('about', { amount: format(data.estimate ?? 0, undefined, { compact: true }) })}
              </strong>
              {data.yield !== null && <small>{t('yieldOf', { yield: formatNumber(data.yield) })}</small>}
            </div>
          </div>
          <Bars rows={data.next} estimate format={format} />
        </>
      )}
      {view !== 'announced' && data && data.notEstimated.length > 0 && (
        <p className="form-hint">{t('noEstimate', { names: data.notEstimated.join(', ') })}</p>
      )}
      {view !== 'announced' && !!data?.unrated?.length && (
        <p className="form-hint">{t('noEstimateRate', { names: data.unrated.join(', ') })}</p>
      )}
      {view !== 'announced' && data && data.unconverted > 0 && (
        <p className="form-hint">{t('unconverted', { count: data.unconverted })}</p>
      )}
    </Card>
  );
}
