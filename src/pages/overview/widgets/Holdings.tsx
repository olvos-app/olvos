// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The largest holdings, with today's value and the gain on each.
import '../../../i18n/text/overview';

import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { HoldingAvatar } from '../../../components/identity/Avatar';
import { Empty } from '../../../components/ui/ui';
import { combinedHoldings, pnlPercent } from '../../../lib/investments';
import { formatPercent, toneOf } from '../../../lib/numbers.mjs';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, PAGE, ROWS, rowsOption, useInsightsFailed, type WidgetProps } from './shared';

function HoldingsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format, share } = usePreferences();
  const rows = combinedHoldings(model.investments, model.insightsFor, model.value);
  // Shares are of the whole: none while a holding has no value today.
  const total = rows.some(r => r.value === null) ? null : rows.reduce((s, r) => s + (r.value ?? 0), 0);
  const { navigate } = useRoute();
  const failed = useInsightsFailed();
  if (failed) return <Head title={t('holdings.title')} failed={failed} to="investments" label={t('holdings.all')} />;
  const leftOut = model.totals.unconverted.filter(a => a.kind === 'Investments' || a.kind === 'Crypto').length;
  return (
    <>
      <Head
        title={t('holdings.title')}
        subtitle={t('holdings.count', { count: rows.length })}
        to="investments"
        label={t('holdings.all')}
      />
      <div className="list" style={{ paddingTop: 8 }}>
        {rows.slice(0, rowsOption(options)).map(h => {
          const pct = pnlPercent(h.pnl, h.invested);
          return (
            <button className="list-row" key={h.key} onClick={() => navigate('investments', 'holding', { key: h.key })}>
              <HoldingAvatar
                symbol={h.symbol}
                name={h.name}
                crypto={h.assetClass === 'Crypto'}
                isin={h.isin}
                exchange={h.exchange}
              />
              <span className="grow">
                <strong>{h.symbol || h.name}</strong>
                <small>
                  {h.symbol && h.symbol !== h.name
                    ? h.name
                    : h.sources
                        .map(s => s.name)
                        .filter(n => n !== h.name)
                        .join(', ')}
                </small>
              </span>
              <span className="share hide-sm">
                {h.value !== null && total ? <small>{share((h.value / total) * 100)}</small> : null}
              </span>
              <span className="end">
                <strong>{h.value === null ? '—' : format(h.value)}</strong>
                {pct !== null && <small className={toneOf(pct, 0.05)}>{formatPercent(pct, 1, { sign: true })}</small>}
              </span>
            </button>
          );
        })}
        {!rows.length && !leftOut && <Empty title={t('holdings.none')}>{t('holdings.noneHint')}</Empty>}
        <LeftOut count={leftOut} />
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'holdings',
  icon: Layers,
  component: HoldingsWidget,
  w: 6,
  h: 13,
  options: [ROWS],
  page: PAGE.investments,
};
