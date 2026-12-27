// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment plan: what the person plans to buy this month, where and how often, reserving money for minimum
// trades. Months are assumed to go as planned; only a different month needs an entry.
import '../../i18n/text/monthly';

import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { investPlan, targetsOn } from '../../../shared/investments/allocation.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { getAllocation, getMonthlyPlan, type MonthlyPlanStatus, type ReadFailure, readFailure } from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { monthLong } from '../../lib/dates';
import { combinedHoldings, combinedPortfolios, isValued, unvaluedParts } from '../../lib/investments';
import { cadence } from '../../lib/planText';
import { type Month, MonthBars } from '../charts/MonthBars';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Card, ReadFailed, Stat, useBarWidth } from '../ui/ui';
import { PlanActual } from './PlanActual';
import { leftOut, PlanDialog, startingLines } from './PlanDialog';
import { buysDue, PlanLogo, PlanRow } from './PlanRow';

const dayName = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(appLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
export function useMonthlyPlan() {
  const { workspace } = useData();
  const { currency, fx } = usePreferences();
  const [plan, setPlan] = useState<MonthlyPlanStatus | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const load = useCallback(() => {
    setFailed(false);
    getMonthlyPlan(currency)
      .then(setPlan)
      .catch(error => {
        setPlan(null);
        setFailed(readFailure(error));
      });
  }, [currency]);
  useEffect(load, [load, fx, workspace]);
  return { plan, failed, load };
}

/** This month's buys, day by day: what's done, what's next, and how much each day takes. */
function BuyDays({ plan }: { plan: MonthlyPlanStatus }) {
  const { t } = useTranslation('monthly');
  const { format } = usePreferences();
  const now = localDate();
  const amounts = new Map(plan.days.map(d => [d.date, d.amount]));
  const [y, m] = plan.month.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  const days: Month[] = Array.from({ length: count }, (_, i) => {
    const date = `${plan.month}-${String(i + 1).padStart(2, '0')}`;
    const value = amounts.get(date) ?? 0;
    return {
      id: date,
      // A label each week keeps thirty days readable on a phone; the read-out names every day.
      short: i % 7 === 0 ? String(i + 1) : '',
      long: date === now ? t('days.today', { day: dayName(date) }) : dayName(date),
      bars: [{ label: date < now ? t('days.bought') : t('days.toInvest'), value, tone: date < now ? 'past' : 'plan' }],
    };
  });
  const next = days.findIndex(d => d.id >= now && (d.bars[0].value ?? 0) > 0);
  return (
    <div className="buy-days">
      <MonthBars
        months={days}
        format={format}
        label={t('days.label', { month: monthLong(plan.month) })}
        rest={next >= 0 ? next : undefined}
      />
    </div>
  );
}

/** Where the plan sends this month's money by asset class, next to where allocation targets would. */
function AgainstTargets({
  classes,
  planned,
  ideal,
}: {
  classes: string[];
  planned: Record<string, number>;
  ideal: Record<string, number>;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('monthly');
  const { format } = usePreferences();
  const max = Math.max(1, ...classes.flatMap(k => [planned[k] ?? 0, ideal[k] ?? 0]));
  return (
    <Card title={t('targets.title')} notes={[t('targets.note')]}>
      <p className="target-legend">
        <span>
          <i className="plan-mark" /> {t('targets.plan')}
        </span>
        <span>
          <i className="target-mark" /> {t('targets.suggest')}
        </span>
      </p>
      <ul className="target-pairs">
        {classes.map(key => (
          <li key={key}>
            <span className="category-name">{assetClassName(key)}</span>
            <span className="pair-bars">
              <span>
                <i className="plan-mark" style={{ width: barWidth(planned[key] ?? 0, max) }} />
                <small className="num">{format(planned[key] ?? 0)}</small>
              </span>
              <span className="usual">
                <i style={{ width: barWidth(ideal[key] ?? 0, max) }} />
                <small className="num">{format(ideal[key] ?? 0)}</small>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** `children` come under the plan once all of it is read (or couldn't be): its length isn't known before. */
export function MonthlyPlan({ kept, children }: { kept: number; children: ReactNode }) {
  const [read, setRead] = useState(false);
  return (
    <>
      <PlanCards kept={kept} onRead={() => setRead(true)} />
      {/* Drawn but unseen until then, so its own reads don't wait. */}
      <div className="stack" hidden={!read}>
        {children}
      </div>
    </>
  );
}

function PlanCards({ kept, onRead }: { kept: number; onRead: () => void }) {
  const { t } = useTranslation('monthly');
  const { format, currency } = usePreferences();
  const model = useModel();
  const { plan, failed, load } = useMonthlyPlan();
  const sample = useData().workspace?.demo === true;
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (failed || plan?.rows.length === 0) onRead();
  }, [failed, plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [targetsFailed, setTargetsFailed] = useState(false);
  const readTargets = () =>
    void getAllocation()
      .then(data => {
        setTargets(targetsOn(data, localDate()));
        setTargetsFailed(false);
      })
      .catch(() => setTargetsFailed(true));
  useEffect(readTargets, []);
  const holdings = combinedHoldings(model.investments, model.insightsFor, model.value).filter(h => h.positions > 0);
  const portfolios = combinedPortfolios(model.investments, model.insightsFor, model.value);
  if (failed) {
    return (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} failed={failed} onRetry={load} />
      </Card>
    );
  }
  if (!plan) {
    return (
      <Card title={t('title')}>
        <LoadState label={t('title')} />
      </Card>
    );
  }
  const empty = !plan.rows.length;
  const groups = plan.groups.length > 1 || plan.groups[0]?.group ? plan.groups : [];
  const values = Object.fromEntries(
    holdings
      .filter(isValued)
      .reduce((m, h) => m.set(h.assetClass, (m.get(h.assetClass) ?? 0) + h.value), new Map<string, number>()),
  );
  // A split toward the targets needs every holding's value: one left out would be bought as if it weren't held. The
  // count is over every account, so a position with no rate or an account with none counts too, not only listed rows.
  const hasTargets =
    Object.keys(targets).length > 0 &&
    plan.invest > 0 &&
    holdings.every(isValued) &&
    unvaluedParts(model.investments, model.insightsFor, model.value) === 0;
  const targetsWithheld = Object.keys(targets).length > 0 && plan.invest > 0 && !hasTargets;
  const ideal = hasTargets ? investPlan(values, targets, plan.invest) : {};
  // Lines with no rate to the shown currency stay out, as they do of the total these are compared with.
  const planned = plan.rows.reduce<Record<string, number>>(
    (m, r) => (r.assetClass && !r.unconverted ? { ...m, [r.assetClass]: (m[r.assetClass] ?? 0) + r.amount } : m),
    {},
  );
  const classes = [...new Set([...Object.keys(ideal), ...Object.keys(planned)])];
  const now = localDate();
  const next = plan.days.find(d => d.date >= now);
  const toRecord = plan.rows.filter(row => buysDue(row, sample).length > 0).length;
  const together =
    plan.rows.length > 1 &&
    plan.rows.every(
      row => cadence(t, row) === cadence(t, plan.rows[0]) && row.every === 'month' && !(row.interval! > 1),
    );
  const leadOf = (id: string | undefined, name: string) => (
    <PlanLogo row={plan.rows.find(line => line.id === id)} name={name} />
  );
  const rows = plan.rows.map(row => (
    <PlanRow
      key={row.id}
      row={row}
      onChange={load}
      currency={plan.currency}
      quiet={together}
      lead={leadOf(row.id, row.name)}
    />
  ));
  return (
    <>
      {empty ? (
        <Card
          title={t('title')}
          subtitle={t('empty.title')}
          bodyClass=""
          action={
            <Button variant="primary" onClick={() => setEditing(true)}>
              {t('empty.action')}
            </Button>
          }
        >
          {null}
        </Card>
      ) : (
        <>
          <div className="stats">
            <Stat
              className="stat-answer"
              label={t('stats.toInvest', { month: monthLong(plan.month) })}
              value={format(plan.invest)}
              // Set aside says something only when it differs, as when reserve money is added or kept back.
              hint={
                Math.round(plan.monthly * 100) === Math.round(plan.invest * 100)
                  ? undefined
                  : t('stats.setAside', { amount: format(plan.monthly) })
              }
            />
            <Stat
              label={t('stats.nextBuy')}
              value={next ? format(next.amount) : '—'}
              hint={
                next
                  ? next.date === now
                    ? t('stats.today')
                    : dayName(next.date)
                  : t('stats.noneLeft', { month: monthLong(plan.month) })
              }
            />
            <Stat
              label={t('stats.reserve')}
              info={t('stats.reserveInfo')}
              value={format(plan.reserve)}
              hint={t('stats.reserveHint')}
            />
          </div>
          <Card
            className="plan-month-card"
            title={t('monthPlan', { month: monthLong(plan.month) })}
            action={
              <button className="text-button" onClick={() => setEditing(true)}>
                {t('edit')}
              </button>
            }
          >
            <PlanActual plan={plan} leadOf={leadOf} onRead={onRead} />
            {!together && plan.days.length > 0 && <BuyDays plan={plan} />}
            {groups.some(g => g.amount > 0) && (
              <p className="plan-groups">
                {groups
                  .filter(g => g.amount > 0)
                  .map(g => (
                    <span className="chip" key={g.group}>
                      {g.group || t('otherGroup')}: {format(g.amount)}
                    </span>
                  ))}
              </p>
            )}
            {/* The list above says how each line is doing; when it buys and what to record are kept closed under it, with
                what waits to be recorded said on the closed row. */}
            <details className="plan-schedule">
              <summary>
                {t('schedule')} {together && <span className="muted">{cadence(t, plan.rows[0])}</span>}
                {toRecord > 0 && <span className="chip">{t('toRecord', { count: toRecord })}</span>}
              </summary>
              {rows}
            </details>
          </Card>
          {hasTargets && classes.length > 0 && <AgainstTargets classes={classes} planned={planned} ideal={ideal} />}
          {targetsFailed && <ReadFailed what={t('targets.readWhat')} onRetry={readTargets} />}
          {targetsWithheld && <p className="hint">{t('targetsUnknown')}</p>}
        </>
      )}
      {editing && (
        <PlanDialog
          lines={empty ? startingLines(holdings, kept) : plan.nativeLines}
          left={empty ? leftOut(holdings) : null}
          holdings={holdings}
          portfolios={portfolios}
          currency={plan.rows.length ? plan.planCurrency : currency}
          split={plan.split}
          onClose={saved => {
            setEditing(false);
            if (saved) load();
          }}
        />
      )}
    </>
  );
}
