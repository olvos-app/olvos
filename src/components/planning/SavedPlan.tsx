// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A saved growth plan against what happened since, month by month, over the same reachable investment accounts
// (locked accounts count in retirement, not here).
import '../../i18n/text/planning';

import { Bookmark, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { locked } from '../../../shared/accounts/accountstatus.mjs';
import { localDate, wholeMonthsBetween } from '../../../shared/core/period.mjs';
import { projectedAfter } from '../../../shared/planning/planning.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import {
  clearProjection,
  getInsights,
  getProjection,
  type ReadFailure,
  readFailure,
  type SavedProjection,
  saveProjection,
} from '../../lib/api';
import { accountValue, netWorthSeries, shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { LinesChart } from '../charts/LinesChart';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { Card, ReadFailed, Stat } from '../ui/ui';

export function SavedPlan({
  v,
  format,
  blocked = false,
}: {
  v: Record<string, number>;
  format: (n: number) => string;
  /** A planning field holds something it didn't take: these numbers aren't the ones on screen, so none is saved. */
  blocked?: boolean;
}) {
  const { t } = useTranslation('planning');
  const model = useModel();
  const { currency, estimateHistory, format: money } = usePreferences();
  const { revision } = useData();
  const [plan, setPlan] = useState<SavedProjection | null | undefined>(undefined);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = localDate();
  useEffect(() => {
    let live = true;
    setFailed(false);
    getProjection()
      .then(result => live && setPlan(result.projection))
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [attempt]);
  // What happened since this plan was saved; nothing to read for one saved today or in another currency.
  const since = plan && plan.currency === currency && plan.savedOn < today ? plan.savedOn : null;
  const history = useRead(
    async () => (since ? await getInsights(since, today, currency) : null),
    ['since plan', since, today, currency],
    () => null,
    [revision],
  );
  const insights = history.data;
  async function save() {
    setBusy(true);
    setError('');
    try {
      const result = await saveProjection({
        currency,
        start: v.start,
        monthly: v.monthly,
        rate: v.rate,
        raise: v.raise,
        years: Math.round(v.years),
      });
      setPlan(result.projection);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function forget() {
    setBusy(true);
    setError('');
    try {
      setPlan((await clearProjection()).projection);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // A plan that couldn't be read may exist: saving is offered only once it is known what it would replace.
  if (plan === undefined && failed) {
    return (
      <Card title={t('saved.title')}>
        <ReadFailed what={t('saved.readWhat')} failed={failed} onRetry={() => setAttempt(n => n + 1)} />
      </Card>
    );
  }
  // While it is read the card stands as it does with none saved, with nothing to press yet.
  const reachable = model.workspace.accounts.filter(
    a => (a.kind === 'Investments' || a.kind === 'Crypto') && !locked(a),
  );
  const values = reachable.map(a => accountValue(a, model.value));
  // One account without a value makes the whole unknown: left out, it would read as being behind.
  const unvalued = reachable.filter((_, i) => values[i] === null);
  const actual = unvalued.length ? null : values.reduce<number>((s, value) => s + (value ?? 0), 0);
  const params = plan
    ? { start: plan.start, monthly: plan.monthly, ratePercent: plan.rate, raisePercent: plan.raise }
    : null;
  const planned = params ? projectedAfter(params, wholeMonthsBetween(plan!.savedOn, today)) : null;
  const difference = planned && actual !== null ? actual - planned.balance : null;
  // Within half a percent is rounding in the saved start, not being ahead or behind.
  const onPlan = planned && difference !== null ? Math.abs(difference) <= Math.max(1, planned.balance * 0.005) : false;
  // Both lines, a point at the end of each month since the save, and today.
  const series =
    insights && params
      ? netWorthSeries(
          { ...model.workspace, accounts: reachable },
          insights.accounts,
          model.value,
          insights.fx,
          2,
          false,
          {
            estimate: estimateHistory,
          },
        )
      : [];
  const points = series.filter(
    (p, i) => i === series.length - 1 || series[i + 1].date.slice(0, 7) !== p.date.slice(0, 7),
  );
  const chart = points.length > 1 && params && actual !== null;
  return (
    <Card
      title={t('saved.title')}
      subtitle={plan ? t('saved.since', { date: shortDate(plan.savedOn) }) : t('saved.intro')}
      notes={[plan && t('saved.note', { rate: plan.rate, monthly: money(plan.monthly, plan.currency) })]}
      action={
        <div className="saved-plan-actions">
          <ConfirmStep
            trigger={ask => (
              <Button
                variant="secondary"
                disabled={busy || blocked || plan === undefined}
                title={blocked ? t('fixFirst') : undefined}
                onClick={plan ? ask : () => void save()}
              >
                <Bookmark size={14} /> {plan ? t('saved.replace') : t('saved.save')}
              </Button>
            )}
            note={t('saved.replaceNote', { date: plan ? shortDate(plan.savedOn) : '' })}
            action={t('saved.replaceYes')}
            busy={busy || blocked}
            onConfirm={save}
          />
          {plan && (
            <ConfirmStep
              trigger={ask => (
                <button
                  className="icon-btn"
                  aria-label={t('saved.forget')}
                  title={t('saved.forget')}
                  disabled={busy}
                  onClick={ask}
                >
                  <Trash2 size={15} />
                </button>
              )}
              note={t('saved.forgetNote', { date: shortDate(plan.savedOn) })}
              action={t('saved.forgetYes')}
              busy={busy}
              onConfirm={forget}
            />
          )}
        </div>
      }
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {plan && plan.currency !== currency && (
        <p className="form-hint">{t('saved.otherCurrency', { currency: plan.currency })}</p>
      )}
      {plan && plan.currency === currency && planned && (
        <div className="stack">
          <div className="stats">
            <Stat
              label={t('saved.planned')}
              value={format(planned.balance)}
              hint={t('saved.putIn', { amount: format(planned.contributed) })}
            />
            <Stat
              label={t('saved.actual')}
              value={actual === null ? t('saved.unknown') : format(actual)}
              hint={unvalued.length ? t('saved.unvalued', { names: unvalued.map(a => a.name).join(', ') }) : undefined}
            />
            {difference === null ? (
              <Stat label={t('saved.difference')} value={t('saved.unknown')} />
            ) : onPlan ? (
              <Stat label={t('saved.difference')} value={t('saved.onPlan')} />
            ) : (
              <Stat
                label={difference >= 0 ? t('saved.ahead') : t('saved.behind')}
                value={format(Math.abs(difference))}
                tone={toneOf(difference)}
              />
            )}
          </div>
          {history.failed && (
            <ReadFailed what={t('saved.historyWhat')} failed={history.failed} onRetry={history.retry} />
          )}
          {chart && (
            <LinesChart
              floor={null}
              dates={points.map(p => p.date)}
              labels={points.map(p => shortDate(p.date))}
              format={format}
              series={[
                {
                  key: 'planned',
                  label: t('saved.plannedLine'),
                  color: 'var(--chart-3)',
                  dashed: true,
                  values: points.map(p => projectedAfter(params!, wholeMonthsBetween(plan.savedOn, p.date)).balance),
                },
                { key: 'actual', label: t('saved.actualLine'), color: 'var(--data)', values: points.map(p => p.value) },
              ]}
            />
          )}
        </div>
      )}
    </Card>
  );
}
