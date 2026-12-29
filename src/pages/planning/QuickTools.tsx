// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Quick calculators: one question and answer per card, sharing inputs with the main calculators. All maths is in
// shared/planning/planning.mjs.
import '../../i18n/text/planning';
import '../../i18n/text/quick';

import type { TFunction } from 'i18next';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { debtTerms } from '../../../shared/accounts/loans.mjs';
import {
  carCost,
  compareLoans,
  compoundGrowth,
  debtStrategies,
  doublingYears,
  feeDrag,
  futureCost,
  howLongItLasts,
  loanPayment,
  loanPayoff,
  loanSchedule,
  lumpOrSpread,
  overpayOrInvest,
  portfolioForIncome,
  portfolioIncome,
  realRate,
  rentOrBuyCase,
  returnBetween,
  yearsToFreedom,
} from '../../../shared/planning/planning.mjs';
import { usePreferences } from '../../app/preferences';
import type { PlanFieldKey, PlanValues, Waiting } from '../../app/usePlanning';
import { LinesChart } from '../../components/charts/LinesChart';
import { Plot, type PlotLine } from '../../components/charts/Plot';
import { Held, HeldText } from '../../components/ui/Held';
import { ScrollTable } from '../../components/ui/ScrollTable';
import { Card } from '../../components/ui/ui';
import { listText } from '../../lib/listText';
import { placesOf } from '../../lib/netWorthWhy';
import { formatNumber, sameAmount } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { heldFrom, needs } from './shared';

export type ToolsProps = {
  v: PlanValues;
  /** Inputs nothing is known for yet: answers that need them wait for a number. */
  unknown?: string[];
  /** Set when they are only being read, or couldn't be. */
  waiting?: Waiting;
  field: (key: PlanFieldKey, label: string, hint?: string) => ReactNode;
  format: (n: number) => string;
  /** Whether a number was typed in, rather than the example a calculator starts from. */
  typed?: (key: PlanFieldKey) => boolean;
};

/** What an answer without its inputs says: being read, couldn't be read, or which number to enter. */
function useNeeds(waiting: ToolsProps['waiting']) {
  const { t } = useTranslation('planning');
  return (ask: string) => needs(t, waiting, ask);
}

/** A debt's rate and payment, each with where it comes from (see shared/accounts/loans.mjs). */
export type DebtTerms = ReturnType<typeof debtTerms>;
type TermFrom = DebtTerms['rate']['from'];

/** Which of the terms are examples, said once above the answers: all debts as one loan when there are several. */
export const exampleText = (t: TFunction<'quick'>, rate: boolean, payment: boolean, several: boolean) =>
  t(several ? 'terms.illustrativeCombined' : 'terms.illustrativeOne', {
    terms: t(rate && payment ? 'terms.rateAndPayment' : rate ? 'terms.rateOnly' : 'terms.paymentOnly'),
  });

/** A short mark on each answer built on example terms, so it stays said when one card is read alone. */
export function IllustrativeMark() {
  const { t } = useTranslation('quick');
  return <span className="chip illustrative-mark">{t('terms.illustrative')}</span>;
}

/** Where a rate or payment comes from, in a few words; a missing one is said to be unknown. */
export const termNote = (t: TFunction<'quick'>, which: 'rate' | 'payment', from: TermFrom) =>
  from === 'typed'
    ? t('terms.typed')
    : from === 'recorded'
      ? t('terms.recorded')
      : from === 'scheduled'
        ? t('terms.scheduled')
        : from === 'example'
          ? t('terms.exampleValue')
          : t(which === 'rate' ? 'terms.rateUnknown' : 'terms.paymentUnknown');

const years = (t: TFunction<'quick'>, months: number) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return (
    [y ? t('years', { count: y }) : '', m ? t('months', { count: m }) : ''].filter(Boolean).join(' ') || t('underMonth')
  );
};

function Quick({
  title,
  answer,
  detail,
  chart,
  notes,
  example = false,
  reading = false,
  children,
}: {
  /** Its numbers are still being read: `detail` and `chart` come from stand-ins and only hold their room. */
  reading?: boolean;
  /** The numbers that decide it are still examples: said beside the answer until they are typed. */
  example?: boolean;
  /** What the answer rests on, behind the info icon by the title. */
  notes?: ReactNode[];
  title: string;
  answer: ReactNode;
  detail?: ReactNode;
  /** The answer drawn, between the words and the fields. */
  chart?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation('quick');
  const { t: plan } = useTranslation('planning');
  return (
    <Card title={title} notes={notes}>
      <div className="quick">
        {example && <span className="chip quick-example">{t('terms.exampleNumbers')}</span>}
        <strong className="quick-answer">{reading ? '—' : answer}</strong>
        {detail && (
          <p className="muted">{reading ? <HeldText later={detail}>{plan('waiting.reading')}</HeldText> : detail}</p>
        )}
        {reading && chart ? <Held label={title}>{chart}</Held> : chart}
        {children && <div className="quick-fields">{children}</div>}
      </div>
    </Card>
  );
}

const MOST_YEARS = 100;

/** Two or three lines over the years for an answer card: no style switch, values on hover and keys. */
function YearLines({
  label,
  series,
  format,
  floor = null,
}: {
  label: string;
  series: PlotLine[];
  format: (n: number) => string;
  /** 0 for money that only grows from nothing; left out, the scale follows the values. */
  floor?: number | null;
}) {
  const { t } = useTranslation('quick');
  // Capped at a hundred years so a mistyped number of years stays drawable.
  const count = Math.min(MOST_YEARS + 1, Math.max(0, ...series.map(line => line.values.length)));
  if (count < 2) return null;
  return (
    <div className="quick-chart">
      <Plot
        label={label}
        height={150}
        floor={floor}
        format={format}
        interactiveStyle={false}
        representation="line"
        positions={Array.from({ length: count }, (_, i) => i / (count - 1))}
        labels={Array.from({ length: count }, (_, i) => (i ? t('debt.afterYear', { year: i }) : t('debt.now')))}
        series={series.map(line => ({ ...line, values: line.values.slice(0, count) }))}
      />
    </div>
  );
}

const Tools = ({ children }: { children: ReactNode }) => <div className="quick-grid">{children}</div>;

type Bar = { label: string; value: number; lead?: boolean };
/**
 * Two or three amounts on one scale; each row names its amount, so the bar only shows size. The amount the answer is
 * about takes the data colour.
 */
function Bars({ label, bars, format }: { label: string; bars: Bar[]; format: (n: number) => string }) {
  const shown = bars.filter(bar => Number.isFinite(bar.value));
  const max = Math.max(0, ...shown.map(bar => Math.abs(bar.value)));
  if (shown.length < 2 || !(max > 0)) return null;
  return (
    <ul className="quick-bars" aria-label={label}>
      {shown.map(bar => (
        <li key={bar.label} className={bar.lead ? 'lead' : undefined}>
          <span>{bar.label}</span>
          <strong className="num">{format(bar.value)}</strong>
          <span className="quick-bar" aria-hidden="true">
            <i style={{ width: `${Math.max(1, (Math.abs(bar.value) / max) * 100)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function GrowthTools({ v: known, field, format: shown, unknown, waiting }: ToolsProps) {
  const { t } = useTranslation('quick');
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['start']);
  const between = returnBetween(v.qFrom, v.qTo, v.qSpan);
  const double = doublingYears(v.rate);
  const doubled = double !== null && (
    <Bars
      label={t('growth.double')}
      format={format}
      bars={[
        { label: t('bars.invested'), value: v.start },
        { label: t('bars.inYears', { count: Math.round(double) }), value: v.start * 2, lead: true },
        { label: t('bars.inYears', { count: Math.round(double * 2) }), value: v.start * 4 },
      ]}
    />
  );
  const lump = lumpOrSpread({ amount: v.qLump, ratePercent: v.rate, months: Math.round(v.qSpread) });
  return (
    <Tools>
      <Quick
        title={t('growth.returned')}
        answer={between === null ? '—' : t('perYear', { rate: formatNumber(between) })}
        detail={t('growth.returnedNote')}
      >
        {field('qFrom', t('growth.from'))}
        {field('qTo', t('growth.to'))}
        {field('qSpan', t('growth.over'))}
      </Quick>
      <Quick
        title={t('growth.real')}
        answer={t('perYear', { rate: formatNumber(realRate(v.rate, v.inflation)) })}
        detail={t('growth.realNote', { rate: v.rate, inflation: v.inflation })}
        chart={
          <Bars
            label={t('growth.real')}
            format={n => t('percent', { value: formatNumber(n) })}
            bars={[
              { label: t('bars.yearly'), value: v.rate },
              { label: t('bars.afterInflation'), value: realRate(v.rate, v.inflation), lead: true },
            ]}
          />
        }
      />
      <Quick
        title={t('growth.double')}
        answer={double === null ? '—' : t('years', { count: Math.round(double * 10) / 10 })}
        detail={t('growth.doubleNote', { rate: v.rate })}
        chart={double !== null && (reading ? <Held label={t('growth.double')}>{doubled}</Held> : doubled)}
      />
      <Quick
        title={t('growth.lump')}
        answer={t(lump.difference >= 0 ? 'growth.atOnce' : 'growth.spread', {
          amount: shown(Math.abs(lump.difference)),
        })}
        detail={t('growth.lumpNote', { rate: v.rate })}
        chart={
          <Bars
            label={t('growth.lump')}
            format={shown}
            bars={[
              { label: t('bars.atOnce'), value: lump.lump, lead: lump.difference >= 0 },
              {
                label: t('bars.spread', { count: Math.round(v.qSpread) }),
                value: lump.spread,
                lead: lump.difference < 0,
              },
            ]}
          />
        }
      >
        {field('qLump', t('growth.amount'))}
        {field('qSpread', t('growth.spreadOver'))}
      </Quick>
    </Tools>
  );
}

export function RetirementTools({ v: known, field, format: shown, unknown = [], waiting }: ToolsProps) {
  const { t } = useTranslation('quick');
  const { t: plan } = useTranslation('planning');
  const needs = useNeeds(waiting);
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['start', 'monthly', 'spend']);
  const noSpend = !reading && unknown.includes('spend');
  const noSaving = !reading && unknown.includes('monthly');
  const ask = needs(noSpend ? t('goal.needsSpending') : plan('retirement.enterSaved'));
  const { share } = usePreferences();
  const real = realRate(v.rate, v.inflation);
  const income = portfolioIncome({ balance: v.start, withdrawalPercent: v.withdrawal });
  const need = Math.max(0, v.spend - v.other);
  const forIncome = portfolioForIncome({ monthly: need, yieldPercent: v.qYield });
  const rate = v.monthly + v.spend > 0 ? (v.monthly / (v.monthly + v.spend)) * 100 : 0;
  const freedom = yearsToFreedom({
    savingsRatePercent: rate,
    realReturnPercent: real,
    withdrawalPercent: v.withdrawal,
  });
  const lasts = howLongItLasts({ balance: v.start, monthly: need, ratePercent: real });
  return (
    <Tools>
      <Quick
        title={t('retirement.rate')}
        reading={reading}
        answer={noSpend || noSaving ? '—' : share(rate, 0)}
        detail={
          noSpend || noSaving
            ? ask
            : freedom === null
              ? t('retirement.never')
              : t('retirement.work', { years: t('years', { count: freedom }) })
        }
      />
      <Quick
        title={t('retirement.income')}
        reading={reading}
        answer={t('perMonth', { amount: format(income.monthly) })}
        detail={t('retirement.incomeNote', {
          balance: format(v.start),
          rate: v.withdrawal,
          yearly: format(income.yearly),
        })}
        chart={
          <Bars
            label={t('retirement.income')}
            format={format}
            bars={[
              { label: t('bars.fromInvestments'), value: income.monthly, lead: true },
              ...(noSpend ? [] : [{ label: t('bars.spending'), value: need }]),
            ]}
          />
        }
      />
      <Quick
        title={t('retirement.dividends')}
        reading={reading}
        answer={noSpend || forIncome === null ? '—' : format(forIncome)}
        detail={
          noSpend
            ? ask
            : forIncome === null
              ? t('retirement.yieldNeeded')
              : t('retirement.dividendsNote', { amount: format(need), rate: v.qYield })
        }
        chart={
          !noSpend &&
          forIncome !== null && (
            <Bars
              label={t('retirement.dividends')}
              format={format}
              bars={[
                { label: t('bars.needed'), value: forIncome, lead: true },
                { label: t('bars.invested'), value: v.start },
              ]}
            />
          )
        }
      >
        {field('qYield', t('retirement.yield'))}
      </Quick>
      <Quick
        title={t('retirement.stopped')}
        reading={reading}
        // Nothing invested has nothing to last: said so, not "1 month" or "indefinitely".
        answer={v.start <= 0 || noSpend ? '—' : lasts === null ? t('retirement.lasts') : years(t, lasts)}
        detail={
          v.start > 0 && noSpend
            ? ask
            : t(
                v.start <= 0
                  ? 'retirement.nothingInvested'
                  : lasts === null
                    ? 'retirement.forever'
                    : 'retirement.howLong',
              )
        }
        chart={
          !noSpend && (
            <Bars
              label={t('retirement.stopped')}
              format={format}
              bars={[
                { label: t('bars.invested'), value: v.start, lead: true },
                { label: t('bars.yearOfSpending'), value: need * 12 },
              ]}
            />
          )
        }
      />
    </Tools>
  );
}

export function GoalTools({ v: known, field, format: shown, unknown = [], waiting }: ToolsProps) {
  const { t } = useTranslation('quick');
  const needs = useNeeds(waiting);
  const { reading, v, format } = heldFrom({ v: known, unknown, waiting, format: shown }, ['goalSaved', 'spend']);
  const fund = v.spend * v.qFundMonths;
  const covered = v.spend > 0 ? v.goalSaved / v.spend : 0;
  // Without known spending, a fund of 0 and 0 months covered would read as facts.
  const noSpend = !reading && unknown.includes('spend');
  return (
    <Tools>
      <Quick
        title={t('goal.fund')}
        reading={reading}
        answer={noSpend ? '—' : format(fund)}
        detail={
          noSpend
            ? needs(t('goal.needsSpending'))
            : t(reading || covered >= v.qFundMonths ? 'goal.coversEnough' : 'goal.covers', {
                months: formatNumber(covered),
              })
        }
        chart={
          !noSpend && (
            <Bars
              label={t('goal.fund')}
              format={format}
              bars={[
                { label: t('bars.fund', { count: Math.round(v.qFundMonths) }), value: fund, lead: true },
                { label: t('bars.cash'), value: v.goalSaved },
              ]}
            />
          )
        }
      >
        {field('qFundMonths', t('goal.monthsToCover'), t('goal.monthsHint'))}
      </Quick>
      <Quick
        title={t('goal.cost')}
        answer={shown(futureCost(v.qCost, v.inflation, v.qCostYears))}
        detail={t('goal.costNote', { rate: v.inflation })}
      >
        {field('qCost', t('goal.today'))}
        {field('qCostYears', t('goal.in'))}
      </Quick>
    </Tools>
  );
}

const FIRST_YEARS = 5;

export function DebtTools({
  v,
  field,
  format,
  debts,
  value,
  terms,
  termsOf,
}: ToolsProps & {
  debts: Account[];
  value: (a: Account) => number;
  /** The one-loan view's rate and payment. */
  terms: DebtTerms;
  /** Each debt's own, by account id. */
  termsOf: Record<string, DebtTerms>;
}) {
  const { t } = useTranslation('quick');
  const { currency } = usePreferences();
  // The first years read as the story; the rest of a long schedule waits behind a button.
  const [allYears, setAllYears] = useState(false);
  // Without a rate and a payment there is no payoff to project: nothing below is drawn from a stand-in.
  const known = terms.complete;
  const example = terms.rate.from === 'example' || terms.payment.from === 'example';
  // Every answer built on example terms carries a short Illustrative mark; which terms are examples is said once, above.
  const marked = (note: string, uses: boolean): ReactNode =>
    uses ? (
      <>
        <IllustrativeMark /> {note}
      </>
    ) : (
      note
    );
  const rateExample = terms.rate.from === 'example';
  // Nothing owed asks no payment: no "€0 a month" worked out from a zero.
  const payment =
    terms.rate.value === null || v.balance <= 0
      ? null
      : loanPayment({ balance: v.balance, ratePercent: v.loanRate, years: v.qTerm });
  const schedule = useMemo(
    () => (known ? loanSchedule({ balance: v.balance, ratePercent: v.loanRate, payment: v.payment + v.extra }) : []),
    [known, v.balance, v.loanRate, v.payment, v.extra],
  );
  const choice = known
    ? overpayOrInvest({
        balance: v.balance,
        ratePercent: v.loanRate,
        payment: v.payment,
        extra: v.extra,
        investReturnPercent: v.rate,
      })
    : null;
  const list = debts.map(d => ({
    id: d.id,
    name: d.name,
    balance: value(d),
    ratePercent: v[`debtRate:${d.id}`],
    payment: v[`debtPay:${d.id}`],
    terms: termsOf[d.id],
  }));
  // Every debt needs its own rate and minimum before an order can be compared.
  const listKnown = list.every(d => d.terms?.complete);
  const { highestFirst, smallestFirst } = listKnown
    ? debtStrategies(list, v.extra)
    : { highestFirst: null, smallestFirst: null };
  // Both orders clear the debts: their interest is drawn, and the words below each say only how long it takes.
  const both = Boolean(highestFirst && smallestFirst);
  // Equal as shown is a tie: neither is drawn as the better one.
  const tie = Boolean(
    highestFirst && smallestFirst && sameAmount(highestFirst.interest, smallestFirst.interest, placesOf(currency)),
  );
  // What is left year by year, as it is and with the extra: the gap between the two lines is what the extra buys.
  const asIs = useMemo(
    () =>
      known && v.extra > 0 ? loanSchedule({ balance: v.balance, ratePercent: v.loanRate, payment: v.payment }) : [],
    [known, v.balance, v.loanRate, v.payment, v.extra],
  );
  const span = Math.max(schedule.length, asIs.length);
  // "Sooner" only when the loan as it is does get cleared within the years drawn; a payment that barely covers the
  // interest runs past them, and there is no end to be sooner than.
  const clears = asIs.length > 0 && asIs.at(-1)!.left <= 0.005;
  const sooner = clears
    ? (loanPayoff({ balance: v.balance, ratePercent: v.loanRate, payment: v.payment, extra: v.extra }).monthsSaved ?? 0)
    : 0;
  // The payment alone never brings it down, and only the extra does: the one line drawn includes it, and says so.
  const onlyWithExtra = known && v.extra > 0 && asIs.length === 0;
  const chartNote = sooner
    ? t('debt.chartSooner', { extra: format(v.extra), sooner: years(t, sooner) })
    : onlyWithExtra
      ? t('debt.chartOnlyExtra', { extra: format(v.extra) })
      : asIs.length && !clears
        ? t('debt.chartNever')
        : t('debt.chartNote');
  const line = (rows: { left: number }[]) => [
    v.balance,
    ...Array.from({ length: span }, (_, i) => (rows[i] ?? { left: 0 }).left),
  ];
  return (
    <>
      {schedule.length > 0 && v.balance > 0 && (
        <Card title={t('debt.chart')} subtitle={marked(chartNote, example)}>
          <LinesChart
            projected
            label={t('debt.chart')}
            format={format}
            labels={[t('debt.now'), ...Array.from({ length: span }, (_, i) => t('debt.afterYear', { year: i + 1 }))]}
            series={[
              ...(asIs.length
                ? [
                    {
                      key: 'asIs',
                      label: t('debt.lineAsIs'),
                      color: 'var(--chart-compare)',
                      pattern: 'dots' as const,
                      values: line(asIs),
                    },
                  ]
                : []),
              {
                key: 'planned',
                label:
                  asIs.length || onlyWithExtra ? t('debt.lineExtra', { extra: format(v.extra) }) : t('debt.lineLeft'),
                color: 'var(--data)',
                values: line(schedule),
              },
            ]}
          />
        </Card>
      )}
      <Tools>
        <Quick
          title={t('debt.payment')}
          answer={payment === null ? '—' : t('perMonth', { amount: format(payment) })}
          detail={
            v.balance <= 0
              ? t('debt.nothingOwed')
              : terms.rate.value === null
                ? t('terms.rateUnknown')
                : marked(t('debt.paymentNote'), rateExample)
          }
        >
          {field('qTerm', t('debt.term'))}
        </Quick>
        <LoanComparison
          v={v}
          field={field}
          format={format}
          rateKnown={terms.rate.value !== null}
          mark={note => marked(note, rateExample)}
        />
        <Quick
          title={t('debt.early')}
          answer={!choice ? '—' : t(choice.better === 'overpay' ? 'debt.overpay' : 'debt.invest')}
          detail={
            !known
              ? t('terms.unavailable')
              : !choice
                ? t('debt.raiseFirst')
                : marked(t('debt.earlyNote', { extra: format(v.extra), rate: v.rate }), example)
          }
          chart={
            choice && (
              <Bars
                label={t('debt.early')}
                format={format}
                bars={[
                  { label: t('bars.investing'), value: choice.invest, lead: choice.better !== 'overpay' },
                  { label: t('bars.payingEarly'), value: choice.overpay, lead: choice.better === 'overpay' },
                ]}
              />
            )
          }
        />
      </Tools>
      {list.length > 1 && (
        <Card title={t('debt.first')} subtitle={t('debt.firstNote', { extra: format(v.extra) })}>
          <div className="quick-fields debt-fields">
            {list.map(d => (
              <div key={d.id}>
                <strong>
                  {d.name}, {format(d.balance)}
                </strong>
                {field(`debtRate:${d.id}`, t('debt.rate'), termNote(t, 'rate', d.terms?.rate.from ?? null))}
                {field(`debtPay:${d.id}`, t('debt.minimum'), termNote(t, 'payment', d.terms?.payment.from ?? null))}
              </div>
            ))}
          </div>
          {both && highestFirst && smallestFirst && (
            <Bars
              label={t('bars.interestPaid')}
              format={format}
              bars={[
                {
                  label: t('debt.highestFirst'),
                  value: highestFirst.interest,
                  lead: !tie && highestFirst.interest < smallestFirst.interest,
                },
                {
                  label: t('debt.smallestFirst'),
                  value: smallestFirst.interest,
                  lead: !tie && smallestFirst.interest < highestFirst.interest,
                },
              ]}
            />
          )}
          {!listKnown ? (
            <p className="muted">{t('terms.unavailable')}</p>
          ) : (
            <div className="stats">
              <div>
                <strong>{t('debt.highestFirst')}</strong>
                <p className="muted">
                  {highestFirst
                    ? both
                      ? t('debt.clears', { time: years(t, highestFirst.months) })
                      : t('debt.outcome', {
                          time: years(t, highestFirst.months),
                          amount: format(highestFirst.interest),
                        })
                    : t('debt.notCovered')}
                </p>
              </div>
              <div>
                <strong>{t('debt.smallestFirst')}</strong>
                <p className="muted">
                  {smallestFirst
                    ? both
                      ? t('debt.clears', { time: years(t, smallestFirst.months) })
                      : t('debt.outcome', {
                          time: years(t, smallestFirst.months),
                          amount: format(smallestFirst.interest),
                        })
                    : t('debt.notCovered')}
                </p>
              </div>
            </div>
          )}
        </Card>
      )}
      {schedule.length > 0 && (
        <Card
          title={t('debt.byYear')}
          subtitle={
            example ? (
              <>
                <IllustrativeMark /> {v.extra > 0 && t('debt.byYearExtra', { extra: format(v.extra) })}
              </>
            ) : v.extra > 0 ? (
              t('debt.byYearExtra', { extra: format(v.extra) })
            ) : undefined
          }
        >
          <ScrollTable label={t('debt.byYear')}>
            <table>
              <thead>
                <tr>
                  <th>{t('debt.year')}</th>
                  <th className="right">{t('debt.interest')}</th>
                  <th className="right">{t('debt.paidOff')}</th>
                  <th className="right">{t('debt.left')}</th>
                </tr>
              </thead>
              <tbody>
                {(allYears ? schedule : schedule.slice(0, FIRST_YEARS)).map(r => (
                  <tr key={r.year}>
                    <td>{r.year}</td>
                    <td className="right num">{format(r.interest)}</td>
                    <td className="right num">{format(r.capital)}</td>
                    <td className="right num">{format(r.left)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
          {schedule.length > FIRST_YEARS && (
            <button
              type="button"
              className="text-button"
              aria-expanded={allYears}
              onClick={() => setAllYears(all => !all)}
            >
              {allYears ? t('debt.fewerYears') : t('debt.allYears', { count: schedule.length })}
            </button>
          )}
        </Card>
      )}
    </>
  );
}

export function ChoicesTools({
  v,
  field,
  format,
  income,
  unknown = [],
  waiting,
  typed = () => false,
}: ToolsProps & { income: number | null }) {
  const { t } = useTranslation('quick');
  const needs = useNeeds(waiting);
  const held = heldFrom({ v, unknown, waiting, format }, ['start', 'monthly']);
  // The saving the fee is charged on couldn't be read: its cost isn't known.
  const unread = !held.reading && Boolean(waiting) && unknown.includes('monthly');
  const home = rentOrBuyCase({
    price: v.qPrice,
    depositPercent: v.qDeposit,
    mortgageRatePercent: v.qMortgage,
    termYears: v.qMortgageYears,
    ownCostPercent: v.qOwnCost,
    buyCostPercent: v.qBuyCost,
    growthPercent: v.qHomeGrowth,
    rent: v.qRent,
    rentGrowthPercent: v.inflation,
    investReturnPercent: v.rate,
    years: Math.max(1, Math.round(v.qStay)),
  });
  const fee = feeDrag({
    start: held.v.start,
    monthly: held.v.monthly,
    ratePercent: v.rate,
    feePercent: v.qFee,
    years: Math.round(v.years),
  });
  const habitYears = compoundGrowth({ monthly: v.qHabit, ratePercent: v.rate, years: 10 });
  const habit = habitYears.at(-1)!;
  return (
    <Tools>
      <Quick
        title={t('choices.rentBuy')}
        example={!typed('qPrice') || !typed('qRent')}
        answer={t(home.close ? 'choices.close' : home.better === 'buy' ? 'choices.buy' : 'choices.rent')}
        detail={
          <>
            {t('choices.rentBuyNote', {
              years: t('years', { count: Math.round(v.qStay) }),
              buy: format(home.buy),
              rent: format(home.rent),
              payment: format(home.payment),
            })}
            <span className="assumption-chips quick-rests">
              <span className="chip">{t('choices.restsHome', { rate: v.qHomeGrowth })}</span>
              <span className="chip">{t('choices.restsInvest', { rate: v.rate })}</span>
              <span className="chip">{t('choices.restsRent', { rate: v.inflation })}</span>
            </span>
            {t(home.better === 'buy' ? 'choices.ifHomes' : 'choices.ifInvest', {
              rate: formatNumber(home.downside.percent, 2, 0),
              side: t(home.downside.better === 'buy' ? 'choices.sideBuy' : 'choices.sideRent'),
              amount: format(Math.abs(home.downside.buy - home.downside.rent)),
            })}
          </>
        }
        chart={
          <YearLines
            label={t('choices.rentBuyChart')}
            format={format}
            series={[
              { key: 'buy', label: t('choices.lineBuy'), color: 'var(--data)', values: home.path.map(p => p.buy) },
              {
                key: 'rent',
                label: t('choices.lineRent'),
                color: 'var(--chart-compare)',
                pattern: 'dots',
                values: home.path.map(p => p.rent),
              },
            ]}
          />
        }
      >
        {field('qPrice', t('choices.price'))}
        {field('qDeposit', t('choices.deposit'))}
        {field('qMortgage', t('choices.mortgage'))}
        {field('qMortgageYears', t('choices.mortgageTerm'))}
        {field('qRent', t('choices.rentMonth'))}
        {field('qStay', t('choices.stay'))}
        {field('qHomeGrowth', t('choices.homeGrowth'))}
        {field('qOwnCost', t('choices.upkeep'), t('choices.upkeepHint'))}
        {field('qBuyCost', t('choices.buyCosts'), t('choices.buyCostsHint'))}
      </Quick>
      <CarCost v={v} field={field} format={format} income={income} waiting={waiting} typed={typed} />
      <Quick
        title={t('choices.fees')}
        reading={held.reading}
        answer={unread ? '—' : format(fee.lost)}
        detail={
          unread
            ? needs('')
            : t('choices.feesNote', { rate: v.qFee, years: t('years', { count: Math.round(v.years) }) })
        }
        chart={
          !unread && (
            <YearLines
              label={t('choices.feesChart')}
              floor={0}
              format={held.format}
              series={[
                {
                  key: 'without',
                  label: t('choices.lineNoFee'),
                  color: 'var(--data)',
                  values: fee.path.map(p => p.without),
                },
                {
                  key: 'withFee',
                  label: t('choices.lineFee', { rate: v.qFee }),
                  color: 'var(--chart-compare)',
                  pattern: 'dots',
                  values: fee.path.map(p => p.withFee),
                },
              ]}
            />
          )
        }
      >
        {field('qFee', t('choices.fee'))}
      </Quick>
      <Quick
        title={t('choices.habit')}
        answer={format(habit.balance)}
        detail={t('choices.habitNote', { amount: format(v.qHabit), rate: v.rate })}
        chart={
          <YearLines
            label={t('choices.habitChart')}
            floor={0}
            format={format}
            series={[
              {
                key: 'invested',
                label: t('choices.lineInvested'),
                color: 'var(--data)',
                values: habitYears.map(row => row.balance),
              },
              {
                key: 'spent',
                label: t('choices.lineSpent'),
                color: 'var(--chart-compare)',
                pattern: 'dots',
                values: habitYears.map(row => row.contributed),
              },
            ]}
          />
        }
      >
        {field('qHabit', t('choices.spent'))}
      </Quick>
    </Tools>
  );
}

function LoanComparison({
  v,
  field,
  format,
  rateKnown,
  mark,
}: ToolsProps & { rateKnown: boolean; mark: (note: string) => ReactNode }) {
  const { t } = useTranslation('quick');
  const { currency } = usePreferences();
  const [a, b] = compareLoans({
    balance: v.balance,
    loans: [
      { ratePercent: v.loanRate, years: v.qTerm, fees: v.qFeesA },
      { ratePercent: v.qRateB, years: v.qTermB, fees: v.qFeesB },
    ],
  });
  // Nothing owed: no loan to compare, so no answer worked out from a zero.
  const owed = v.balance > 0;
  const cheaper =
    !owed || !rateKnown || a.total === null || b.total === null
      ? null
      : sameAmount(a.total, b.total, placesOf(currency))
        ? 'same'
        : a.total < b.total
          ? 'first'
          : 'second';
  return (
    <Quick
      title={t('loans.title')}
      answer={
        cheaper === null
          ? '—'
          : cheaper === 'same'
            ? t('loans.same')
            : t(cheaper === 'first' ? 'loans.first' : 'loans.second', {
                amount: format(Math.abs((a.total ?? 0) - (b.total ?? 0))),
              })
      }
      detail={
        !owed
          ? t('debt.nothingOwed')
          : !rateKnown
            ? t('terms.rateUnknown')
            : cheaper === null
              ? t('loans.term')
              : mark(
                  t('loans.note', {
                    balance: format(v.balance),
                    rate: v.loanRate,
                    years: t('years', { count: Math.round(v.qTerm) }),
                    paymentA: format(a.payment ?? 0),
                    paymentB: format(b.payment ?? 0),
                  }),
                )
      }
      chart={
        cheaper !== null && (
          <Bars
            label={t('loans.title')}
            format={format}
            bars={[
              { label: t('bars.firstLoan'), value: a.total ?? 0, lead: cheaper === 'first' },
              { label: t('bars.secondLoan'), value: b.total ?? 0, lead: cheaper === 'second' },
            ]}
          />
        )
      }
    >
      {field('qFeesA', t('loans.feesA'))}
      {field('qRateB', t('loans.rateB'))}
      {field('qTermB', t('loans.termB'))}
      {field('qFeesB', t('loans.feesB'))}
    </Quick>
  );
}

const CarShare = ({ reading, label, children }: { reading: boolean; label: string; children: ReactNode }) =>
  reading ? <Held label={label}>{children}</Held> : children;

function CarCost({
  v,
  field,
  format,
  income: known,
  waiting,
  typed = () => false,
}: ToolsProps & {
  /** Usual income a month from Cash flow, the one denominator for the share and the 10% bar; null when unknown. */
  income: number | null;
}) {
  const { t } = useTranslation('quick');
  const { shareNumber } = usePreferences();
  // While the income is read, an ordinary one stands in for the room its share and bars take.
  const reading = known === null && waiting === 'reading';
  const income = reading ? 3000 : known;
  const car = carCost({
    price: v.qCar,
    downPercent: v.qCarDown,
    ratePercent: v.qCarRate,
    years: v.qCarYears,
    running: v.qCarRunning,
    income: income ?? 0,
  });
  const met = [
    car.guide.down && t('car.down'),
    car.guide.term && t('car.fourYears'),
    car.guide.share && t('car.underTenth'),
  ].filter(part => part !== false);
  return (
    <Quick
      title={t('car.title')}
      example={!typed('qCar')}
      notes={[t('car.guide')]}
      answer={t('car.answer', { amount: format(car.monthly) })}
      chart={
        <CarShare reading={reading} label={t('car.title')}>
          <p className="quick-share">
            {car.sharePercent === null
              ? t('car.incomeUnknown')
              : t('car.share', { share: shareNumber(Math.round(car.sharePercent)) })}
          </p>
          {car.sharePercent !== null && income !== null && (
            <Bars
              label={t('car.title')}
              format={format}
              bars={[
                { label: t('bars.car'), value: car.monthly, lead: true },
                { label: t('bars.tenth'), value: income / 10 },
              ]}
            />
          )}
        </CarShare>
      }
      detail={t(met.length === 3 ? 'car.noteAll' : met.length ? 'car.noteSome' : 'car.noteNone', {
        payment: format(car.payment),
        running: format(v.qCarRunning),
        list: listText(met),
      })}
    >
      {field('qCar', t('car.price'))}
      {field('qCarDown', t('car.upFront'))}
      {field('qCarRate', t('car.rate'))}
      {field('qCarYears', t('car.term'))}
      {field('qCarRunning', t('car.running'), t('car.runningHint'))}
    </Quick>
  );
}
