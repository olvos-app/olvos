// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets today: main indices, coins, commodities and currencies, in one request the server caches for a few minutes.
import '../../i18n/text/markets';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { MARKET_GROUPS } from '../../../shared/markets/marketoverview.mjs';
import { usePreferences } from '../../app/preferences';
import type enMarkets from '../../i18n/en/markets.json';
import { getMarketQuotes, type MarketQuote, onReadsRenewed } from '../../lib/api';
import { formatPercent } from '../../lib/numbers.mjs';
import { DEMO } from '../../lib/server';
import { Sparkline } from '../charts/Sparkline';
import { MarketGlyph } from '../identity/MarketGlyph';
import { LoadState } from '../ui/LoadState';
import { Card, Segmented } from '../ui/ui';

// The shared list names its groups and listings by id; their names are interface text in the markets catalogue.
type GroupId = keyof (typeof enMarkets)['overview']['group'];
type NameId = keyof (typeof enMarkets)['overview']['names'];
type Quotes = Record<string, MarketQuote | null>;

/** The day's move as a share of the previous close, or null when the close isn't known. */
export const dayChange = (quote: Pick<MarketQuote, 'price' | 'previous'>) =>
  quote.previous
    ? { amount: quote.price - quote.previous, percent: ((quote.price - quote.previous) / quote.previous) * 100 }
    : null;

/** A day's market move: two decimals, signed. */
export const percentText = (percent: number) => formatPercent(percent, 2, { sign: true });

/** Load today's quotes for a set of symbols; null until they arrive, then each symbol's quote or null. */
export function useQuotes(symbols: string[]) {
  const [state, setState] = useState<{ quotes: Quotes; online: boolean } | null>(null);
  const key = symbols.join(',');
  // A kept answer renewed behind the one shown is read again, so a revisit never stays on the older quotes.
  const [renewed, setRenewed] = useState(0);
  useEffect(() => onReadsRenewed(() => setRenewed(n => n + 1)), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    getMarketQuotes(key.split(','))
      .then(result => live && setState(result))
      .catch(() => live && setState({ quotes: {}, online: false }));
    return () => {
      live = false;
    };
  }, [key, renewed]);
  return key ? state : { quotes: {}, online: true };
}

/** Each group's kind of asset, as the rest of Markets names it. */
const KIND: Record<GroupId, string> = {
  indices: 'Index',
  crypto: 'Crypto',
  commodities: 'Future',
  currencies: 'Forex',
};

export function MarketOverview({ onOpen }: { onOpen: (symbol: string, name: string, kind: string) => void }) {
  const { t } = useTranslation('markets');
  const { unitPrice } = usePreferences();
  const [group, setGroup] = useState<GroupId>('indices');
  const data = useQuotes(MARKET_GROUPS.flatMap(g => g.items.map(item => item.symbol)));
  const items = MARKET_GROUPS.find(g => g.id === group)?.items ?? [];
  const known = Object.values(data?.quotes ?? {}).filter((q): q is MarketQuote => !!q);
  const latest = known.reduce<string | null>((at, q) => (q.at && (!at || q.at > at) ? q.at : at), null);
  const value = (n: number, currency: string, item: (typeof items)[number]) => {
    if (!item.points) return unitPrice(n, currency);
    const decimals = item.decimals ?? 2;
    const text = new Intl.NumberFormat(appLocale(), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
    return item.percent ? `${text}%` : text;
  };
  return (
    <Card
      title={t('overview.title')}
      subtitle={
        data && !known.length
          ? t(DEMO ? 'overview.demo' : 'overview.unavailable')
          : latest
            ? t('overview.asOf', {
                time: new Date(latest).toLocaleString(appLocale(), { dateStyle: 'medium', timeStyle: 'short' }),
              })
            : undefined
      }
      notes={[t('overview.subtitle')]}
      action={
        <Segmented
          label={t('overview.groups')}
          value={group}
          options={MARKET_GROUPS.map(g => ({ value: g.id as GroupId, label: t(`overview.group.${g.id as GroupId}`) }))}
          onChange={setGroup}
          mobileSelect
        />
      }
    >
      <ul className="market-tiles" aria-label={t(`overview.group.${group}`)}>
        {items.map(item => {
          const name = t(`overview.names.${item.id as NameId}`);
          const quote = data?.quotes[item.symbol];
          const change = quote ? dayChange(quote) : null;
          const tone = !change || Math.abs(change.percent) < 0.005 ? 'flat' : change.percent > 0 ? 'up' : 'down';
          return (
            <li key={item.symbol}>
              <button className="market-tile" onClick={() => onOpen(item.symbol, name, KIND[group])}>
                <span className="market-tile-head">
                  <span className="market-tile-name">
                    <MarketGlyph id={item.id} symbol={item.symbol} name={name} />
                    <strong>{name}</strong>
                  </span>
                  {change && <span className={`market-change ${tone}`}>{percentText(change.percent)}</span>}
                </span>
                {data === null ? (
                  <LoadState kind="line" label={name} />
                ) : quote ? (
                  <>
                    <span className="market-tile-price num">{value(quote.price, quote.currency, item)}</span>
                    <span className={`market-tile-line ${tone}`}>
                      <Sparkline
                        values={quote.closes}
                        fit
                        baseline={quote.previous}
                        color="currentColor"
                        label={t('overview.line', { name })}
                      />
                    </span>
                  </>
                ) : (
                  <small className="muted">{t('noPrice')}</small>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
