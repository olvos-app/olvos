// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How net worth spreads across sources.
import '../../../i18n/text/overview';

import { PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useModel } from '../../../app/useModel';
import { Bar, Empty } from '../../../components/ui/ui';
import { accountValue } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, rowsOption, type WidgetProps } from './shared';

const BY_HAND = Symbol('by hand');

function SourcesDistributionWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format, shareNumber } = usePreferences();
  const held = new Map<string | typeof BY_HAND, number>();
  for (const account of model.workspace.accounts) {
    if (account.kind === 'Debt') continue;
    const value = accountValue(account, model.value);
    if (value === null || value <= 0) continue;
    // An account added by hand with no provider named isn't held at one called "Manual": it is kept by hand.
    const name = !account.institution || account.institution === 'Manual' ? BY_HAND : account.institution;
    held.set(name, (held.get(name) ?? 0) + value);
  }
  const rows = [...held].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  const max = Math.max(1, ...rows.map(r => r.value));
  const providers = rows.filter(r => typeof r.name === 'string').length;
  const leftOut = model.totals.unconverted.filter(a => a.kind !== 'Debt').length;
  const unknown = model.totals.unknown.filter(a => a.kind !== 'Debt').length;
  return (
    <>
      <Head
        title={t('held.title')}
        subtitle={
          !rows.length
            ? undefined
            : providers
              ? t('held.across', { amount: format(total), count: providers })
              : t('held.allByHand', { amount: format(total) })
        }
        to="sources"
      />
      <div className="list" style={{ paddingTop: 8 }}>
        {rows.slice(0, rowsOption(options)).map(r => (
          <div className="list-row" key={typeof r.name === 'string' ? r.name : ''}>
            <span className="grow">
              <strong>{typeof r.name === 'string' ? r.name : t('held.byHand')}</strong>
              <small>{t('held.share', { percent: shareNumber(Math.round((r.value / total) * 1000) / 10) })}</small>
            </span>
            <span className="hide-sm" style={{ width: 90 }}>
              <Bar value={r.value} max={max} />
            </span>
            <span className="end">
              <strong>{format(r.value)}</strong>
            </span>
          </div>
        ))}
        <LeftOut count={leftOut} unknown={unknown} />
        {!rows.length && !leftOut && !unknown && <Empty title={t('held.none')}>{t('held.noneHint')}</Empty>}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'sources-distribution',
  icon: PlugZap,
  component: SourcesDistributionWidget,
  w: 12,
  h: 12,
};
