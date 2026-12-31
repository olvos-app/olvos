// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Risk over the last 12 months, with drawdowns and portfolio checks. Always a year, since a few weeks say little.
import '../../i18n/text/risk';

import * as Popover from '@radix-ui/react-popover';
import type { TFunction } from 'i18next';
import { AlertCircle, Check, CircleOff, HelpCircle, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { timePositions } from '../../../shared/markets/chart.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getRisk, peek, type RiskCheck, type RiskResult, saveRules } from '../../lib/api';
import { listText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { formatNumber, formatPercent, maskPercents, SHARE_CHECKS } from '../../lib/numbers.mjs';
import { Plot } from '../charts/Plot';
import { Button } from '../ui/primitives/button';
import { Bar, Card, InfoTip, ReadFailed, Stat, Switch } from '../ui/ui';

/** Where a figure sits on a simple scale, so a number reads as low, middle or high without explaining it. */
function Scale({
  value,
  max,
  marks,
  labels,
  higherIsBetter = false,
}: {
  value: number;
  max: number;
  marks: number[];
  labels: string[];
  higherIsBetter?: boolean;
}) {
  const at = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <span className="risk-scale" aria-hidden="true">
      <span className={`risk-scale-track${higherIsBetter ? ' better-high' : ''}`}>
        {marks.map(mark => (
          <b key={mark} style={{ insetInlineStart: `${(mark / max) * 100}%` }} />
        ))}
        {/* Kept inside the track at both ends, so a reading at the maximum doesn't poke out of it. */}
        <i style={{ insetInlineStart: `clamp(2px, ${at}%, calc(100% - 2px))` }} />
      </span>
      <span className="risk-scale-labels">
        {labels.map(label => (
          <span key={label}>{label}</span>
        ))}
      </span>
    </span>
  );
}

type T = TFunction<'risk'>;

function volatilityBadge(t: T, percent: number) {
  if (percent < 10) return { label: t('volatility.low'), tone: 'positive' as const };
  if (percent <= 20) return { label: t('volatility.moderate'), tone: 'neutral' as const };
  return { label: t('volatility.high'), tone: 'warning' as const };
}

function sharpeBadge(t: T, sharpe: number) {
  if (sharpe >= 1) return { label: t('sharpe.high'), tone: 'positive' as const };
  if (sharpe >= 0.5) return { label: t('sharpe.moderate'), tone: 'neutral' as const };
  return { label: t('sharpe.low'), tone: 'warning' as const };
}

export function Risk({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('risk');
  const { revision } = useData();
  const { currency } = usePreferences();
  const read = useRead(
    () => getRisk({ accountId, currency }),
    [accountId, currency],
    () => peek<RiskResult>('risk', { accountId, currency }) ?? null,
    [revision],
  );
  const data = read.data;

  if (!data) {
    return read.failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={read.retry} />
      </Card>
    ) : null;
  }
  const again = read.failed && <ReadFailed what={t('readWhat')} onRetry={read.retry} />;
  if (!data.drawdown && !data.checks.length) return again ? <Card title={t('title')}>{again}</Card> : null;

  const fall = data.drawdown;
  const vol = data.volatility;
  const chartSeries = fall?.series ?? [];
  const hasChart = chartSeries.length >= 2;
  const dates = chartSeries.map(p => p.date);
  const positions = hasChart ? timePositions(dates) : [];
  const values = chartSeries.map(p => p.percent);

  return (
    <Card
      title={t('title')}
      subtitle={data.included.length > 1 ? t('subtitleOf', { list: listText(data.included) }) : t('subtitle')}
      notes={[t('pastOnly')]}
    >
      {again}
      <div className="risk-dashboard">
        {fall && (
          <div className="stats answer">
            <Stat
              className="stat-answer"
              label={t('biggestFall')}
              info={t('biggestFallInfo')}
              value={formatPercent(fall.percent)}
              hint={
                fall.percent >= 0
                  ? t('noFalls')
                  : fall.recovered
                    ? t('fallRecovered', {
                        from: shortDate(fall.from),
                        to: shortDate(fall.to),
                        date: shortDate(fall.recovered),
                      })
                    : t('fallRange', { from: shortDate(fall.from), to: shortDate(fall.to) })
              }
            />
            <Stat
              label={t('belowHigh')}
              info={t('belowHighInfo')}
              value={formatPercent(fall.current)}
              hint={
                fall.current >= -0.5 ? t('atPeak') : fall.percent < 0 && !fall.recovered ? t('unrecovered') : undefined
              }
            />
          </div>
        )}

        {fall && vol && (
          <div className="risk-metrics-grid">
            <div className="risk-metric-card">
              <div className="risk-metric-header">
                <small>
                  {t('swings')} <InfoTip label={t('swingsLabel')}>{t('swingsInfo')}</InfoTip>
                </small>
                {(() => {
                  const badge = volatilityBadge(t, vol.percent);
                  return <span className={`risk-badge ${badge.tone}`}>{badge.label}</span>;
                })()}
              </div>
              <strong className="risk-metric-value num">{formatPercent(vol.percent)}</strong>
              <Scale value={vol.percent} max={30} marks={[10, 20]} labels={[t('calm'), t('moderate'), t('volatile')]} />
            </div>

            {vol.sharpe != null && (
              <div className="risk-metric-card">
                <div className="risk-metric-header">
                  <small>
                    {t('returnForRisk')}{' '}
                    <InfoTip label={t('returnForRiskLabel')}>
                      {t('returnForRiskInfo', { rate: vol.riskFreePercent })}
                    </InfoTip>
                  </small>
                  {(() => {
                    const badge = sharpeBadge(t, vol.sharpe);
                    return <span className={`risk-badge ${badge.tone}`}>{badge.label}</span>;
                  })()}
                </div>
                <strong className="risk-metric-value num">{formatNumber(vol.sharpe, 2)}</strong>
                <Scale
                  value={vol.sharpe}
                  max={2}
                  marks={[0.5, 1]}
                  labels={[t('low'), t('moderate'), t('high')]}
                  higherIsBetter
                />
              </div>
            )}
          </div>
        )}

        {fall && !vol && <p className="form-hint">{t('moreHistory')}</p>}

        {hasChart && (
          <div className="risk-chart-wrap">
            <div className="risk-chart-head">
              <div className="card-title">
                <h3>{t('underwater')}</h3>
                <InfoTip label={t('underwater')}>{t('underwaterNote')}</InfoTip>
              </div>
            </div>
            <Plot
              series={[
                {
                  key: 'drawdown',
                  label: t('drawdown'),
                  color: 'var(--negative)',
                  values,
                },
              ]}
              positions={positions}
              labels={dates.map(d => shortDate(d))}
              format={v => formatPercent(v)}
              label={t('underwaterChart')}
              roof={0}
              height={140}
              area
            />
          </div>
        )}

        {data.checks.length > 0 && (
          <div className="risk-checks-section">
            <h3 className="risk-section-title">
              {t('rules')} <InfoTip label={t('rules')}>{t('rulesInfo')}</InfoTip>
            </h3>
            <div className="risk-checks-grid">
              {data.checks.map(check => (
                <RuleCard key={check.id} check={check} onSaved={read.retry} />
              ))}
            </div>
          </div>
        )}

        {data.excluded.length > 0 && (
          <p className="form-hint">{t('excluded', { names: data.excluded.map(e => e.name).join(', ') })}</p>
        )}
      </div>
    </Card>
  );
}

/** One rule: its verdict, a meter against the guideline, and an editor for the guideline and the off switch. */
function RuleCard({ check, onSaved }: { check: RiskCheck; onSaved: () => void }) {
  // A share of what you own is hidden with amounts, its meter too.
  const masked = usePreferences().hidden && SHARE_CHECKS.includes(check.id);
  const { t } = useTranslation('risk');
  const [open, setOpen] = useState(false);
  const [threshold, setThreshold] = useState(String(check.threshold));
  const [enabled, setEnabled] = useState(!check.off);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setThreshold(String(check.threshold));
    setEnabled(!check.off);
  }, [check.threshold, check.off]);
  const tone = check.off ? 'off' : check.unknown ? 'unknown' : check.look ? 'look' : '';
  const Icon = check.off ? CircleOff : check.unknown ? HelpCircle : check.look ? AlertCircle : Check;
  async function save() {
    setBusy(true);
    setError('');
    try {
      await saveRules({ [check.id]: { enabled, threshold: Number(threshold) } });
      setOpen(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const guideline = `${check.threshold}${check.unit === '%' ? '%' : ` ${check.unit}`}`;
  return (
    <div className={`risk-check-card${tone ? ` ${tone}` : ''}`}>
      <div className="risk-check-top">
        <span
          className={`risk-badge ${check.off ? 'muted' : check.unknown ? 'muted' : check.look ? 'warning' : 'positive'}`}
        >
          <Icon size={13} aria-hidden />
          {check.off
            ? t('rule.off')
            : check.unknown
              ? t('rule.unknown')
              : check.look
                ? t('rule.attention')
                : t('rule.healthy')}
        </span>
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger
            className="icon-btn rule-edit"
            aria-label={t('rule.adjust', { rule: check.label })}
            title={t('rule.adjustTitle')}
          >
            <SlidersHorizontal size={14} />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="category-pop rule-pop"
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={12}
            >
              <strong>{check.label}</strong>
              <label className="option-row">
                <span>{t('rule.guideline', { unit: check.unit })}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  aria-label={t('rule.guidelineLabel', { label: check.label, unit: check.unit })}
                  min={check.min}
                  max={check.max}
                  step={check.unit === '%' && check.max <= 5 ? 0.05 : check.unit === 'months' ? 0.5 : 1}
                  value={threshold}
                  onChange={e => setThreshold(e.target.value)}
                />
              </label>
              <small className="muted">{t('rule.range', { min: check.min, max: check.max, unit: check.unit })}</small>
              <label className="option-row">
                <span>{t('rule.on')}</span>
                <Switch label={t('rule.onLabel', { label: check.label })} checked={enabled} onChange={setEnabled} />
              </label>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <Button variant="ghost" onClick={() => setOpen(false)}>
                  {t('rule.cancel')}
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void save()}>
                  {busy ? t('rule.saving') : t('rule.save')}
                </Button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
      <strong className="risk-check-title">{masked ? maskPercents(check.title) : check.title}</strong>
      {check.detail && (
        <small className="risk-check-detail">{masked ? maskPercents(check.detail) : check.detail}</small>
      )}
      {!check.off && !check.unknown && !masked && check.percent !== undefined && (
        <div className="risk-check-meter">
          <div className="risk-check-meter-label">
            <span>{t('rule.observed', { value: check.observed ?? `${check.percent}%` })}</span>
            <span>{t('rule.guidelineValue', { value: guideline })}</span>
          </div>
          <Bar
            performance
            value={check.observed ? Math.min(check.percent, 150) : check.percent}
            max={check.observed ? 150 : Math.max(100, check.threshold * 1.5)}
            color={check.look ? 'var(--warning)' : 'var(--positive)'}
          />
        </div>
      )}
    </div>
  );
}
