// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What every Overview widget shares: its heading, its options and the small helpers several of them use.
import '../../../i18n/text/overview';

import type { TFunction } from 'i18next';
import { ChevronRight } from 'lucide-react';
import { type ComponentType, createContext, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../../shared/core/period.mjs';
import { useData } from '../../../app/data';
import { type OptionalPage, usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useRead } from '../../../app/useRead';
import { LoadState } from '../../../components/ui/LoadState';
import { ReadFailed } from '../../../components/ui/ui';
import { getInsights, type Insights, peek } from '../../../lib/api';
import { netWorthSeries, shortDate } from '../../../lib/model';
import { placesOf } from '../../../lib/netWorthWhy';

/**
 * The insights read failed with nothing kept from before: holdings, their history and returns are unknown, not empty,
 * so a card built on them says so instead of "nothing yet".
 */
export function useInsightsFailed() {
  const { t } = useTranslation('overview');
  const { insights, insightsError, retryInsights } = useData();
  return insightsError && !insights ? { what: t('cards.insightsWhat'), retry: retryInsights } : undefined;
}

/** Accounts a card's total leaves out, for want of an exchange rate (`count`) or a balance (`unknown`): said under it. */
export function LeftOut({ count, unknown = 0 }: { count: number; unknown?: number }) {
  const { t } = useTranslation('overview');
  return count || unknown ? (
    <p className="form-hint widget-left-out" role="status">
      {[count && t('cards.leftOut', { count }), unknown && t('cards.noBalance', { count: unknown })]
        .filter(Boolean)
        .join(' ')}
    </p>
  ) : null;
}

/** The running widget's icon, so each one doesn't have to pass its own to its heading. */
export const WidgetIcon = createContext<ComponentType<{ size?: number }> | null>(null);

export function Head({
  title,
  subtitle,
  loading = false,
  failed,
  to,
  sub,
  params,
  label,
}: {
  title: string;
  subtitle?: string;
  /** The subtitle is on its way: show a line-shaped placeholder instead of a word. */
  loading?: boolean;
  /** The read behind the widget failed: say so, with a way to try again, instead of a subtitle or a placeholder. */
  failed?: { what: string; retry: () => void };
  to?: string;
  sub?: string;
  /** Where on the page it lands, such as one section. */
  params?: Record<string, string>;
  label?: string;
}) {
  const { t } = useTranslation('overview');
  const { navigate } = useRoute();
  const Icon = useContext(WidgetIcon);
  return (
    <div className="card-head widget-head">
      <div className="head-with-icon">
        {Icon && (
          <span className="head-icon">
            <Icon size={16} />
          </span>
        )}
        <div>
          <h2>{title}</h2>
          {failed ? (
            <ReadFailed what={failed.what} onRetry={failed.retry} />
          ) : loading ? (
            <p>
              <LoadState kind="line" label={title} />
            </p>
          ) : (
            subtitle && <p>{subtitle}</p>
          )}
        </div>
      </div>
      {to && (
        <button className="text-button widget-link" onClick={() => navigate(to, sub, params)}>
          <span className="widget-link-text">
            {label ?? t(`pages.${to}`, { ns: 'common', defaultValue: t('openWidget') })}
          </span>{' '}
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}

/** Net worth at each of the last twelve month ends, from the Overview line's own figures. */
export function useMonthEnds() {
  const { workspace, revision } = useData();
  const { value, currency, fx, estimateHistory } = usePreferences();
  // The last twelve months, from the first of the month a year ago.
  const start = new Date();
  start.setMonth(start.getMonth() - 12, 1);
  const [from, to] = [localDate(start), localDate()];
  const read = useRead(
    () => getInsights(from, to, currency),
    [from, to, currency],
    () => peek<Insights>('insights', { from, to, currency }) ?? null,
    [Boolean(workspace), revision],
  );
  const insights = read.data;
  // `value` changes identity every render; what it depends on is the currency and the rates.
  const months = useMemo(() => {
    if (!workspace || !insights) return null;
    const map = new Map<string, number>();
    const histories = { ...(insights.cash || {}), ...insights.accounts };
    for (const p of netWorthSeries(workspace, histories, value, insights.fx, placesOf(currency), false, {
      estimate: estimateHistory,
    })) {
      map.set(p.date.slice(0, 7), p.value);
    }
    return [...map].map(([month, netWorth]) => ({ month, netWorth }));
  }, [workspace, insights, currency, fx, estimateHistory]); // eslint-disable-line react-hooks/exhaustive-deps
  return { months, failed: read.failed && !months, retry: read.retry };
}

export function agoShort(t: TFunction<'overview'>, iso: string) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 60) return t('sources.minutesAgo', { count: Math.max(1, minutes) });
  if (minutes < 60 * 24) return t('sources.hoursAgo', { count: Math.round(minutes / 60) });
  return shortDate(iso);
}

/** Options a person can set per widget in Customize mode, saved with the layout; named in overview.json → options. */
export type WidgetOption = { key: 'rows' | 'months'; choices: string[]; default: string };

export type WidgetProps = { options?: Record<string, string> };

export const ROWS: WidgetOption = { key: 'rows', default: '6', choices: ['1', '3', '4', '6', '8', '12'] };
export const rowsOption = (options: Record<string, string> = {}) => Number(options.rows ?? ROWS.default);

/** The optional pages widgets belong to: a widget is switched off with its page (Settings, Display, Pages). */
export const PAGE = {
  investments: 'investments',
  cashFlow: 'cash-flow',
  accounts: 'assets',
  planning: 'planning',
} as const satisfies Record<string, OptionalPage>;
