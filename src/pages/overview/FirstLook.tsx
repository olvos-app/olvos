// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The first source, seen through: whether its figures match what the person knows, then one thing they already explain.
// It takes the next step's place while there is a single source, and is gone once answered.
import '../../i18n/text/overview';

import { CircleHelp, Lightbulb, SearchCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { formatPeriod, localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { Button } from '../../components/ui/primitives/button';
import { accountPage } from '../../lib/accountPage';
import { firstFlow, singleSource } from '../../lib/firstlook.mjs';
import { shortDate } from '../../lib/model';
import { Step } from './NextStep';
import { useFlowMonths } from './useFlowMonths';

const KEY = 'olvos-first-look';
/** Accounts named in the check; the rest are counted. */
const NAMED = 3;
type Stage = 'check' | 'explain' | 'done';

function readStage(): Stage {
  try {
    const kept = localStorage.getItem(KEY); // convention: allow storage
    return kept === 'explain' || kept === 'done' ? kept : 'check';
  } catch {
    return 'check';
  }
}

/** The stage a single source of the person's own is at, or none: with a second source, or the sample, it is over. */
export function useFirstLook() {
  const { allAccounts, workspace } = useModel();
  const [stage, setStage] = useState(readStage);
  function go(next: Stage) {
    setStage(next);
    try {
      localStorage.setItem(KEY, next); // convention: allow storage
    } catch {
      // Not kept in private mode: asked again next time.
    }
  }
  const open = stage !== 'done' && !workspace.demo && singleSource(allAccounts) && workspace.accounts.length > 0;
  return { stage: open ? stage : ('done' as const), go };
}

/** `change` is the net worth change the page shows and the day it counts from; `onWhy` opens why it changed. */
export function FirstLook({
  stage,
  go,
  change,
  onWhy,
}: {
  stage: 'check' | 'explain';
  go: (next: Stage) => void;
  change: { amount: number; since: string } | null;
  onWhy: () => void;
}) {
  const { t } = useTranslation('overview');
  const { navigate } = useRoute();
  const { setPeriod } = useData();
  const { format, hiddenPages } = usePreferences();
  const { accounts } = useModel().workspace;
  const months = useFlowMonths();

  if (stage === 'check') {
    const unknown = accounts.find(account => account.balanceUnknown);
    if (unknown) {
      return (
        <Step
          icon={<CircleHelp size={22} />}
          title={t(unknown.source ? 'next.firstNoBalance' : 'next.firstUnknown', { name: unknown.name })}
          detail={t(unknown.source ? 'next.firstNoBalanceHint' : 'next.firstUnknownHint')}
          tone="warn"
        >
          {/* A connected account's balance comes from its source alone, so there is none to type in. */}
          {unknown.source ? (
            <Button variant="primary" onClick={() => navigate('sources')}>
              {t('next.firstSource')}
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => navigate('assets', accountPage(unknown)[0] === 'assets' ? unknown.id : '')}
            >
              {t('next.firstBalance')}
            </Button>
          )}
          <button type="button" className="text-button" onClick={() => go('explain')}>
            {t('next.firstLater')}
          </button>
        </Step>
      );
    }
    // Whole and in their own currency, as the bank or broker shows them, not at a share or converted.
    const named = accounts
      .slice(0, NAMED)
      .map(a => t('next.firstAmount', { name: a.name, amount: format(Number(a.amount), a.currency) }));
    if (accounts.length > NAMED) named.push(t('next.firstMore', { count: accounts.length - NAMED }));
    // Every account's date, the unnamed ones' too: amounts of different days are never told as of one.
    const dates = accounts.map(a => a.asOf).sort();
    const [from, to] = [dates[0]!, dates.at(-1)!];
    const only = accounts.length === 1 ? accounts[0]! : null;
    return (
      <Step
        icon={<SearchCheck size={22} />}
        title={t('next.firstCheck', { count: accounts.length })}
        detail={t(from === to ? 'next.firstDate' : 'next.firstDates', {
          figures: new Intl.ListFormat(appLocale(), { type: 'conjunction' }).format(named),
          date: shortDate(to),
          from: shortDate(from),
          to: shortDate(to),
        })}
      >
        <Button variant="primary" onClick={() => go('explain')}>
          {t('next.firstYes', { count: accounts.length })}
        </Button>
        <button
          type="button"
          className="text-button"
          onClick={() => (only ? navigate(...accountPage(only)) : navigate('assets'))}
        >
          {t('next.firstNo')}
        </button>
      </Step>
    );
  }

  const done = (
    <button type="button" className="text-button" onClick={() => go('done')}>
      {t('next.firstDone')}
    </button>
  );
  const flow = hiddenPages.includes('cash-flow') ? null : firstFlow(months.data ?? []);
  if (flow) {
    return (
      <Step
        icon={<Lightbulb size={22} />}
        title={t(flow.kept < 0 ? 'next.firstOver' : 'next.firstKept', {
          amount: format(Math.abs(flow.kept)),
          month: formatPeriod(flow.period),
        })}
        detail={t(flow.period.end < localDate() ? 'next.firstFlow' : 'next.firstFlowSoFar', {
          income: format(flow.income),
          spending: format(flow.spending),
        })}
      >
        <Button
          variant="primary"
          onClick={() => {
            go('done');
            // The month told about, which a file's rows may put well before this one.
            setPeriod(flow.period);
            navigate('cash-flow');
          }}
        >
          {t('next.firstPayments')}
        </Button>
        {done}
      </Step>
    );
  }
  if (change?.amount) {
    return (
      <Step
        icon={<Lightbulb size={22} />}
        title={t('next.firstMoved', { amount: format(change.amount, undefined, { sign: true }) })}
        detail={t('next.firstSince', { date: shortDate(change.since) })}
      >
        <Button variant="primary" aria-haspopup="dialog" onClick={onWhy}>
          {t('next.firstWhy')}
        </Button>
        {done}
      </Step>
    );
  }
  return (
    <Step icon={<Lightbulb size={22} />} title={t('next.firstStart')} detail={t('next.firstStartHint')}>
      <Button variant="secondary" onClick={() => go('done')}>
        {t('next.firstDone')}
      </Button>
    </Step>
  );
}
