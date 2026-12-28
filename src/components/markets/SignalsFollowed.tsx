// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Signal cards for held and watched listings, recent changes first: kept readings at once, then a few stale ones
// recomputed. Where each price stands against its averages and its year, with no buy or sell verdict.
import '../../i18n/text/markets';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { getSignalsFollowed, type SignalsFollowed as Followed } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { Sparkline } from '../charts/Sparkline';
import { HoldingAvatar } from '../identity/Avatar';
import { Card, ReadFailed, Segmented } from '../ui/ui';
import { Meter } from './ListingSignals';

type Row = Followed['rows'][number];
type Side = NonNullable<Row['long']>;
type Order = 'changed' | 'up' | 'down';
/** Where the last close sits between the year's lowest and highest closes, from 0 to 100. */
const rangeAt = (range: { low: number; high: number; close: number }) =>
  range.high > range.low
    ? Math.max(0, Math.min(100, ((range.close - range.low) / (range.high - range.low)) * 100))
    : 100;
/** A coin's listing (BTC-USD) shows the coin's logo; any other listing its own. */
const COIN = /^([A-Z0-9]+)-[A-Z]{3}$/;
const logoOf = (symbol: string) => {
  const coin = COIN.exec(symbol);
  return coin ? { symbol: coin[1], crypto: true } : { symbol };
};

/** How many cards show before "Show all": two rows on a wide screen. */
const FIRST = 8;

export function SignalsFollowed({ onOpen }: { onOpen: (listing: { symbol: string; name: string }) => void }) {
  const { t } = useTranslation('markets');
  const [data, setData] = useState<Followed | null>(null);
  const [reading, setReading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [order, setOrder] = useState<Order>('changed');
  // Two rows of cards to begin with: a long list of holdings would otherwise be a wall of them.
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setReading(true);
    // What's kept first (no waiting), then the same after a few listings have been worked out.
    getSignalsFollowed(false)
      .then(result => live && setData(current => current ?? result))
      .catch(() => {});
    getSignalsFollowed(true)
      .then(result => live && setData(result))
      .catch(() => live && setFailed(true))
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
  }, [attempt]);
  const failure = failed && <ReadFailed what={t('followed.readWhat')} onRetry={() => setAttempt(n => n + 1)} />;
  if (failure && (!data || (data.followed > 0 && !data.rows.length))) {
    return <Card title={t('followed.title')}>{failure}</Card>;
  }
  // Not known yet whether anything is followed: its place says it is being read, unheard.
  if (!data) return <span hidden aria-busy="true" />;
  // Nothing followed, or nothing to show once reading is over: the page does without the card.
  if (!data.followed || (!data.rows.length && !reading)) return null;
  const percent = (n: number, sign = false) =>
    (n / 100).toLocaleString(appLocale(), {
      style: 'percent',
      maximumFractionDigits: 1,
      signDisplay: sign ? 'exceptZero' : 'auto',
    });
  // One of the two averages: which it is, then how far above or below the last close is.
  const side = (value: Side | null, average: string) => (
    <span className="card-side">
      <small className="muted">{average}</small>
      {value ? (
        // Within a twentieth of a percent it is level for all that can be shown: "0% below" would say nothing.
        <span
          className={
            value.distance === 0
              ? undefined
              : value.side === 'above'
                ? 'positive'
                : value.side === 'below'
                  ? 'negative'
                  : undefined
          }
        >
          {t(`followed.side.${value.distance === 0 ? 'level' : value.side}`, {
            distance: percent(Math.abs(value.distance)),
          })}
        </span>
      ) : (
        <span className="muted">—</span>
      )}
    </span>
  );
  // As the server gives them (what changed this week first), or by the last month's move from either end.
  // A listing with only old closes says nothing about now, so it goes last either way.
  const move = (row: Row) => (row.stale ? null : (row.month ?? null));
  const rows =
    order === 'changed'
      ? data.rows
      : [...data.rows].sort((a, b) => {
          const [x, y] = [move(a), move(b)];
          if (x === null || y === null) return Number(x === null) - Number(y === null);
          return order === 'up' ? y - x : x - y;
        });
  return (
    <Card
      title={t('followed.title')}
      notes={[t('followed.note')]}
      subtitle={
        reading ? t('followed.reading') : t('followed.subtitle', { shown: data.rows.length, count: data.followed })
      }
      action={
        data.rows.length > 1 ? (
          <Segmented<Order>
            label={t('followed.order.label')}
            value={order}
            onChange={setOrder}
            options={[
              { value: 'changed', label: t('followed.order.changed') },
              { value: 'up', label: t('followed.order.up') },
              { value: 'down', label: t('followed.order.down') },
            ]}
          />
        ) : undefined
      }
    >
      {failure}
      {rows.length > 0 && (
        <ul className="signal-cards" aria-label={t('followed.title')} aria-busy={reading}>
          {(all ? rows : rows.slice(0, FIRST)).map(row => {
            const range = row.range ?? null;
            return (
              <li key={row.symbol} className={`signal-card${row.changed.length ? ' changed' : ''}`}>
                <span className="tile-head">
                  <HoldingAvatar {...logoOf(row.symbol)} name={row.name} size={24} />
                  <button className="news-listing" onClick={() => onOpen(row)}>
                    {row.name}
                  </button>
                </span>
                {row.stale && <small className="muted">{t('followed.asOf', { date: shortDate(row.asOf) })}</small>}
                {row.line && row.line.length > 1 && (
                  <Sparkline
                    values={row.line}
                    fit
                    color={
                      row.month == null || row.month === 0
                        ? 'var(--text-3)'
                        : row.month > 0
                          ? 'var(--positive)'
                          : 'var(--negative)'
                    }
                    label={t('followed.line', { name: row.name })}
                  />
                )}
                {row.month != null && (
                  <span className="card-month">
                    <strong className={toneOf(row.month)}>{percent(row.month, true)}</strong>
                    <small className="muted"> {t('followed.month')}</small>
                  </span>
                )}
                <span className="card-sides">
                  {side(row.long, t('followed.long'))}
                  {side(row.short, t('followed.short'))}
                </span>
                {range && (
                  <span className="card-range">
                    {/* In words without the prices: the kept summary doesn't say which currency they are in. */}
                    <Meter
                      value={rangeAt(range)}
                      label={t('followed.rangeMeter', { position: Math.round(rangeAt(range)) })}
                    />
                    <small className="muted">
                      {row.below != null && row.below < 0
                        ? t('followed.below', { below: percent(Math.abs(row.below)) })
                        : t('followed.atHigh')}
                    </small>
                  </span>
                )}
                {row.changed.length > 0 && (
                  <span className="card-changed">
                    {row.changed.map(what => {
                      // A crossing is to one side or the other; a line the price is merely level with has none to name.
                      const to = what === 'fall' ? null : (what === 'long' ? row.long : row.short)?.side;
                      if (to === 'level' || to === undefined) return null;
                      return (
                        <small key={what} className="card-note">
                          {to === null
                            ? t('followed.changed.fall', { depth: row.depth })
                            : t(`followed.changed.${what as 'long' | 'short'}.${to}`)}
                        </small>
                      );
                    })}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > FIRST && (
        <button className="text-button" onClick={() => setAll(shown => !shown)} aria-expanded={all}>
          {all ? t('followed.showFewer') : t('followed.showAll', { count: rows.length })}
        </button>
      )}
      {!data.rows.length && reading && <p className="muted">{t('followed.first')}</p>}
      {!reading && data.unread > 0 && <p className="form-hint">{t('followed.unread', { count: data.unread })}</p>}
      <p className="form-hint">{t('notAdvice')}</p>
    </Card>
  );
}
