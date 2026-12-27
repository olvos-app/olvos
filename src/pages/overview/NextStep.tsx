// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The one thing worth doing next, beside net worth: the first open inbox question, a check that couldn't run, a bill due
// within the week, or that nothing needs you. The rest wait in the inbox, one press away.
import '../../i18n/text/overview';

import { CalendarClock, CircleAlert, CircleCheck, CircleHelp, Inbox as InboxIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { routeFromHash } from '../../../shared/app/routes.mjs';
import { addDays, localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useInboxText } from '../../app/useInboxText';
import { useRecurringRead } from '../../components/cashflow/Recurring';
import { SourceHealth } from '../../components/sources/SourceHealth';
import { Button } from '../../components/ui/primitives/button';
import type { InboxItem, RecurringData } from '../../lib/api';
import { openAttention, useInbox } from '../../lib/attention';
import { shortDate } from '../../lib/model';
import type { Account } from '../../types';

/** A bill is the next step once it is this close. */
const BILL_DAYS = 7;

export function Step({
  icon,
  title,
  detail,
  tone = 'calm',
  children,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  tone?: 'calm' | 'warn';
  children?: ReactNode;
}) {
  const { t } = useTranslation('overview');
  return (
    <section className={`card next-step tone-${tone}`} aria-label={t('next.label')}>
      <div className="next-step-body">
        <span className="next-step-icon" aria-hidden="true">
          {icon}
        </span>
        <div>
          <strong className="next-step-title">{title}</strong>
          {detail && <p className="next-step-detail">{detail}</p>}
        </div>
      </div>
      {children && <div className="next-step-actions">{children}</div>}
    </section>
  );
}

type Bill = RecurringData['upcoming']['items'][number];
type Next =
  | { kind: 'loading' }
  | { kind: 'failed'; what: 'inbox' | 'bills'; retry: () => void }
  | { kind: 'question'; item: InboxItem; rest: number }
  | { kind: 'unknown' }
  | { kind: 'bill'; bill: Bill }
  /** Every read is in and nothing else is next: `waiting` questions can wait. */
  | { kind: 'clear'; waiting: number };

/**
 * What comes next, in order: a question about what the figures rest on, any other open question, a check that couldn't
 * run, a bill due soon. Only when all of it was read, and read now, is nothing next.
 */
function useNext(): Next {
  const inbox = useInbox();
  const bills = useRecurringRead();
  const { hiddenPages } = usePreferences();
  const { data } = inbox;
  const open = data?.items.filter(item => !item.wait) ?? [];
  const item = open.find(one => one.group === 'data') ?? open[0];
  if (item) return { kind: 'question', item, rest: data!.items.length - 1 };
  // An earlier answer that couldn't be renewed doesn't say nothing is open now.
  if (inbox.failed) return { kind: 'failed', what: 'inbox', retry: inbox.retry };
  if (!data) return { kind: 'loading' };
  if (data.unknown.length) return { kind: 'unknown' };
  if (!hiddenPages.includes('cash-flow')) {
    const bill = bills.data?.upcoming.items.find(one => one.date <= addDays(localDate(), BILL_DAYS));
    if (bill) return { kind: 'bill', bill };
    if (bills.failed) return { kind: 'failed', what: 'bills', retry: bills.retry };
    if (!bills.data) return { kind: 'loading' };
  }
  return { kind: 'clear', waiting: data.items.length };
}

/**
 * The next step and, when an account needs a look, its notice: in the next step's place when that is the question or
 * nothing else is next, else in the page's attention area. Never in both. `first` is a first look still open, which
 * comes before everything else.
 */
export function useNextStep(accounts: Account[], first: ReactNode) {
  const next = useNext();
  if (first) return { step: first, notice: <SourceHealth accounts={accounts} variant="area" /> };
  const inPlace = next.kind === 'clear' || (next.kind === 'question' && next.item.key === 'sources.saved');
  const card = <NextCard next={next} />;
  return {
    step: inPlace ? <SourceHealth accounts={accounts} variant="area" otherwise={card} /> : card,
    notice: inPlace ? null : <SourceHealth accounts={accounts} variant="area" />,
  };
}

const openInbox = (event: { currentTarget: HTMLElement }) => openAttention('inbox', event.currentTarget);

function NextCard({ next }: { next: Next }) {
  const { t } = useTranslation('overview');
  const { navigate } = useRoute();
  const { format } = usePreferences();
  const { title, detail, touches } = useInboxText();
  if (next.kind === 'loading') {
    return (
      // Shaped like the card that comes, its two lines and its button held, so nothing under it moves.
      <section className="card next-step is-loading" aria-label={t('next.label')} aria-busy="true">
        <span className="sr-only">{t('next.checking')}</span>
        <div className="next-step-body" aria-hidden="true">
          <span className="next-step-icon" />
          <div className="grow">
            <span className="loading-line" />
            <span className="loading-line" />
          </div>
        </div>
        <div className="next-step-actions" aria-hidden="true" />
      </section>
    );
  }
  if (next.kind === 'failed') {
    const bills = next.what === 'bills';
    return (
      <Step
        icon={<CircleHelp size={22} />}
        title={t(bills ? 'next.billsFailed' : 'next.failed')}
        detail={t(bills ? 'next.billsFailedHint' : 'next.failedHint')}
        tone="warn"
      >
        <Button variant="primary" onClick={next.retry}>
          {t('next.retry')}
        </Button>
      </Step>
    );
  }
  if (next.kind === 'question') {
    const { item, rest } = next;
    const data = item.group === 'data';
    return (
      <Step
        icon={data ? <CircleAlert size={22} /> : <InboxIcon size={22} />}
        title={title(item)}
        detail={detail(item) || touches(item)}
        tone={data ? 'warn' : 'calm'}
      >
        <Button
          variant="primary"
          onClick={() => {
            const route = routeFromHash(item.route);
            navigate(route.page, route.sub, route.params);
          }}
        >
          {t('next.review')}
        </Button>
        {rest > 0 && (
          <button type="button" className="text-button" aria-haspopup="dialog" onClick={openInbox}>
            {t('next.more', { count: rest })}
          </button>
        )}
      </Step>
    );
  }
  // Nothing is known to need a look, but part of it couldn't be checked: never told as all clear.
  if (next.kind === 'unknown') {
    return (
      <Step icon={<CircleHelp size={22} />} title={t('next.unknown')} tone="warn">
        <Button variant="secondary" aria-haspopup="dialog" onClick={openInbox}>
          {t('next.see')}
        </Button>
      </Step>
    );
  }
  if (next.kind === 'bill') {
    const { bill } = next;
    return (
      <Step
        icon={<CalendarClock size={22} />}
        title={t(bill.late ? 'next.billLate' : 'next.bill', { name: bill.name, date: shortDate(bill.date) })}
        detail={format(bill.value)}
      >
        <Button variant="primary" onClick={() => navigate('cash-flow', '', { section: 'insights' })}>
          {t('next.bills')}
        </Button>
      </Step>
    );
  }
  const { waiting } = next;
  return (
    <Step
      icon={<CircleCheck size={22} />}
      title={t('next.clear')}
      detail={waiting ? t('next.wait', { count: waiting }) : t('next.clearHint')}
    >
      {waiting > 0 && (
        <button type="button" className="text-button" aria-haspopup="dialog" onClick={openInbox}>
          {t('next.seeWaiting')}
        </button>
      )}
    </Step>
  );
}
