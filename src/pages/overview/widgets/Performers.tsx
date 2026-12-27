// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Realized gains over the period, by portfolio.
import '../../../i18n/text/overview';

import { Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useModel } from '../../../app/useModel';
import { Held } from '../../../components/ui/Held';
import { Bar } from '../../../components/ui/ui';
import { combinedRealized } from '../../../lib/investments';
import { formatNumber, toneOf } from '../../../lib/numbers.mjs';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, useInsightsFailed, type WidgetProps } from './shared';

function PerformersWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { insights } = useData();
  const { format } = usePreferences();
  const rows = combinedRealized(model.investments, model.insightsFor, model.value);
  const max = Math.max(1, ...rows.map(r => Math.abs(r.pnl ?? 0)));
  const failed = useInsightsFailed();
  // Until they are read nothing is known, which isn't "no gains".
  const reading = !insights || model.ratesPending;
  if (failed) return <Head title={t('performers.title')} failed={failed} to="investments" />;
  return (
    <>
      <Head title={t('performers.title')} to="investments" />
      <div className="list" style={{ paddingTop: 8 }}>
        {reading && (
          <Held label={t('performers.title')}>
            {Array.from({ length: Math.min(rowsOption(options), model.investments.length || 1) }, (_, i) => (
              <div className="list-row" key={i}>
                <span className="grow">
                  <strong>…</strong>
                  <small>…</small>
                </span>
              </div>
            ))}
          </Held>
        )}
        {(reading ? [] : rows).slice(0, rowsOption(options)).map(r => (
          <div className="list-row" key={r.name}>
            <span className="grow">
              <strong>{r.name}</strong>
              <small>
                {r.pnl === null
                  ? t('performers.unknown', { count: r.unknown })
                  : t('performers.trades', { count: r.trades, rate: formatNumber(r.winRate * 100, 0) })}
              </small>
            </span>
            <span className="hide-sm" style={{ width: 90 }}>
              {r.pnl !== null && <Bar value={Math.abs(r.pnl)} max={max} color={`var(--${toneOf(r.pnl) ?? 'data'})`} />}
            </span>
            <span className="end">
              {r.pnl === null ? (
                <strong>—</strong>
              ) : (
                <strong className={toneOf(r.pnl)}>{format(r.pnl, undefined, { sign: true })}</strong>
              )}
            </span>
          </div>
        ))}
        {!reading && !rows.length && <p className="widget-none">{t('performers.none')}</p>}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'performers',
  icon: Trophy,
  component: PerformersWidget,
  w: 6,
  h: 13,
  options: [ROWS],
  page: PAGE.investments,
};
