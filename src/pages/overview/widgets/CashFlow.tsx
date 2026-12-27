// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Money in and out this period, with what was kept.
import '../../../i18n/text/overview';

import { ArrowLeftRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useCashflowState } from '../../../app/useCashflow';
import { useWaitingSources } from '../../../app/useWaitingSources';
import { LoadState } from '../../../components/ui/LoadState';
import { PendingFlow, useBarWidth } from '../../../components/ui/ui';
import { toneOf } from '../../../lib/numbers.mjs';
import { type WidgetDefinition } from './index';
import { Head, PAGE } from './shared';

function CashFlowWidget() {
  const { t } = useTranslation('overview');
  const { workspace } = useData();
  const { format, hidden, share } = usePreferences();
  const waiting = useWaitingSources();
  const barWidth = useBarWidth();
  const { data, updating, error, retry } = useCashflowState();
  // Another period's figures never stand under this one: while it loads their places are held, and a failure says so.
  const m = updating || error ? null : data;
  if (!workspace?.transactionCount) {
    // A heading, one line and the one thing to do; a bank that is connected and waiting says so instead.
    return (
      <Head
        title={t('cashflow.title')}
        subtitle={waiting ? t('cashflow.waiting') : t('cashflow.none')}
        to="sources"
        label={waiting ? t('cashflow.finish') : t('cashflow.connect')}
      />
    );
  }
  if (!m) {
    return (
      <>
        <Head
          title={t('cashflow.title')}
          loading={!error}
          failed={error ? { what: t('cashflow.readWhat'), retry } : undefined}
        />
        {!error && data && (
          <div className="card-body stack" aria-busy="true">
            <div className="flow-bar" />
            <div className="flow-legend">
              {(['in', 'out', 'kept'] as const).map(name => (
                <span key={name}>
                  <i className={`flow-dot ${name}`} />
                  {t(`cashflow.${name}`)} <LoadState kind="line" label={t(`cashflow.${name}`)} />
                </span>
              ))}
            </div>
          </div>
        )}
      </>
    );
  }
  // A payment no rate converts leaves the totals partial: what was kept, and its share, are unknown.
  const missing = m.unconverted ?? 0;
  const base = Math.max(m.income, m.spending, 1);
  const kept = Math.max(0, m.saved);
  return (
    <>
      <Head
        title={t('cashflow.title')}
        subtitle={missing ? t('flow.leftOut', { count: missing }) : undefined}
        to="cash-flow"
        label={t('cashflow.month')}
      />
      <div className="card-body stack">
        {!missing && !hidden && (
          <div
            className="flow-bar"
            role="img"
            aria-label={t('cashflow.bar', {
              income: format(m.income),
              spending: format(m.spending),
              saved: format(m.saved),
            })}
          >
            <i className="flow-out" style={{ width: barWidth(m.spending, base) }} />
            {kept > 0 && <i className="flow-kept" style={{ width: barWidth(kept, base) }} />}
          </div>
        )}
        <div className="flow-legend">
          <span>
            <i className="flow-dot in" />
            {t('cashflow.in')} <strong className="num">{format(m.income)}</strong>
          </span>
          <span>
            <i className="flow-dot out" />
            {t('cashflow.out')} <strong className="num">{format(m.spending)}</strong>
          </span>
          <span>
            <i className={`flow-dot ${missing || m.saved >= 0 ? 'kept' : 'over'}`} />
            {missing || m.saved >= 0 ? t('cashflow.kept') : t('cashflow.overspent')}{' '}
            {missing ? (
              <strong>{t('flow.unknown')}</strong>
            ) : (
              <strong className={`num ${toneOf(m.saved) ?? ''}`}>{format(Math.abs(m.saved))}</strong>
            )}
            {!missing && m.savingsRate !== null && m.saved >= 0 && (
              <span className="chip">{share(m.savingsRate, 0)}</span>
            )}
          </span>
        </div>
        <PendingFlow pending={m.pending} format={format} />
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'cashflow',
  icon: ArrowLeftRight,
  component: CashFlowWidget,
  w: 6,
  h: 10,
  page: PAGE.cashFlow,
};
