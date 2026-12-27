// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Your trades in words, a group per badge: what a badge stands for, reached by a tap on it or from the list.
import '../../../i18n/text/chart';

import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../../shared/core/locale.mjs';
import { usePreferences } from '../../../app/preferences';
import { tradesByDay } from '../../../lib/chartBars.mjs';
import type { PriceMark } from '../PriceChart';
import type { TradeBadges } from './useTradeBadges';

export function TradeList({ marks, badges: { clusters, picked, list } }: { marks: PriceMark[]; badges: TradeBadges }) {
  const { t } = useTranslation('chart');
  return (
    <details className="pro-trades" ref={list}>
      <summary>{t('tradesList', { count: marks.length })}</summary>
      <p className="form-hint">{t('tradesPlaced')}</p>
      <ul>
        {clusters.flatMap(cluster =>
          tradesByDay(cluster.trades.map(index => marks[index]!)).map(day => (
            <li
              key={`${cluster.timestamp}-${day.date}`}
              data-at={cluster.timestamp}
              tabIndex={-1}
              className={picked?.at === cluster.timestamp ? 'picked' : undefined}
            >
              <TradeDay {...day} />
            </li>
          )),
        )}
        {marks
          .filter((_, i) => !clusters.some(cluster => cluster.trades.includes(i)))
          .map((mark, i) => (
            <li key={`before-${i}`} className="pro-trade-entry">
              {t('tradeBefore', { trade: mark.label })}
            </li>
          ))}
      </ul>
    </details>
  );
}

/** A day's trades as one row: the day, what was done, and the cash; several open to each of them. */
function TradeDay({ date, trades }: { date: string; trades: PriceMark[] }) {
  const { t } = useTranslation('chart');
  const { format } = usePreferences();
  const day = new Date(`${date}T00:00:00Z`).toLocaleDateString(appLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const what = (trade: PriceMark) =>
    trade.count === null ? t(`trade.${trade.kind}`) : t(`trade.${trade.kind}Count`, { count: trade.count });
  const paid = (trade: PriceMark) => (trade.amount === null ? '—' : format(trade.amount, trade.currency));
  if (trades.length === 1) {
    return (
      <span className="pro-trade-entry">
        <span className="muted">{day}</span>
        <span>{what(trades[0]!)}</span>
        <span className="num">{paid(trades[0]!)}</span>
      </span>
    );
  }
  const buys = trades.filter(trade => trade.kind === 'buy').length;
  const sales = trades.length - buys;
  // One sum only where it means something: all bought or all sold, in one currency, every amount known.
  const sum =
    (!buys || !sales) && trades.every(trade => trade.amount !== null && trade.currency === trades[0]!.currency)
      ? trades.reduce((total, trade) => total + trade.amount!, 0)
      : null;
  return (
    <details>
      <summary>
        <span className="muted">{day}</span>
        <span>
          {[buys && t('trade.buys', { count: buys }), sales && t('trade.sales', { count: sales })]
            .filter(Boolean)
            .join(', ')}
        </span>
        <span className="num">{sum === null ? '' : format(sum, trades[0]!.currency)}</span>
      </summary>
      <ul>
        {trades.map((trade, index) => (
          <li key={index} className="pro-trade-entry">
            <span />
            <span>{what(trade)}</span>
            <span className="num">{paid(trade)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
