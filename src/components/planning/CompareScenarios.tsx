// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two saved scenarios side by side: how each turns out, then only the numbers that differ. It reads them; it never puts
// one in use or saves anything.
import '../../i18n/text/planning';

import { ChevronLeft, CircleAlert } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { counts } from '../../../shared/accounts/accountstatus.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { lifeEventsForPlan } from '../../../shared/planning/lifeevents.mjs';
import { retirementPlan, stressTest } from '../../../shared/planning/retirement.mjs';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import {
  goalEvents,
  lockedRateKey,
  planField,
  type PlanFieldKey,
  type PlanKey,
  type PlanValues,
  retirementInput,
  usePlanning,
} from '../../app/usePlanning';
import { useRead } from '../../app/useRead';
import { getPlanningScenarios, type PlanningScenario } from '../../lib/api';
import { listText } from '../../lib/listText';
import { accountValue } from '../../lib/model';
import { LinesChart } from '../charts/LinesChart';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Card, ReadFailed, useBarWidth } from '../ui/ui';
import { useGoals } from './Goals';
import { useLifeEvents } from './LifeEvents';

/** Amounts past this aren't money any more, as on the Retirement tool. */
const RESULT_MAX = 1e15;
/** The numbers the retirement plan is worked out from, in the order its form asks for them. */
const USED = [
  'age',
  'retireAge',
  'endAge',
  'start',
  'monthly',
  'raise',
  'rate',
  'inflation',
  'spend',
  'other',
  'withdrawal',
  'volatility',
] as const satisfies PlanKey[];
const PARTNER = ['partnerAge', 'partnerRetireAge', 'partnerSaved', 'partnerOther'] as const satisfies PlanKey[];
/** The form's names, where a field's name isn't its key. */
const NAMES = { start: 'invested', monthly: 'saved' } as const;
const SIDES = ['a', 'b'] as const;
type Side = (typeof SIDES)[number];
/** A rate as it was typed: "7%", "6.5%". */
const percentText = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'percent', maximumFractionDigits: 2 }).format(n / 100);
const COLORS = { a: 'var(--data)', b: 'var(--chart-compare)' };

export function CompareScenarios() {
  const { t } = useTranslation('planning');
  const { navigate } = useRoute();
  const saved = useRead(() => getPlanningScenarios().then(result => result.scenarios), []);
  const back = () => navigate('planning', 'retirement');
  const list = saved.data;
  return (
    <>
      <div className="page-head compare-head">
        <button type="button" className="icon-btn" aria-label={t('compareSaved.back')} onClick={back}>
          <ChevronLeft size={22} />
        </button>
        <h1>{t('compareSaved.title')}</h1>
      </div>
      {saved.failed && !list ? (
        <ReadFailed what={t('scenarios.readWhat')} failed={saved.failed} onRetry={saved.retry} />
      ) : !list ? (
        <LoadState kind="chart" label={t('compareSaved.title')} />
      ) : list.length < 2 ? (
        <Card title={t('compareSaved.oneTitle')} subtitle={t(list.length ? 'compareSaved.one' : 'compareSaved.none')}>
          <Button variant="primary" onClick={back}>
            {t('compareSaved.go')}
          </Button>
        </Card>
      ) : (
        <Pair list={list} />
      )}
    </>
  );
}

function Pair({ list }: { list: PlanningScenario[] }) {
  const { t } = useTranslation('planning');
  const { params, navigate } = useRoute();
  const { currency } = usePreferences();
  // The two in the address; without them, the first two that can be compared.
  const first = [...list].sort((x, y) => Number(y.currency === currency) - Number(x.currency === currency));
  const asked = (side: Side) => list.find(s => s.id === params[side]);
  const a = asked('a') ?? first.find(s => s.id !== asked('b')?.id)!;
  const b = asked('b') && asked('b') !== a ? asked('b')! : first.find(s => s.id !== a.id)!;
  const gone = SIDES.some(side => params[side] && !asked(side));
  const pick = (side: Side) => (id: string) => {
    // Picking the other side's scenario swaps the two.
    const next = { a: a.id, b: b.id, [side]: id };
    const other = side === 'a' ? 'b' : 'a';
    if (next.a === next.b) next[other] = side === 'a' ? a.id : b.id;
    navigate('planning', 'compare', next, { replace: true, keepScroll: true });
  };
  const picker = (side: Side) => (
    <div className="scenario-pick">
      <i className={`scenario-key is-${side}`} aria-hidden="true" />
      <SelectField
        label={t(side === 'a' ? 'compareSaved.first' : 'compareSaved.second')}
        value={(side === 'a' ? a : b).id}
        onChange={pick(side)}
        options={list.map(s => ({
          value: s.id,
          label: s.currency === currency ? s.name : `${s.name} (${s.currency})`,
        }))}
      />
    </div>
  );
  const foreign = [a, b].filter(s => s.currency !== currency);
  const apart = (
    <div className="alert" role="status">
      <CircleAlert size={18} aria-hidden="true" />
      <div>
        <strong>
          {t('compareSaved.currencyTitle', {
            names: listText(foreign.map(s => s.name)),
            currency,
          })}
        </strong>
        <p>{t('compareSaved.currency', { currency })}</p>
      </div>
    </div>
  );
  return (
    <div className="stack">
      {gone && (
        <p className="form-hint" role="status">
          {t('compareSaved.gone')}
        </p>
      )}
      <Outcomes a={a} b={b} picker={picker} apart={foreign.length > 0 ? apart : null} />
    </div>
  );
}

function Outcomes({
  a,
  b,
  picker,
  apart,
}: {
  a: PlanningScenario;
  b: PlanningScenario;
  picker: (side: Side) => ReactNode;
  /** Why these two can't be compared, shown instead of any outcome; the pickers stay as they are. */
  apart: ReactNode;
}) {
  const barWidth = useBarWidth({ performance: true });
  const { t } = useTranslation('planning');
  const { format } = usePreferences();
  const model = useModel();
  const { valuesWith, unsetIn, locked, waiting, failedRead } = usePlanning();
  const { goals, failed: goalsFailed, load: loadGoals } = useGoals();
  const life = useLifeEvents();
  const money = (n: number) => format(n, undefined, { compact: true });
  const leftOut = [
    ...model.workspace.accounts.filter(a => accountValue(a, model.value) === null).map(a => a.name),
    ...goalEvents(goals ?? [], 0, model.value).noRate,
  ];
  const ready = !apart && goals !== null && life.events !== null && waiting === null;
  const thisYear = new Date().getFullYear();
  const build = (s: PlanningScenario) => {
    const v = valuesWith(s.values);
    const fromLife = lifeEventsForPlan(life.events ?? [], {
      age: Math.round(v.age),
      thisYear,
      convert: (amount: number, currency?: string) => (currency ? model.value(String(amount), currency) : null),
    });
    const events = [...goalEvents(goals ?? [], v.age, model.value).events, ...fromLife.events];
    return { v, unset: unsetIn(s.values), input: { ...retirementInput(v, locked), events, pauses: fromLife.pauses } };
  };
  const sides = { a: { scenario: a, ...build(a) }, b: { scenario: b, ...build(b) } };
  const key = JSON.stringify(SIDES.map(side => [sides[side].input, sides[side].v.volatility, sides[side].unset]));
  // The market scenarios take a moment: worked out once for these numbers, not on every draw.
  const results = useMemo(() => {
    if (!ready) return null;
    const run = ({ input, v, unset }: ReturnType<typeof build>) => {
      const plan = retirementPlan(input);
      const beyond = plan.rows.some(r => !(Math.abs(r.balance) <= RESULT_MAX));
      const need = input.monthlySpend <= 0 || unset.includes('spend') ? 'spend' : unset.length ? 'saved' : null;
      return { plan, beyond, need, stress: stressTest(input, { volatilityPercent: v.volatility }) } as const;
    };
    return { a: run(sides.a), b: run(sides.b) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds both sides’ inputs
  }, [key, ready]);

  const [failed, retry] = failedRead
    ? [true, failedRead.retry]
    : goalsFailed && !goals
      ? [true, loadGoals]
      : [life.failed, life.retry];
  const problem =
    failed && !results && !apart ? <ReadFailed what={t('compareSaved.readWhat')} onRetry={retry} /> : null;

  const value = (key: PlanFieldKey, v: PlanValues) => {
    const n = v[key] ?? 0;
    const { unit } = planField(key);
    if (unit === 'percent') return percentText(n);
    return unit ? new Intl.NumberFormat(appLocale()).format(n) : format(n);
  };
  const couple = SIDES.map(side => sides[side].v.couple === 1);
  // A side that doesn't have the number (not known, or no partner in that plan) differs from one that does.
  const rowOf = (key: PlanKey, has = [true, true]) => {
    const known = SIDES.map((side, i) => has[i] && !sides[side].unset.includes(key));
    return {
      key: key as string,
      label: t(`fields.${key in NAMES ? NAMES[key as keyof typeof NAMES] : key}` as never),
      values: SIDES.map((side, i) => (known[i] ? value(key, sides[side].v) : '—')),
      differs: known[0] !== known[1] || (known[0] && sides.a.v[key] !== sides.b.v[key]),
    };
  };
  const rows = [
    ...USED.map(key => rowOf(key)),
    {
      key: 'couple',
      label: t('fields.couple'),
      values: couple.map(on => t(on ? 'compareSaved.on' : 'compareSaved.off')),
      differs: couple[0] !== couple[1],
    },
    ...(couple.some(Boolean) ? PARTNER.map(key => rowOf(key, couple)) : []),
    ...locked.map(({ account }) => {
      // Without a return of its own, locked money follows the plan's.
      const rate = (side: Side) => sides[side].v[lockedRateKey(account.id)] ?? sides[side].v.rate;
      return {
        key: lockedRateKey(account.id),
        label: t('fields.lockedRate', { name: account.name }),
        values: SIDES.map(side => percentText(rate(side))),
        differs: rate('a') !== rate('b'),
      };
    }),
  ];
  const differing = rows.filter(row => row.differs);
  const same = rows.filter(row => !row.differs);
  const drawn = results ? SIDES.filter(side => !results[side].need && !results[side].beyond) : [];
  const from = Math.min(sides.a.input.age, sides.b.input.age);
  const to = Math.max(sides.a.input.endAge, sides.b.input.endAge);
  const ages = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const ageless = SIDES.filter(side => !('age' in sides[side].scenario.values)).map(side => sides[side].scenario.name);
  // What no rate converts is left out of both plans: named, not passed over.
  const without = [
    ...model.workspace.accounts
      .filter(account => counts(account) && accountValue(account, model.value) === null)
      .map(account => account.name),
    ...(goals ?? []).filter(g => g.planned && g.date && model.value(g.target, g.currency) === null).map(g => g.name),
    ...(life.events ?? [])
      .filter(e => e.currency && model.value(String(e.amount), e.currency) === null)
      .map(e => e.name),
  ];
  const outcome = (side: Side) => {
    if (!results) return <LoadState kind="rows" label={sides[side].scenario.name} />;
    const { plan, stress, need, beyond } = results[side];
    const { input } = sides[side];
    if (need || beyond) {
      return (
        <>
          <p className="scenario-lead">{t('compareSaved.unknown')}</p>
          <p className="scenario-line">
            {t(need === 'spend' ? 'compareSaved.needSpend' : need ? 'compareSaved.needSaved' : 'compareSaved.beyond')}
          </p>
        </>
      );
    }
    const percent = Math.round(stress.success * 100);
    const retiredAt = input.partner ? plan.allRetiredAge : input.retireAge;
    const early = input.endAge < retiredAt;
    return (
      <>
        <p className="scenario-lead">{t('compareSaved.chance', { percent })}</p>
        <span className={`scenario-bar is-${side}`} aria-hidden="true">
          <i style={{ width: barWidth(percent, 100) }} />
        </span>
        <p className="scenario-line">
          {t('compareSaved.steady', {
            outcome:
              plan.runsOutAge === null
                ? t('retirement.lastsTo', { age: input.endAge })
                : plan.lockedGap
                  ? t('retirement.gap', plan.lockedGap)
                  : t('retirement.runsOut', { age: plan.runsOutAge }),
            rate: new Intl.NumberFormat(appLocale()).format(input.returnPercent),
          })}
        </p>
        <dl className="scenario-figures">
          <div>
            <dt>{t('compareSaved.savedBy', { age: early ? input.endAge : retiredAt })}</dt>
            <dd>{money(plan.atRetirement)}</dd>
          </div>
          {!early && (
            <div>
              <dt>{t('compareSaved.supports')}</dt>
              <dd>{money(plan.sustainableMonthly)}</dd>
            </div>
          )}
        </dl>
        {early && <p className="scenario-line">{t('compareSaved.endsFirst', { age: input.endAge })}</p>}
      </>
    );
  };
  return (
    <>
      {leftOut.length > 0 && <p className="form-hint">{t('without', { names: listText(leftOut) })}</p>}
      <div className="scenario-pair">
        {SIDES.map(side => (
          <Card key={side} className="scenario-card">
            {picker(side)}
            {!apart && !problem && <div aria-busy={!results}>{outcome(side)}</div>}
          </Card>
        ))}
      </div>
      {apart ?? problem ?? (
        <>
          <div className="scenario-detail">
            {drawn.length > 0 && results && (
              <Card title={t('compareSaved.chart')}>
                <LinesChart
                  projected
                  label={t('compareSaved.chart')}
                  format={money}
                  labels={ages.map(age => t('retirement.age', { age }))}
                  series={drawn.map(side => ({
                    key: side,
                    label: sides[side].scenario.name,
                    color: COLORS[side],
                    dashed: side === 'b',
                    values: ages.map(age => results[side].plan.rows.find(r => r.age === age)?.balance ?? null),
                  }))}
                />
              </Card>
            )}
            <Card title={t('compareSaved.differs')}>
              {differing.length ? (
                <table className="scenario-differs">
                  <thead>
                    <tr>
                      <td />
                      {SIDES.map(side => (
                        <th key={side} scope="col">
                          {sides[side].scenario.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {differing.map(row => (
                      <tr key={row.key}>
                        <th scope="row">{row.label}</th>
                        {row.values.map((text, i) => (
                          <td key={SIDES[i]}>{text}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted">{t('compareSaved.sameHere')}</p>
              )}
              {/* What a scenario didn't save follows the accounts and the usual month: listed once those are read. */}
              {results && (
                <details className="scenario-same">
                  <summary>{t('compareSaved.same', { count: same.length })}</summary>
                  <dl>
                    {same.map(row => (
                      <div key={row.key}>
                        <dt>{row.label}</dt>
                        <dd>{row.values[0]}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </Card>
          </div>
          {ageless.length > 0 && (
            <p className="form-hint">{t('compareSaved.age', { names: listText(ageless), age: valuesWith({}).age })}</p>
          )}
          {without.length > 0 && <p className="form-hint">{t('compareSaved.leftOut', { names: listText(without) })}</p>}
          <p className="form-hint">{t('compareSaved.note')}</p>
        </>
      )}
    </>
  );
}
