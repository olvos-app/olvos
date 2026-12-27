// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The debt calculator: when what is owed is paid off, and what paying extra saves.
import '../../i18n/text/planning';
import '../../i18n/text/quick';

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { loanPayoff } from '../../../shared/planning/planning.mjs';
import { Stat } from '../../components/ui/ui';
import { monthsAhead } from '../../lib/dates';
import { type DebtTerms, exampleText, termNote } from './QuickTools';
import { duration, Layout, type ToolProps } from './shared';

export function Loan({
  v,
  field,
  actions,
  hint,
  format,
  tools,
  terms,
  several,
  invalid,
}: ToolProps & { tools?: ReactNode; terms: DebtTerms; several: boolean; invalid: boolean }) {
  const { t } = useTranslation('planning');
  const { t: q } = useTranslation('quick');
  const loan = loanPayoff({ balance: v.balance, ratePercent: v.loanRate, payment: v.payment, extra: v.extra });
  const example = terms.rate.from === 'example' || terms.payment.from === 'example';
  // An answer built on example terms says so beside it.
  const note = example
    ? exampleText(q, terms.rate.from === 'example', terms.payment.from === 'example', several)
    : undefined;
  const owed = <Stat label={t('fields.balance')} value={format(v.balance)} />;
  const { base, faster } = loan;
  const ends = (run: NonNullable<typeof base>) =>
    run.beyond ? undefined : t('loan.when', { date: monthsAhead(run.months), amount: format(run.interest) });
  const lasts = (run: NonNullable<typeof base>) => (run.beyond ? t('loan.beyond') : duration(t, run.months));
  return (
    <Layout
      summary={[
        t('summary.owed', { amount: format(v.balance) }),
        terms.rate.from ? t('summary.interest', { rate: v.loanRate }) : t('summary.interestUnknown'),
        terms.payment.from ? t('summary.payment', { amount: format(v.payment) }) : t('summary.paymentUnknown'),
      ]}
      form={
        <>
          {field('balance', t('fields.balance'), hint && t('fields.balanceHint'))}
          {field('loanRate', t('fields.loanRate'), termNote(q, 'rate', terms.rate.from))}
          {field('payment', t('fields.payment'), termNote(q, 'payment', terms.payment.from))}
          {field('extra', t('fields.extra'))}
          {actions}
        </>
      }
    >
      <div className="stats answer">
        {invalid ? (
          // A number the form doesn't take isn't worked out as some other number: no answer until it is fixed.
          <Stat className="stat-answer" label={t('loan.paidOff')} value="—" hint={t('loan.fixInput')} />
        ) : v.balance <= 0 ? (
          // Nothing owed: one plain answer, and nothing worked out from a zero.
          <Stat
            className="stat-answer"
            label={t('fields.balance')}
            value={t('loan.nothingOwed')}
            hint={t('loan.enterBalance')}
          />
        ) : !terms.complete ? (
          // A missing rate or payment: no payoff date or interest is made up from a stand-in.
          <>
            <Stat className="stat-answer" label={t('loan.paidOff')} value="—" hint={q('terms.unavailable')} />
            {owed}
          </>
        ) : (
          <>
            <Stat
              className="stat-answer"
              label={t('loan.paidOff')}
              value={base ? lasts(base) : t('loan.never')}
              hint={
                <>
                  {base ? ends(base) : t('loan.notEnough')}
                  {note && <span className="answer-note">{note}</span>}
                </>
              }
            />
            {v.extra > 0 && faster && (
              <Stat
                label={t('loan.withExtra', { amount: format(v.extra) })}
                value={lasts(faster)}
                hint={ends(faster)}
              />
            )}
            {/* With no saving to tell, what is owed stands there instead. */}
            {v.extra > 0 && base && faster && !base.beyond && !faster.beyond ? (
              <Stat
                label={t('loan.save')}
                value={format(loan.interestSaved!)}
                hint={
                  loan.monthsSaved ? t('loan.saveHint', { time: duration(t, loan.monthsSaved) }) : t('loan.noTimeSaved')
                }
              />
            ) : (
              owed
            )}
          </>
        )}
      </div>
      {tools}
    </Layout>
  );
}
