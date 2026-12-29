// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning: calculators that start from your own numbers and update as you type.
import '../i18n/text/planning';
import '../i18n/text/quick';

import { RotateCcw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import { combinedTerms, debtTerms, recordedTerms } from '../../shared/accounts/loans.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { useData } from '../app/data';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useModel } from '../app/useModel';
import { goalEvents, planField, type PlanFieldKey, type PlanValues, usePlanning } from '../app/usePlanning';
import { CompareScenarios } from '../components/planning/CompareScenarios';
import { ContributionLimits } from '../components/planning/ContributionLimits';
import { ContributionReview } from '../components/planning/ContributionReview';
import { Decisions } from '../components/planning/Decisions';
import { GoalsCard, useGoals } from '../components/planning/Goals';
import { MonthlyPlan } from '../components/planning/MonthlyPlan';
import { PlanScenarios } from '../components/planning/PlanScenarios';
import { ConfirmStep } from '../components/ui/ConfirmStep';
import { HeldText } from '../components/ui/Held';
import { NotFound } from '../components/ui/NotFound';
import { PageSlot, usePageSections } from '../components/ui/PageSections';
import { Button } from '../components/ui/primitives/button';
import { Steady } from '../components/ui/Steady';
import { ReadFailed, Segmented } from '../components/ui/ui';
import type { GoalInput } from '../lib/api';
import { goalDate } from '../lib/goalDate.mjs';
import { combinedHoldings } from '../lib/investments';
import { listText } from '../lib/listText';
import { accountValue } from '../lib/model';
import type { Account } from '../types';
import { Goal } from './planning/Goal';
import { Growth } from './planning/Growth';
import { Loan } from './planning/Loan';
import { ChoicesTools, DebtTools, GoalTools, GrowthTools, RetirementTools } from './planning/QuickTools';
import { Retirement } from './planning/Retirement';
import { Field, PlanChanges } from './planning/shared';

/** The terms the sample's one-loan view starts from, shown as an example loan. */
const EXAMPLE_LOAN = { rate: 5, payment: 500 };

type Tool = 'month' | 'growth' | 'retirement' | 'goal' | 'loan' | 'decisions' | 'choices';
/** The page that sets two saved scenarios side by side. */
const COMPARE = 'compare';
const TOOL_IDS: Tool[] = ['month', 'growth', 'retirement', 'goal', 'loan', 'decisions', 'choices'];
const PLANNING_VIEWS = [
  { id: 'all', show: TOOL_IDS as string[] },
  { id: 'essentials', simple: true, show: ['month', 'growth', 'retirement', 'goal', 'loan'] },
  { id: 'future', show: ['growth', 'retirement', 'goal'] },
  { id: 'month', show: ['month', 'loan', 'decisions', 'choices'] },
] as const;

export function Planning() {
  const { t } = useTranslation('common');
  const { sub, navigate } = useRoute();
  if (sub === COMPARE) return <CompareScenarios />;
  // A tool that doesn't exist says so, instead of opening the first one under the wrong address.
  if (sub && !(TOOL_IDS as string[]).includes(sub)) {
    return <NotFound to={t('pages.planning')} onGo={() => navigate('planning')} />;
  }
  return <PlanningPage />;
}

function PlanningPage() {
  const { sub, navigate } = useRoute();
  const model = useModel();
  const { insights, insightsError } = useData();
  const { currency, format, hidden, planningSaved, planningSave, retryPlanningSave } = usePreferences();
  const { t: text } = useTranslation('planning');
  // Customize lists the tools by the same names as the chooser.
  const TOOLS = TOOL_IDS.map(value => ({ value, label: text(`tools.${value}`) }));
  const { visible, button, dialog, more } = usePageSections(
    'planning',
    TOOLS.map(t => ({ id: t.value, title: t.label, node: null })),
    PLANNING_VIEWS.map(view => ({ ...view, show: [...view.show], label: text(`views.${view.id}`) })),
  );
  const shownTools = visible.map(section => TOOLS.find(t => t.value === section.id)!);
  // A link to a tool outside this view still opens it: the view only decides what's listed by default.
  const linked = TOOLS.find(t => t.value === sub);
  const tool = linked?.value ?? shownTools[0]?.value ?? 'month';
  const tabs = linked && !shownTools.includes(linked) ? [...shownTools, linked] : shownTools;
  const [draft, setDraft] = useState<Partial<GoalInput> | null>(null);
  const {
    v: shared,
    edits,
    setPlanning,
    editPlanning,
    locked,
    kept,
    keptKnown,
    unset,
    planned,
    failedRead,
    waiting,
    ratesPending,
    income,
  } = usePlanning();
  // Fields holding a number they didn't take, and a count that rebuilds every field on Reset.
  const [rejected, setRejected] = useState<Set<string>>(() => new Set());
  // The fields on the page now, so "numbers typed in" counts only this tool's own, not another's.
  const [shownFields, setShownFields] = useState<ReadonlyMap<string, number>>(() => new Map());
  const showField = (key: string) => () => {
    const bump = (by: number) =>
      setShownFields(m => {
        const next = new Map(m);
        const n = (next.get(key) ?? 0) + by;
        if (n > 0) next.set(key, n);
        else next.delete(key);
        return next;
      });
    bump(1);
    return () => bump(-1);
  };
  const [resets, setResets] = useState(0);
  // A debt's rate and payment come from what is typed, then its saved terms; missing ones stay unknown. Only the
  // sample's one-loan view starts from example terms, and says so.
  // Only debts that count today, as in the totals: an archived or hidden loan never blocks an estimate.
  const debts = model.workspace.accounts.filter(a => a.kind === 'Debt' && counts(a));
  // Every tool starts from the accounts' totals, which leave out what has no figure: named, not passed over.
  // One whose rate is still on its way isn't left out yet.
  const without = ratesPending
    ? []
    : model.workspace.accounts.filter(a => counts(a) && accountValue(a, model.value) === null);
  const debtValue = (a: Account) => accountValue(a, model.value) ?? 0;
  const today = localDate();
  const recorded = (a: Account) => {
    const terms = recordedTerms(a, today);
    const payment = terms.payment === null ? null : model.value(terms.payment, a.currency);
    return { rate: terms.rate, payment: payment === null ? null : Math.round(payment * 100) / 100 };
  };
  const typed = (key: PlanFieldKey) => (key in edits ? (edits as Record<string, number>)[key] : undefined);
  const debtTermsOf = Object.fromEntries(
    debts.map(d => [
      d.id,
      debtTerms({
        recorded: recorded(d),
        typed: { rate: typed(`debtRate:${d.id}`), payment: typed(`debtPay:${d.id}`) },
      }),
    ]),
  );
  const loanTerms = debtTerms({
    recorded: combinedTerms(debts.map(recorded)),
    typed: { rate: typed('loanRate'), payment: typed('payment') },
    example: model.workspace.demo ? EXAMPLE_LOAN : null,
  });
  const termValues = {
    loanRate: loanTerms.rate.value ?? 0,
    payment: loanTerms.payment.value ?? 0,
    ...Object.fromEntries(
      debts.flatMap(d => [
        [`debtRate:${d.id}`, debtTermsOf[d.id].rate.value ?? 0],
        [`debtPay:${d.id}`, debtTermsOf[d.id].payment.value ?? 0],
      ]),
    ),
  };
  const v = { ...shared, ...termValues } as PlanValues;
  // Unknown terms show empty fields rather than a 0 that reads as a real rate or payment.
  const blank = [
    ...unset,
    ...(loanTerms.rate.from ? [] : ['loanRate']),
    ...(loanTerms.payment.from ? [] : ['payment']),
    ...debts.flatMap(d => [
      ...(debtTermsOf[d.id].rate.from ? [] : [`debtRate:${d.id}`]),
      ...(debtTermsOf[d.id].payment.from ? [] : [`debtPay:${d.id}`]),
    ]),
  ];
  const set = (key: PlanFieldKey) => (value: number) => editPlanning(key, value);
  // `fallback` shows until a value is typed and keeps following its source. Age is never assumed: until entered, the
  // field marks its number as a placeholder. Only a return, a raise or inflation can go below zero.
  const field = (key: PlanFieldKey, label: ReactNode, hint?: ReactNode, fallback?: number) => {
    const { min, max, unit } = planField(key);
    const suffix = unit === 'percent' ? '%' : unit ? text(`units.${unit}`) : currency;
    return (
      <Field
        key={`${key}:${resets}`}
        onShown={showField(key)}
        onRejected={rejectedNow =>
          setRejected(r => {
            const next = new Set(r);
            if (rejectedNow) next.add(key);
            else next.delete(key);
            return next;
          })
        }
        min={min}
        max={max}
        label={label}
        value={v[key] ?? fallback ?? 0}
        onChange={set(key)}
        suffix={suffix}
        plain={unit !== undefined}
        hint={hint ?? (key === 'age' && !('age' in edits) ? text('ageHint') : undefined)}
        unset={blank.includes(key)}
      />
    );
  };
  // Projections are estimates: "€2.2M", not "€2,194,854.39".
  const money = (n: number) => format(n, undefined, { compact: true });
  const holdings = combinedHoldings(model.investments, model.insightsFor, model.value).filter(h => h.positions > 0);
  // What the investments hold, and its value, may still be on the way.
  const holdingsPending = model.investments.length > 0 && (ratesPending || (!insights && !insightsError));
  // Goals paid from investments become dated costs in the retirement plan, in today's money.
  const { goals } = useGoals();
  const { events, noRate } = goalEvents(goals ?? [], v.age, model.value);
  const leftOut = [...without.map(a => a.name), ...(tool === 'retirement' ? noRate : [])];
  const saveHint = planned ? (
    text('fromPlan')
  ) : keptKnown ? (
    text('fromKept')
  ) : waiting === 'reading' ? (
    <HeldText later={text('fromKept')} />
  ) : undefined;
  const fromAccounts = model.workspace.accounts.length ? text('fromAccounts') : undefined;
  // Asked twice: it clears every number typed here, the age included, with nothing to bring them back.
  const reset = (
    <ConfirmStep
      note={text('resetNote')}
      action={text('resetConfirm')}
      onConfirm={() => {
        setPlanning({});
        // Every field starts again, a number it didn't take included.
        setResets(n => n + 1);
        setRejected(new Set());
      }}
      trigger={ask => (
        <button className="text-button" onClick={ask} disabled={!Object.keys(edits).length && !rejected.size}>
          <RotateCcw size={13} /> {text('reset')}
        </button>
      )}
    />
  );
  const actions = (
    <>
      <PlanScenarios
        blocked={rejected.size > 0}
        edits={edits}
        currency={currency}
        onLoad={values => {
          setPlanning(values, { replace: true });
          setResets(n => n + 1);
          setRejected(new Set());
        }}
      />
      {reset}
    </>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{text('title')}</h1>
          <p>{text('intro', { currency })}</p>
        </div>
        <div className="page-actions">
          {/* Always in place, so nothing moves while typing: Saving… while a change waits or is sent. */}
          <span className="plan-save-state" role="status">
            {planningSave === 'saving' ? text('saving') : ''}
          </span>
          <PageSlot />
        </div>
      </div>
      <PlanChanges.Provider value={{ count: Object.keys(edits).filter(k => shownFields.has(k)).length, reset }}>
        <div className={`stack${hidden ? ' plan-hidden' : ''}`}>
          {dialog}
          {button}
          {/* A plan that couldn't be saved says so, with the way to try again, instead of passing for saved. */}
          {!planningSaved && (
            <div className="alert error" role="alert">
              <span className="grow">{text('notSaved')}</span>
              <Button variant="secondary" onClick={retryPlanningSave}>
                {text('tryAgain')}
              </Button>
            </div>
          )}
          {/* When the average month can't be read, the plan says so rather than using 0. */}
          {failedRead && !(tool === 'month' && failedRead.what === 'savedPlan') && (
            <ReadFailed what={text(failedRead.what)} failed={failedRead.failed} onRetry={failedRead.retry} />
          )}
          <div className="plan-tabs">
            <Segmented<Tool>
              label={text('calculator')}
              value={tool}
              options={tabs}
              onChange={next => navigate('planning', next)}
            />
            {more}
          </div>
          {leftOut.length > 0 && ['growth', 'retirement', 'goal', 'loan'].includes(tool) && (
            <p className="form-hint">{text('without', { names: listText(leftOut) })}</p>
          )}
          {tool === 'month' && (
            <>
              <MonthlyPlan kept={kept}>
                <ContributionReview>
                  <ContributionLimits />
                </ContributionReview>
              </MonthlyPlan>
            </>
          )}
          {tool === 'growth' && (
            <>
              <Growth
                v={v}
                field={field}
                actions={actions}
                hint={fromAccounts}
                saveHint={saveHint}
                format={money}
                onRate={set('rate')}
                holdings={holdings}
                holdingsRead={!holdingsPending}
                unknown={unset}
                waiting={waiting}
                blocked={rejected.size > 0}
              />
              <GrowthTools v={v} field={field} format={money} unknown={unset} waiting={waiting} />
            </>
          )}
          {tool === 'retirement' && (
            <>
              <Retirement
                v={v}
                field={field}
                actions={actions}
                hint={fromAccounts}
                saveHint={saveHint}
                format={money}
                events={events}
                locked={locked}
                setValue={(key, value) => set(key)(value)}
                unknown={unset}
                waiting={waiting}
                ageExample={!('age' in edits)}
              />
              <RetirementTools v={v} field={field} format={money} unknown={unset} waiting={waiting} />
            </>
          )}
          {tool === 'goal' && (
            <>
              <Steady id="planning-goals">
                <GoalsCard draft={draft} onDraftUsed={() => setDraft(null)} inflation={v.inflation} />
              </Steady>
              <Goal
                v={v}
                field={field}
                actions={actions}
                format={money}
                unknown={unset}
                waiting={waiting}
                onTrack={() =>
                  setDraft({
                    target: String(v.target),
                    date: goalDate(v.goalYears),
                    saved: String(v.goalSaved),
                  })
                }
                tools={<GoalTools v={v} field={field} format={money} unknown={unset} waiting={waiting} />}
              />
            </>
          )}
          {tool === 'loan' && (
            <>
              <Loan
                v={v}
                field={field}
                actions={actions}
                hint={fromAccounts}
                saveHint={saveHint}
                format={money}
                terms={loanTerms}
                several={debts.length > 1}
                invalid={(['balance', 'loanRate', 'payment', 'extra'] as const).some(k => rejected.has(k))}
                tools={
                  <DebtTools
                    v={v}
                    field={field}
                    format={money}
                    debts={debts}
                    value={debtValue}
                    terms={loanTerms}
                    termsOf={debtTermsOf}
                  />
                }
              />
            </>
          )}
          {tool === 'choices' && (
            <ChoicesTools
              v={v}
              field={field}
              format={money}
              income={income}
              unknown={unset}
              waiting={waiting}
              typed={key => key in edits}
            />
          )}
          {tool === 'decisions' && <Decisions />}
        </div>
      </PlanChanges.Provider>
    </>
  );
}
