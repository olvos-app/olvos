// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The key numbers: savings rate, spending, cash runway and debt, as one quiet strip. A drawing stays only where it
// compares (spending month by month, the runway against the months usually kept): a percentage is already its share.
import '../../../i18n/text/overview';

import { Gauge } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useModel } from '../../../app/useModel';
import { useRead } from '../../../app/useRead';
import { useRunwayRead } from '../../../components/cashflow/CashForecast';
import { MiniBars, MiniMeter } from '../../../components/charts/Mini';
import { HeldText } from '../../../components/ui/Held';
import { LoadState } from '../../../components/ui/LoadState';
import { Stat } from '../../../components/ui/ui';
import { type CashflowMonth, getCashflowMonths, peek } from '../../../lib/api';
import { formatNumber } from '../../../lib/numbers.mjs';
import { type WidgetDefinition } from './index';
import { Head } from './shared';

function KeyNumbersWidget() {
  const { t } = useTranslation('overview');
  const { format, currency, share } = usePreferences();
  const { workspace, revision } = useData();
  const { totals, ratesPending } = useModel();
  const runwayRead = useRunwayRead();
  const runway = runwayRead.data;
  const runwayPending = !runway && runwayRead.reading;
  // The six finished months before this one that had any usual income or spending; one whose figures are unknown (a
  // payment no rate converts) is left out rather than read as smaller.
  const finished = (rows: CashflowMonth[]) =>
    rows
      .slice(0, -1)
      .flatMap(m =>
        m.usualIncome !== null && m.usualSpending !== null && (m.usualIncome || m.usualSpending)
          ? [{ usualIncome: m.usualIncome, usualSpending: m.usualSpending }]
          : [],
      );
  const query = { currency, months: 7 };
  const read = useRead(
    () => getCashflowMonths(query).then(finished),
    [currency],
    () => {
      const kept = peek<CashflowMonth[]>('cashflow/months', query);
      return kept ? finished(kept) : null;
    },
    [Boolean(workspace), revision],
  );
  const months = read.data;
  // While the months are being read a figure from them is a placeholder; a dash is only for one that isn't known.
  const pending = !months && !read.failed;
  const waiting = (
    <HeldText later="0">
      <LoadState kind="line" label={t('widgets.keys')} />
    </HeldText>
  );
  /** A drawing's room, until there is something to draw. */
  const held = (drawing: ReactNode) => (
    <span className="held-shape" aria-hidden="true">
      {drawing}
    </span>
  );
  const income = months?.reduce((s, m) => s + m.usualIncome, 0) ?? 0;
  const spent = months?.reduce((s, m) => s + m.usualSpending, 0) ?? 0;
  const rate = income > 0 ? ((income - spent) / income) * 100 : null;
  // An account with no rate or no known balance could sit on either side, so the share is unknown, not a guess.
  const missing = totals.unconverted.length + totals.unknown.length;
  const debtRatio = !missing && totals.assets > 0 ? (totals.debts / totals.assets) * 100 : null;
  const spending = (months ?? []).map(m => m.usualSpending);
  return (
    <>
      <Head
        title={t('widgets.keys')}
        failed={read.failed && !months ? { what: t('keys.readWhat'), retry: read.retry } : undefined}
      />
      <div className="stats key-numbers">
        <Stat
          label={t('keys.savingsRate')}
          value={pending ? waiting : rate === null ? '—' : share(rate, 0)}
          hint={t('keys.savingsHint')}
          info={t('keys.savingsInfo')}
          tone={rate !== null && rate < 0 ? 'negative' : undefined}
        />
        <Stat
          label={t('keys.spending')}
          value={pending ? waiting : months?.length ? format(spent / months.length, undefined, { compact: true }) : '—'}
          hint={t('keys.spendingHint')}
          info={t('keys.spendingInfo')}
          visual={pending ? held(<MiniBars values={[1, 1]} />) : spending.length > 1 && <MiniBars values={spending} />}
        />
        <Stat
          label={t('keys.runway')}
          value={
            runwayPending ? waiting : runway ? t('keys.runwayValue', { months: formatNumber(runway.months) }) : '—'
          }
          hint={t('keys.runwayHint')}
          info={t('keys.runwayInfo')}
          visual={
            runwayPending
              ? held(<MiniMeter value={0} max={12} guide={6} />)
              : runway && (
                  <MiniMeter
                    value={runway.months}
                    max={12}
                    guide={6}
                    tone={runway.months < 3 ? 'warning' : undefined}
                  />
                )
          }
        />
        <Stat
          label={t('keys.debt')}
          value={ratesPending ? waiting : debtRatio === null ? '—' : share(debtRatio, 0)}
          hint={missing && !ratesPending ? t('keys.debtMissing', { count: missing }) : t('keys.debtHint')}
          info={t('keys.debtInfo')}
        />
      </div>
    </>
  );
}

export const definition: WidgetDefinition = { id: 'keys', icon: Gauge, component: KeyNumbersWidget, w: 12, h: 6 };
