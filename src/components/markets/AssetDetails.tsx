// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// More about a listing on Markets: reported financials, headlines and similar listings. Public data asked by symbol
// only; each part hides when the price service has nothing for it.
import '../../i18n/text/markets';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type FinancialRow, getMarketDetails, type MarketDetails, peek } from '../../lib/api';
import { formatPercent } from '../../lib/numbers.mjs';
import { Sparkline } from '../charts/Sparkline';
import { LoadState } from '../ui/LoadState';
import { Card, Segmented } from '../ui/ui';
import { dayChange, percentText, useQuotes } from './MarketOverview';
import { NewsList } from './NewsList';

const LINES = [
  { key: 'revenue', color: 'var(--chart-1)' },
  { key: 'netIncome', color: 'var(--chart-2)' },
  { key: 'freeCashFlow', color: 'var(--chart-3)' },
] as const;
type Period = 'annual' | 'quarterly';

export function AssetDetails({
  symbol,
  onOpen,
  alone = false,
}: {
  symbol: string;
  onOpen: (symbol: string, name: string, kind: string) => void;
  /** Shown as a view of its own (a phone's section): loading, a failed read and nothing to show each say so. */
  alone?: boolean;
}) {
  const { t } = useTranslation('markets');
  const read = useRead(
    () => getMarketDetails(symbol),
    [symbol],
    () => peek<MarketDetails>('markets/details', { symbol }) ?? null,
  );
  const details = read.data;
  if (!details) {
    return alone ? (
      <Card title={t('financials.title')}>
        <LoadState
          kind="line"
          label={t('financials.title')}
          error={read.failed ? t('details.failed') : ''}
          retry={read.retry}
        />
      </Card>
    ) : null;
  }
  const nothing = !details.financials && !details.news?.length && !details.similar?.length;
  const limited = details.newsLimited && !details.news?.length && <p className="form-hint">{t('news.limited')}</p>;
  if (nothing) return limited || (alone ? <p className="muted listing-none">{t('details.none')}</p> : null);
  return (
    <>
      {details.financials && <Financials financials={details.financials} />}
      {((details.news?.length ?? 0) > 0 || (details.similar?.length ?? 0) > 0) && (
        <div className="asset-more">
          {details.news && details.news.length > 0 && <News items={details.news} tone={details.tone} />}
          {details.similar && details.similar.length > 0 && <Similar symbols={details.similar} onOpen={onOpen} />}
        </div>
      )}
      {limited}
    </>
  );
}

function Financials({ financials }: { financials: NonNullable<MarketDetails['financials']> }) {
  const { t } = useTranslation('markets');
  const { format } = usePreferences();
  const [period, setPeriod] = useState<Period>(financials.annual.length ? 'annual' : 'quarterly');
  const rows = financials[period];
  // The period being read: hovered, focused or tapped; the latest when none is.
  const [active, setActive] = useState<string | null>(null);
  const reading = rows.find(row => row.date === active) ?? rows.at(-1);
  const lines = LINES.filter(line => rows.some(row => row[line.key] !== undefined));
  const values = rows.flatMap(row => lines.map(line => row[line.key] ?? 0));
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const span = top - bottom || 1;
  const money = (n: number) => format(n, financials.currency, { compact: true });
  const label = (row: FinancialRow) =>
    period === 'annual'
      ? t('financials.year', { year: row.date.slice(0, 4) })
      : new Date(`${row.date}T12:00:00`).toLocaleDateString(appLocale(), { month: 'short', year: 'numeric' });
  const periods = (['annual', 'quarterly'] as const).filter(p => financials[p].length > 0);
  return (
    <Card
      title={t('financials.title')}
      notes={[t('financials.subtitle', { currency: financials.currency }), t('financials.note')]}
      action={
        periods.length > 1 ? (
          <Segmented
            label={t('financials.period')}
            value={period}
            options={periods.map(p => ({ value: p, label: t(`financials.${p}`) }))}
            onChange={setPeriod}
          />
        ) : undefined
      }
    >
      {reading && (
        <p className="financial-reading" aria-live="polite">
          <strong>{label(reading)}</strong>
          {lines.map(line =>
            reading[line.key] === undefined ? null : (
              <span key={line.key}>
                <i style={{ background: line.color }} aria-hidden /> {t(`financials.${line.key}`)}{' '}
                <b className="num">{money(reading[line.key] as number)}</b>
              </span>
            ),
          )}
        </p>
      )}
      <div
        className="financial-bars"
        role="group"
        aria-label={t('financials.chart', { period: t(`financials.${period}`) })}
        onMouseLeave={() => setActive(null)}
      >
        {rows.map(row => (
          <button
            type="button"
            className={`financial-group${reading?.date === row.date ? ' active' : ''}`}
            key={row.date}
            aria-label={`${label(row)}: ${lines
              .filter(line => row[line.key] !== undefined)
              .map(line => `${t(`financials.${line.key}`)} ${money(row[line.key] as number)}`)
              .join(', ')}`}
            onMouseEnter={() => setActive(row.date)}
            onFocus={() => setActive(row.date)}
            onClick={() => setActive(row.date)}
          >
            <span className="financial-plot" aria-hidden="true">
              {lines.map(line => {
                const value = row[line.key];
                if (value === undefined) return <span key={line.key} className="financial-bar empty" />;
                const height = (Math.abs(value) / span) * 100;
                const offset = ((value >= 0 ? -bottom : -bottom - Math.abs(value)) / span) * 100;
                return (
                  <span
                    key={line.key}
                    className={`financial-bar${value < 0 ? ' negative' : ''}`}
                    style={{ background: line.color, height: `${height}%`, bottom: `${offset}%` }}
                  />
                );
              })}
              {bottom < 0 && <span className="financial-zero" style={{ bottom: `${(-bottom / span) * 100}%` }} />}
            </span>
            <span className="financial-label" aria-hidden="true">
              {label(row)}
            </span>
          </button>
        ))}
      </div>
      <div className="table-wrap">
        <table className="financial-table">
          <thead>
            <tr>
              <th>{t('financials.periodColumn')}</th>
              {lines.map(line => (
                <th key={line.key} className="right">
                  {t(`financials.${line.key}`)}
                </th>
              ))}
              {lines.some(line => line.key === 'netIncome') && lines.some(line => line.key === 'revenue') && (
                <th className="right">{t('financials.margin')}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map(row => (
              <tr key={row.date}>
                <td>{label(row)}</td>
                {lines.map(line => (
                  <td key={line.key} className="num right">
                    {row[line.key] === undefined ? '—' : money(row[line.key] as number)}
                  </td>
                ))}
                {lines.some(line => line.key === 'netIncome') && lines.some(line => line.key === 'revenue') && (
                  <td className="num right">
                    {row.revenue && row.netIncome !== undefined
                      ? formatPercent((row.netIncome / row.revenue) * 100)
                      : '—'}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function News({ items, tone }: { items: NonNullable<MarketDetails['news']>; tone?: MarketDetails['tone'] }) {
  const { t } = useTranslation('markets');
  return (
    <Card title={t('news.title')} notes={[t('news.subtitle')]}>
      {tone && (
        <p className="news-tone">
          <span className={`chip ${tone.lean === 'mixed' ? '' : tone.lean}`}>{t(`news.tone.${tone.lean}`)}</span>
          <span>
            {t('news.toneSummary', {
              count: tone.count,
              score: new Intl.NumberFormat(appLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
                tone.score,
              ),
            })}
          </span>
        </p>
      )}
      <NewsList items={items} />
      {(tone || items.some(item => typeof item.tone === 'number')) && (
        <p className="form-hint">
          {t(items.some(item => item.toneBy === 'assistant') ? 'news.toneNoteAssistant' : 'news.toneNote')}
        </p>
      )}
    </Card>
  );
}

function Similar({
  symbols,
  onOpen,
}: {
  symbols: string[];
  onOpen: (symbol: string, name: string, kind: string) => void;
}) {
  const { t } = useTranslation('markets');
  const { unitPrice } = usePreferences();
  const data = useQuotes(symbols);
  return (
    <Card title={t('similar.title')} notes={[t('similar.subtitle')]}>
      <ul className="watchlist similar-list" aria-label={t('similar.title')}>
        {symbols.map(symbol => {
          const quote = data?.quotes[symbol];
          const change = quote ? dayChange(quote) : null;
          const tone = !change || Math.abs(change.percent) < 0.005 ? 'flat' : change.percent > 0 ? 'up' : 'down';
          const name = quote?.name ?? symbol;
          return (
            <li key={symbol}>
              <button className="watch-open" onClick={() => onOpen(symbol, name, quote?.kind ?? 'Stock')}>
                <strong>{symbol}</strong>
                {name !== symbol && <span className="secondary-text">{name}</span>}
              </button>
              {quote && quote.closes.length > 1 && (
                <span className={`watch-line market-tile-line ${tone}`}>
                  <Sparkline
                    values={quote.closes}
                    fit
                    baseline={quote.previous}
                    color="currentColor"
                    label={t('overview.line', { name })}
                  />
                </span>
              )}
              <span className="watch-quote">
                {quote && <strong className="num">{unitPrice(quote.price, quote.currency)}</strong>}
                {change && <span className={`market-change ${tone}`}>{percentText(change.percent)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
