// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The portfolio's drawdown and concentration, against its rules.
import '../../../i18n/text/overview';

import { AlertCircle, CircleCheck, HelpCircle, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useRead } from '../../../app/useRead';
import { MiniMeter } from '../../../components/charts/Mini';
import { Sparkline } from '../../../components/charts/Sparkline';
import { LoadState } from '../../../components/ui/LoadState';
import { Stat } from '../../../components/ui/ui';
import { getRisk, peek, type RiskResult } from '../../../lib/api';
import { formatNumber, formatPercent, maskPercents, SHARE_CHECKS } from '../../../lib/numbers.mjs';
import { type WidgetDefinition } from './index';
import { Head, PAGE } from './shared';

/** How many checks the card has room for. */
const SHOWN = 2;

function RiskWidget() {
  const { t } = useTranslation('overview');
  const { workspace, revision } = useData();
  const { currency, hidden } = usePreferences();
  // A share of what you own is hidden with amounts.
  const said = (check: { id: string }, text: string) =>
    hidden && SHARE_CHECKS.includes(check.id) ? maskPercents(text) : text;
  const read = useRead(
    () => getRisk({ currency }),
    [currency],
    () => peek<RiskResult>('risk', { currency }) ?? null,
    [Boolean(workspace), revision],
  );
  const data = read.data;
  if (read.failed && !data) {
    return <Head title={t('risk.title')} failed={{ what: t('risk.readWhat'), retry: read.retry }} to="investments" />;
  }

  if (!data) {
    return (
      <>
        <Head title={t('risk.title')} to="investments" loading />
        <div className="card-body">
          <LoadState kind="chart" label={t('risk.title')} />
        </div>
      </>
    );
  }

  if (!data.drawdown && !data.checks.length) {
    return (
      <>
        <Head title={t('risk.title')} subtitle={t('risk.lastYear')} to="investments" />
        <div className="card-body">
          <p className="chart-empty">{t('risk.notEnough')}</p>
        </div>
      </>
    );
  }

  const fall = data.drawdown;
  const vol = data.volatility;
  const attentionCount = data.checks.filter(c => c.look).length;
  // What needs a look comes first, then what couldn't be checked; the healthy ones fill what room is left.
  const rank = (check: RiskResult['checks'][number]) => (check.look ? 0 : check.unknown ? 1 : 2);
  const ranked = [...data.checks].sort((a, b) => rank(a) - rank(b));
  const uncheckedLeft = ranked.slice(SHOWN).filter(check => !check.look && check.unknown).length;
  const checksList = data.checks.length > 0 && (
    <>
      <ul className="risk-checks">
        {ranked.slice(0, SHOWN).map(check => (
          <li key={check.id} className={check.look ? 'look' : ''}>
            {check.look ? (
              <AlertCircle size={15} />
            ) : check.unknown ? (
              <HelpCircle size={15} />
            ) : (
              <CircleCheck size={15} />
            )}
            <span>
              <strong>{said(check, check.title)}</strong>
              <small className={check.look || check.unknown ? undefined : 'sr-only'}>{said(check, check.detail)}</small>
            </span>
          </li>
        ))}
      </ul>
      {uncheckedLeft > 0 && <p className="muted">{t('risk.unchecked', { count: uncheckedLeft })}</p>}
    </>
  );

  return (
    <>
      <Head
        title={t('risk.title')}
        subtitle={attentionCount > 0 ? t('risk.review', { count: attentionCount }) : t('risk.healthy')}
        to="investments"
      />
      <div className="card-body">
        {/* A rule that needs a look leads; the readings below describe the past and grade nothing. */}
        {attentionCount > 0 && checksList}
        {/* Each reading against its own scale. */}
        <div className="risk-widget-stats">
          {fall && (
            <Stat
              label={t('risk.fall')}
              value={formatPercent(fall.percent)}
              tone={fall.percent < -15 ? 'negative' : undefined}
              hint={fall.recovered ? t('risk.recovered') : t('risk.unrecovered')}
              visual={
                fall.series && fall.series.length > 2 ? (
                  <Sparkline
                    values={fall.series.map(p => p.percent)}
                    fit
                    color="var(--negative)"
                    label={t('risk.fall')}
                  />
                ) : (
                  <MiniMeter
                    value={Math.abs(fall.percent)}
                    max={50}
                    tone={fall.percent < -15 ? 'negative' : 'warning'}
                  />
                )
              }
            />
          )}
          {vol && (
            <Stat
              label={t('risk.swings')}
              info={t('risk.swingsInfo')}
              value={formatPercent(vol.percent)}
              hint={vol.percent > 20 ? t('risk.high') : vol.percent < 10 ? t('risk.low') : t('risk.moderate')}
              visual={
                <MiniMeter value={vol.percent} max={40} guide={20} tone={vol.percent > 20 ? 'warning' : undefined} />
              }
            />
          )}
          {vol?.sharpe != null && (
            <Stat
              label={t('risk.sharpe')}
              info={t('risk.sharpeInfo')}
              value={formatNumber(vol.sharpe, 2)}
              hint={vol.sharpe >= 1 ? t('risk.high') : t('risk.moderate')}
              visual={
                <MiniMeter
                  value={Math.max(0, vol.sharpe)}
                  max={2}
                  guide={1}
                  tone={vol.sharpe >= 1 ? 'positive' : undefined}
                />
              }
            />
          )}
        </div>
        {attentionCount === 0 && checksList}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'risk',
  icon: ShieldCheck,
  component: RiskWidget,
  w: 6,
  h: 10,
  page: PAGE.investments,
};
