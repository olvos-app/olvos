// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets: look up any stock, fund, ETF or coin and its price history. The asset is in the address
// (#/markets/SYMBOL), so a lookup can be bookmarked.
import '../i18n/text/markets';

import { ChevronRight, Eye, EyeOff, Plus, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../shared/core/locale.mjs';
import { keepSynced, keptCopy, usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useListingChart } from '../app/useListingChart';
import { useModel } from '../app/useModel';
import { useRead } from '../app/useRead';
import { useHandheld, useWide } from '../app/useWide';
import { PriceChart } from '../components/charts/PriceChart';
import { Sparkline } from '../components/charts/Sparkline';
import { AddHolding } from '../components/investments/AddHolding';
import { AssetDetails } from '../components/markets/AssetDetails';
import { AssetSearch } from '../components/markets/AssetSearch';
import { HoldingsToday } from '../components/markets/HoldingsToday';
import { ListingSignals, type SurveyPlace } from '../components/markets/ListingSignals';
import { MarketFacts } from '../components/markets/MarketFacts';
import { dayChange, MarketOverview, useQuotes } from '../components/markets/MarketOverview';
import { NewsFeed } from '../components/markets/NewsFeed';
import { SignalsFollowed } from '../components/markets/SignalsFollowed';
import { FocusHandoff } from '../components/ui/FocusHandoff';
import { LoadState } from '../components/ui/LoadState';
import { Button } from '../components/ui/primitives/button';
import { SelectField } from '../components/ui/SelectField';
import { Below, Steady } from '../components/ui/Steady';
import { Card, Delta, ReadFailed, Segmented } from '../components/ui/ui';
import {
  getMarketChart,
  getWatchlist,
  type MarketAsset,
  type MarketChart,
  type MarketQuote,
  type MarketRange,
  peek,
  type ReadFailure,
  readFailure,
  unwatchSymbol,
  type WatchItem,
  watchSymbol,
} from '../lib/api';
import { assetClassName } from '../lib/assetClasses';
import { combinedHoldings } from '../lib/investments';
import { shortDate } from '../lib/model';
import { formatNumber, toneOf } from '../lib/numbers.mjs';
import { APP, DEMO, serverUrl } from '../lib/server';

const RANGES = ['1d', '5d', '1m', '6m', 'ytd', '1y', '5y', 'max'] as const satisfies readonly MarketRange[];
/** Ranges within the day or week: prices every few minutes, measured from the previous close. */
const INTRADAY = new Set<MarketRange>(['1d', '5d']);
const RECENT_KEY = 'olvos-markets-recent';
const RECENT_MAX = 8;

/** Assets this person looked up in this browser, newest first; may be empty or unavailable. Removed at sign-out. */
function readRecent(): MarketAsset[] {
  try {
    const value = JSON.parse(keptCopy(RECENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter(a => a && typeof a.symbol === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function saveRecent(list: MarketAsset[]) {
  // Private windows and blocked storage: lookups still work, unremembered.
  keepSynced(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
}

export function Markets() {
  const { t } = useTranslation('markets');
  const { sub, params, navigate } = useRoute();
  const symbol = sub.toUpperCase();
  const range = (RANGES.some(r => r === params.range) ? params.range : '1y') as MarketRange;
  const [recent, setRecent] = useState<MarketAsset[]>(readRecent);
  // The analysts' survey is drawn once: with the signals when they have it, else among the facts.
  const [survey, setSurvey] = useState<SurveyPlace>('pending');
  // The watchlist is saved with the workspace; prices for it come from the same chart lookups as the page.
  const [watch, setWatch] = useState<WatchItem[] | null>(null);
  // A watchlist that couldn't be read says so, with a retry, instead of passing for an empty one.
  const [watchFailed, setWatchFailed] = useState<ReadFailure>(false);
  const [watchTry, setWatchTry] = useState(0);
  useEffect(() => {
    let live = true;
    setWatchFailed(false);
    getWatchlist()
      .then(result => live && setWatch(result.items))
      .catch(error => live && setWatchFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [watchTry]);
  const open = (asset: MarketAsset) => {
    const next = [asset, ...recent.filter(a => a.symbol !== asset.symbol)];
    setRecent(next);
    saveRecent(next);
    // A bare ticker is found by where it trades and in what; one that names its exchange (EXON.DE) needs neither.
    const bare = !/[.=-]/.test(asset.symbol);
    navigate('markets', asset.symbol, {
      ...(bare && asset.exchange ? { exchange: asset.exchange } : {}),
      ...(bare && asset.currency ? { currency: asset.currency } : {}),
      ...(range === '1y' ? {} : { range }),
    });
  };
  const phone = useHandheld();
  // The parts whose length isn't known before they are read: what is held, then those with what is followed.
  const held = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const model = useModel();
  // What you hold and watch is found by the search on the device, even when the price service finds nothing.
  const known: MarketAsset[] = [
    ...combinedHoldings(model.investments, model.insightsFor, model.value)
      .filter(h => h.symbol && h.positions > 0 && h.assetClass !== 'Cash')
      .map(h => ({
        symbol: h.symbol!,
        name: h.name,
        kind: h.assetClass,
        exchange: h.listings?.[0]?.exchange ?? h.exchange ?? null,
        currency: h.listings?.[0]?.currency ?? null,
      })),
    ...(watch ?? []).map(item => ({ ...item, kind: item.kind ?? 'Stock' })),
  ];
  // Each listing opens on its facts; the choice is for the one being read.
  const [depth, setDepth] = useState<{ symbol: string; view: 'facts' | 'more' }>({ symbol: '', view: 'facts' });
  const view = depth.symbol === symbol ? depth.view : 'facts';
  const lookup = (
    // No autofocus on touch screens: the keyboard would cover the page as soon as it opens.
    <>
      <AssetSearch
        onPick={open}
        known={known}
        autoFocus={!symbol && window.matchMedia('(hover: hover) and (pointer: fine)').matches}
      />
      {DEMO && <p className="form-hint">{t('demo')}</p>}
    </>
  );
  const recentLookups = recent.length > 0 && (
    <div className="recent-assets" role="group" aria-label={t('recent')}>
      {recent.map(asset => (
        <span key={asset.symbol} className={`chip recent-asset${asset.symbol === symbol ? ' current' : ''}`}>
          <button onClick={() => open(asset)} aria-current={asset.symbol === symbol ? 'page' : undefined}>
            {asset.symbol}
          </button>
          <button
            className="recent-remove"
            aria-label={t('forget', { symbol: asset.symbol })}
            onClick={() => {
              const next = recent.filter(a => a.symbol !== asset.symbol);
              setRecent(next);
              saveRecent(next);
            }}
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  );
  if (symbol) {
    return (
      <div className="stack">
        <AssetView
          key={`price-${symbol}`}
          symbol={symbol}
          hints={{ exchange: params.exchange, currency: params.currency }}
          range={range}
          onRange={r => navigate('markets', symbol, { ...hintParams(params), ...(r === '1y' ? {} : { range: r }) })}
          watchlist={watch ?? []}
          onWatch={setWatch}
          search={
            <>
              {lookup}
              {recentLookups}
            </>
          }
        />
        {/* On a phone the price and its chart come first; what lies under them is a view chosen on purpose, not one
            long feed. Wider screens keep every part in sight. */}
        {phone && (
          <Segmented
            label={t('details.sections')}
            value={view}
            onChange={next => setDepth({ symbol: symbol ?? '', view: next })}
            options={[
              { value: 'facts', label: t('details.facts') },
              { value: 'more', label: t('details.more') },
            ]}
          />
        )}
        {(!phone || view === 'facts') && (
          <MarketFacts key={`facts-${symbol}`} symbol={symbol} survey={survey === 'absent'} />
        )}
        {(!phone || view === 'facts') && (
          <ListingSignals
            key={`signals-${symbol}`}
            symbol={symbol}
            exchange={params.exchange}
            currency={params.currency}
            onSurvey={setSurvey}
          />
        )}
        {(!phone || view === 'more') && (
          <AssetDetails
            key={`details-${symbol}`}
            symbol={symbol}
            alone={phone}
            onOpen={(sym, name, kind) => open({ symbol: sym, name, kind, exchange: null })}
          />
        )}
      </div>
    );
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('intro')}</p>
        </div>
      </div>
      <div className="stack">
        {lookup}
        <div className="steady-group" ref={above}>
          <div className="steady-group" ref={held}>
            <Steady id="markets-held" className="steady-part">
              <div className="stack">
                <HoldingsToday
                  onOpen={({ symbol, name, kind, exchange, currency }) =>
                    open({ symbol, name, kind, exchange, currency })
                  }
                />
              </div>
            </Steady>
          </div>
          <Below above={held} ids={['markets-held']}>
            <Steady id="markets-watchlist" className="steady-part">
              {!watch && !watchFailed && <span hidden aria-busy="true" />}
              {watch && watch.length > 0 && (
                <Watchlist
                  items={watch}
                  onOpen={item =>
                    open({ symbol: item.symbol, name: item.name, kind: item.kind ?? 'Stock', exchange: item.exchange })
                  }
                />
              )}
              {watchFailed && !watch && (
                <Card title={t('watchlist')}>
                  <ReadFailed what={t('watchlistWhat')} failed={watchFailed} onRetry={() => setWatchTry(n => n + 1)} />
                </Card>
              )}
            </Steady>
            <Steady id="markets-signals" className="steady-part">
              <SignalsFollowed
                onOpen={listing => open({ symbol: listing.symbol, name: listing.name, kind: 'Stock', exchange: null })}
              />
            </Steady>
            <Steady id="markets-news" className="steady-part">
              <NewsFeed
                onOpen={listing => open({ symbol: listing.symbol, name: listing.name, kind: 'Stock', exchange: null })}
              />
            </Steady>
          </Below>
        </div>
        <Below above={above} ids={['markets-held', 'markets-news']}>
          {recentLookups}
          <MarketOverview onOpen={(sym, name, kind) => open({ symbol: sym, name, kind, exchange: null })} />
        </Below>
      </div>
    </>
  );
}

/** The exchange and currency hints a holding passed along, kept while the range changes. */
const hintParams = (params: Record<string, string>) => {
  const out: Record<string, string> = {};
  if (params.exchange) out.exchange = params.exchange;
  if (params.currency) out.currency = params.currency;
  return out;
};

function AssetView({
  symbol,
  hints,
  range,
  onRange,
  watchlist,
  onWatch,
  search,
}: {
  symbol: string;
  hints: { exchange?: string; currency?: string };
  range: MarketRange;
  onRange: (r: MarketRange) => void;
  /** The saved listings: an entry's name and kind stand in when the prices can't be read. */
  watchlist: WatchItem[];
  onWatch: (items: WatchItem[]) => void;
  /** The listing search and recent lookups, kept under the listing's heading. */
  search: ReactNode;
}) {
  const { format, unitPrice } = usePreferences();
  const { navigate } = useRoute();
  const wide = useWide();
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState('');
  const { t } = useTranslation('markets');
  const { t: tc } = useTranslation();
  const model = useModel();
  const { drawn, latest, failure, retry } = useListingChart(symbol, range, hints);
  const error = failure?.message ?? null;
  const [adding, setAdding] = useState(false);
  // The room the dividends take, kept while another range is read, so nothing below them moves.
  const paid = useRef<HTMLDivElement>(null);
  const paidRoom = useRef(0);
  useLayoutEffect(() => {
    if (drawn) paidRoom.current = paid.current?.offsetHeight ?? 0;
  });
  // Streamed for the listing the chart resolved to, never the address's own symbol.
  const tick = useLivePrice(latest?.symbol ?? '');
  // The day's feed is asked for the listing the chart resolved to (VUAA is priced as VUAA.L), never the address's;
  // only when no chart can be read is it asked for the address's own symbol.
  const asked = symbol.toUpperCase();
  const today = useQuotes(latest ? [latest.symbol] : error ? [asked] : []);
  // Prices that can't be read keep the page's heading from the day's quote: its name, price, what you hold, Watch.
  const quoted = !latest && error ? (today?.quotes[asked] ?? null) : null;
  const chart = latest ?? (quoted ? fromQuote(quoted, watchlist.find(item => item.symbol === symbol) ?? null) : null);
  // The price service can answer a ticker with an exchange listing (VUAA as VUAA.L), and that is what is saved.
  const watching = watchlist.some(item => item.symbol === (chart?.symbol ?? symbol));
  // "Today" holds until the session ends: the card is drawn again then, even on a page left open.
  useRedrawAt(latest ? today?.quotes[latest.symbol]?.session?.ends : undefined);
  // Another listing to compare with: both are then drawn as their change since the first day.
  const [compare, setCompare] = useState('');
  const comparing = compare !== '' && !INTRADAY.has(range);
  // Asked again by the person: past a miss the server saved, for this listing and range only.
  const [askedAgain, setAskedAgain] = useState({ key: '', times: 0 });
  const againKey = `${compare} ${range}`;
  const again = askedAgain.key === againKey ? askedAgain.times : 0;
  const compared = useRead(
    () => (comparing ? getMarketChart(compare, range, again ? { retry: true } : {}) : Promise.resolve(null)),
    [compare, range, comparing, again],
    () => (comparing ? (peek<MarketChart>('markets/chart', { symbol: compare, range }) ?? null) : null),
  );
  const other = compared.data;
  const otherFailed = compared.failed;
  const label = t(`ranges.${range}`);
  const ranges = (
    <span className="range-switch">
      <Segmented
        label={t('range')}
        quiet
        shortcuts={['1m', '6m', '1y']}
        value={range}
        options={RANGES.map(value => ({ value, label: t(`ranges.${value}`) }))}
        onChange={onRange}
      />
    </span>
  );
  // Until prices arrive, or when they can't, the page still says which listing it is about, and another range or
  // another try is one press away. The heading is the same element loading and loaded, so focus on it stays.
  if (!chart) {
    return (
      <>
        {/* Looking up another listing comes first, so the price and its chart stay together below it. */}
        {search}
        <ListingHead
          key="head"
          name={symbol.toUpperCase()}
          quote={<div className="listing-at">{error ? '—' : <LoadState kind="line" label={t('price')} />}</div>}
        />
        {/* Keyed as the chart's card below is, so the ranges are the same control loading and loaded. */}
        <Card key="history" title={t('history')} action={ranges} className="listing-history">
          {error ? (
            <FocusHandoff to={RANGE_CHOSEN}>
              <LoadState label={t('prices')} error={error} retry={retry} />
            </FocusHandoff>
          ) : (
            <LoadState label={t('prices')} />
          )}
        </Card>
      </>
    );
  }
  const failedRange = (
    <FocusHandoff to={RANGE_CHOSEN}>
      <ReadFailed what={t('rangeWhat', { range: label })} onRetry={retry} />
    </FocusHandoff>
  );
  const money = (n: number) => unitPrice(n, chart.currency);
  const name = chart.known?.name ?? chart.name ?? chart.symbol;
  const kind = chart.known?.kind ?? chart.kind;
  const exchange = chart.known?.exchange ?? chart.exchange;
  const intraday = INTRADAY.has(range);
  // What the change is measured from is the server's to state; without it there is no change to show.
  const from = drawn?.baseline ?? null;
  // Today's move belongs to the quote, whatever range the chart shows.
  // Undefined while the feed is still being read; null when it has no quote for this listing.
  const quote = snapshot(chart, today ? (today.quotes[chart.symbol] ?? null) : undefined, tick);
  // The heading's price (the newer quote, or a coin's live price) is the one the range change and year bar use too.
  const price = quote.price;
  const change = from ? price - from.price : null;
  const percent = from ? ((price - from.price) / from.price) * 100 : null;
  // "Today" only within the quote's own session; after it, the move is named by its day.
  // The quote's day is said once, above the price; the move beside it says what it is measured from.
  const dated = quote.today || (!quote.live && Boolean(quote.date));
  const when = quote.today ? t('today') : t('fromPreviousClose');
  const move = dated && quote.previous ? dayChange({ price: quote.price, previous: quote.previous }) : null;
  const held = combinedHoldings(model.investments, model.insightsFor, model.value).filter(
    h =>
      h.positions > 0 &&
      (h.symbol?.toUpperCase() === chart.symbol ||
        h.listings?.some(listing => listing.symbol.toUpperCase() === chart.symbol) ||
        (chart.known?.isin && h.isin === chart.known.isin) ||
        // The price service answers a ticker with an exchange listing (VUAA as VUAA.L): same ticker and currency is
        // still the holding.
        (chart.symbol.includes('.') &&
          chart.symbol.split('.')[0] === h.symbol?.toUpperCase() &&
          (h.listings ?? []).some(listing => !listing.currency || listing.currency === chart.currency))),
  );
  // Unknown when any holding of it has no value today.
  const heldValue = held.some(h => h.value === null) ? null : held.reduce((s, h) => s + (h.value ?? 0), 0);
  const year = chart.yearLow !== null && chart.yearHigh !== null && chart.yearHigh > chart.yearLow;
  return (
    <>
      {search}
      <ListingHead
        key="head"
        name={name}
        feed={quote.used}
        ticker={
          <>
            {/* One text node: the line's flex gap must not fall before the comma. */}
            <span>
              <strong>{chart.symbol}</strong>
              {exchange && `, ${exchange}`}
            </span>
            {kind && <span className="chip">{assetClassName(kind)}</span>}
          </>
        }
        quote={
          <>
            <div className="listing-at">
              {quote.live ? (
                <span className="live-badge">
                  <i aria-hidden />{' '}
                  {t('live', {
                    time: new Date(quote.live.at).toLocaleTimeString(appLocale(), {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    }),
                  })}
                </span>
              ) : quote.date && quote.stale ? (
                t('savedPrice', { date: shortDate(quote.date) })
              ) : quote.date ? (
                shortDate(quote.date)
              ) : (
                // A day not stated where it trades is unknown, never guessed from the reader's own clock: said in
                // words, not a lone dash.
                <span className="muted">{t('dayUnknown')}</span>
              )}
            </div>
            <p className="listing-figures">
              <strong className="listing-price num">{money(quote.price)}</strong>
              {move && (
                <span className="listing-move">
                  <Delta
                    value={move.amount}
                    percent={move.percent}
                    format={n => unitPrice(n, chart.currency, { sign: true })}
                  />{' '}
                  {when}
                </span>
              )}
            </p>
            {held.length > 0 && (
              <button
                className="text-button listing-held"
                onClick={() => held[0] && navigate('investments', 'holding', { key: held[0].key })}
              >
                {t('youHold')} <strong className="num">{heldValue === null ? '—' : format(heldValue)}</strong>{' '}
                <ChevronRight size={13} />
              </button>
            )}
          </>
        }
        actions={
          <>
            <Button
              variant="secondary"
              aria-pressed={watching}
              disabled={watchBusy}
              title={watching ? t('unwatch') : t('watchHint')}
              onClick={() => {
                setWatchBusy(true);
                setWatchError('');
                (watching
                  ? unwatchSymbol(chart.symbol)
                  : watchSymbol({
                      symbol: chart.symbol,
                      name,
                      kind: kind ?? null,
                      exchange: exchange ?? null,
                      currency: chart.currency,
                    })
                )
                  .then(result => onWatch(result.items))
                  .catch(e => setWatchError((e as Error).message))
                  .finally(() => setWatchBusy(false));
              }}
            >
              {watching ? <EyeOff size={15} /> : <Eye size={15} />} {watching ? t('watching') : t('watch')}
            </Button>
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Plus size={15} /> {t('addHolding')}
            </Button>
          </>
        }
      />
      {watchError && (
        <p className="form-error" role="alert">
          {watchError}
        </p>
      )}
      {adding && (
        <AddHolding
          initial={{ symbol: chart.symbol, name, kind: kind ?? 'Stock', exchange, currency: chart.currency }}
          onClose={() => setAdding(false)}
        />
      )}
      <Card
        key="history"
        title={t('history')}
        className="listing-history"
        // How often a point is drawn and in which currency: behind the info icon, not under every chart.
        notes={[
          t('priceNote', {
            cadence:
              range === '1d'
                ? t('fiveMinute')
                : range === '5d'
                  ? t('halfHourly')
                  : range === '5y'
                    ? t('weekly')
                    : range === 'max'
                      ? t('monthly')
                      : t('daily'),
            currency: chart.currency,
          }),
        ]}
        action={ranges}
      >
        {/* The change over the range shown, from where the server says it is measured; its two lines' room stays. */}
        <p className="range-change">
          {/* Bars that don't go back as far as the range: named by where they start, below, not by the range. */}
          <span>{from && !from.whole ? t('changeAlone') : t('change', { range: label })}</span>{' '}
          <strong className={toneOf(change, 0)}>
            {change === null ? '—' : unitPrice(change, chart.currency, { sign: true })}
          </strong>
          <small>
            {from &&
              percent !== null &&
              t(from.kind === 'before' ? 'sinceCloseBefore' : 'since', {
                percent: `${percent > 0 ? '+' : ''}${formatNumber(percent, intraday ? 2 : 1)}`,
                date: from.kind === 'first' && range === '1d' && from.time ? from.time : shortDate(from.date),
              })}
          </small>
        </p>
        {drawn && error && failedRange}
        <PriceChart
          points={drawn?.points ?? []}
          pending={
            !drawn ? (
              error ? (
                failedRange
              ) : (
                <p role="status">{t('loadingRange', { range: label })}</p>
              )
            ) : drawn.points.length < 2 ? (
              <p>{t('noHistory')}</p>
            ) : undefined
          }
          compare={
            comparing && other
              ? { name: compareName(compare) ? t(compareName(compare)!) : other.symbol, points: other.points }
              : null
          }
          format={money}
          label={t('history')}
          name={name}
          symbol={symbol}
          height={wide ? 420 : 280}
        />
        <div className="chart-tools">
          {/* Nothing to compare within a day, but its room stays, so the cards below do too. */}
          <span className="chart-compare" style={intraday ? { visibility: 'hidden' } : undefined}>
            <span aria-hidden="true">{t('compare.label')}</span>
            <SelectField
              label={t('compare.label')}
              // Only beside a history of its own: with fewer than two bars there is nothing to set it against.
              disabled={!drawn || drawn.points.length < 2}
              value={compare || NO_COMPARE}
              onChange={v => setCompare(v === NO_COMPARE ? '' : v)}
              options={[
                { value: NO_COMPARE, label: t('compare.none') },
                ...COMPARE.filter(c => c.symbol !== chart.symbol).map(c => ({
                  value: c.symbol,
                  label: t(c.name),
                })),
              ]}
            />
          </span>
          {comparing && other === null && (
            <small className="muted">
              {otherFailed ? t('compare.failed') : t('compare.loading')}{' '}
              {otherFailed && (
                <FocusHandoff to=".chart-compare button">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setAskedAgain({ key: againKey, times: again + 1 })}
                  >
                    {tc('errors.tryAgain')}
                  </button>
                </FocusHandoff>
              )}
            </small>
          )}
          {year && (
            <span className="chart-year">
              <span>{t('yearRange')}</span>
              <YearRange low={chart.yearLow!} high={chart.yearHigh!} price={price} money={money} />
            </span>
          )}
        </div>
      </Card>
      {drawn ? (
        drawn.dividends.length > 0 && (
          <div ref={paid}>
            <DividendsPaid dividends={drawn.dividends} currency={drawn.currency} />
          </div>
        )
      ) : paidRoom.current > 0 ? (
        <section className="card" style={{ height: paidRoom.current }} aria-busy={!error}>
          <div className="card-head">
            <h2>{t('dividends.title')}</h2>
          </div>
          <p className="chart-empty">{error ? '—' : t('loadingRange', { range: label })}</p>
        </section>
      ) : null}
    </>
  );
}

/** Draws again once `at` has passed, by a timer to it and on coming back to the page (a hidden tab's timers lag). */
function useRedrawAt(at: string | null | undefined) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const end = at ? Date.parse(at) : NaN;
    if (!Number.isFinite(end) || end <= Date.now()) return;
    const check = () => {
      if (Date.now() >= end) redraw(n => n + 1);
    };
    // Timers hold at most 2^31 ms; a later end is checked again on coming back.
    const timer = window.setTimeout(check, Math.min(end - Date.now() + 50, 2 ** 31 - 1));
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [at]);
}

/** A time that is one: a missing time once read as zero is 1970, and is no time. */
const timed = (at: string | null | undefined) => (at && Date.parse(at) > 0 ? at : null);
/** Within a session the service stated, by its start and end. */
const within = (at: string, session: MarketQuote['session']) =>
  Boolean(
    session?.starts && Date.parse(at) >= Date.parse(session.starts) && Date.parse(at) <= Date.parse(session.ends),
  );

/** A heading for a listing whose prices can't be read, from the day's quote and its watchlist entry. */
function fromQuote(quote: MarketQuote, watched: WatchItem | null): MarketChart {
  return {
    symbol: quote.symbol,
    name: watched?.name ?? quote.name,
    exchange: watched?.exchange ?? null,
    kind: watched?.kind ?? quote.kind,
    currency: quote.currency,
    price: quote.price,
    start: null,
    baseline: null,
    interval: null,
    yearHigh: null,
    yearLow: null,
    at: quote.at,
    date: quote.date ?? null,
    points: [],
    dividends: [],
    fetchedAt: quote.fetchedAt,
    stale: quote.stale,
    known: null,
  };
}

/** The quote the card shows, all from one answer: the newer of the chart's latest price and the day's feed. */
function snapshot(
  chart: MarketChart,
  feed: MarketQuote | null | undefined,
  tick: { price: number; at: string } | null,
) {
  const fromChart = {
    price: chart.price,
    at: timed(chart.at),
    date: chart.date ?? null,
    previous: null as number | null,
    stale: chart.stale,
    session: null as MarketQuote['session'],
  };
  const fromFeed =
    feed && feed.symbol === chart.symbol && feed.currency === chart.currency && timed(feed.at)
      ? {
          price: feed.price,
          at: feed.at,
          date: feed.date ?? null,
          previous: feed.previous,
          stale: feed.stale,
          session: feed.session ?? null,
        }
      : null;
  const newer = fromFeed && (!fromChart.at || Date.parse(fromFeed.at!) >= Date.parse(fromChart.at));
  const latest = newer ? fromFeed : fromChart;
  // What became of the day's feed, for tests (which answer a card drew is otherwise only its figures).
  const used = feed === undefined ? 'waiting' : !feed ? 'none' : !fromFeed ? 'other' : newer ? 'used' : 'older';
  const pair = LIVE_PAIR.exec(chart.symbol);
  // A price from before the one already read is not the latest, however it arrived.
  const ticked = tick && timed(tick.at) && !(latest.at && Date.parse(tick.at) < Date.parse(latest.at));
  const live = ticked && pair && pair[1] === chart.currency ? tick : null;
  if (live) {
    const same = latest.session?.day === latest.date && within(live.at, latest.session);
    return {
      ...latest,
      price: live.price,
      at: live.at,
      previous: same ? latest.previous : null,
      stale: false,
      live,
      today: same,
      used,
    };
  }
  const session = latest.session;
  const today = Boolean(session && latest.date === session.day && Date.now() < Date.parse(session.ends));
  return { ...latest, live: null, today, used };
}

/** The listing as the page's heading: its name, ticker and exchange, the latest dated quote, and what to do with it. */
function ListingHead({
  name,
  ticker,
  quote,
  actions,
  feed,
}: {
  name: string;
  ticker?: ReactNode;
  quote: ReactNode;
  actions?: ReactNode;
  /** What became of the day's feed: waiting, none, other (another listing or currency), older, or used. */
  feed?: string;
}) {
  const { t } = useTranslation('markets');
  return (
    <section className="card listing-card" aria-labelledby="listing-name">
      <div className="listing-id">
        <h1 id="listing-name">{name}</h1>
        {ticker && <p className="listing-ticker">{ticker}</p>}
      </div>
      <div className="listing-quote" role="group" aria-label={t('price')} data-feed={feed}>
        {quote}
      </div>
      {actions && <div className="page-actions listing-actions">{actions}</div>}
    </section>
  );
}

/** Dividends per unit in the chart's range, a row per year: how many payments and what they added up to. */
function DividendsPaid({ dividends, currency }: { dividends: MarketChart['dividends']; currency: string }) {
  const { t } = useTranslation('markets');
  const { unitPrice } = usePreferences();
  const years = new Map<string, { payments: number; total: number }>();
  for (const { date, amount } of dividends) {
    const year = date.slice(0, 4);
    const row = years.get(year) ?? { payments: 0, total: 0 };
    years.set(year, { payments: row.payments + 1, total: row.total + amount });
  }
  const latest = dividends[dividends.length - 1];
  return (
    <Card
      title={t('dividends.title')}
      subtitle={t('dividends.latest', { amount: unitPrice(latest.amount, currency), date: shortDate(latest.date) })}
      notes={[t('dividends.note', { currency })]}
    >
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('dividends.year')}</th>
              <th className="right">{t('dividends.payments')}</th>
              <th className="right">{t('dividends.perUnit')}</th>
            </tr>
          </thead>
          <tbody>
            {[...years.entries()].reverse().map(([year, row]) => (
              <tr key={year}>
                <td>{year}</td>
                <td className="num right">{row.payments}</td>
                <td className="num right">{unitPrice(row.total, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Where today's price sits between the year's low and high. */
function YearRange({
  low,
  high,
  price,
  money,
}: {
  low: number;
  high: number;
  price: number;
  money: (n: number) => string;
}) {
  const { t } = useTranslation('markets');
  const at = Math.max(0, Math.min(100, ((price - low) / (high - low)) * 100));
  return (
    <span
      className="year-range"
      role="img"
      aria-label={t('between', { low: money(low), high: money(high), percent: Math.round(at) })}
    >
      <span className="year-range-track">
        <i style={{ insetInlineStart: `${at}%` }} />
      </span>
      <span className="year-range-labels">
        <span>{money(low)}</span>
        <span>{money(high)}</span>
      </span>
    </span>
  );
}

/** Coins priced in USD, EUR or GBP stream live from the server while the page is open; others return null. */
const LIVE_PAIR = /^[A-Z0-9]{2,10}-(USD|EUR|GBP|USDC|USDT)$/;
/** A stream quiet for this long no longer passes for live: the page goes back to the dated price. */
const LIVE_FOR = 60_000;
function useLivePrice(symbol: string) {
  const [tick, setTick] = useState<{ price: number; at: string } | null>(null);
  useEffect(() => {
    setTick(null);
    // The phone app can't carry the session into this stream: it keeps the delayed price.
    if (APP || DEMO || !LIVE_PAIR.test(symbol) || typeof EventSource === 'undefined') return;
    const source = new EventSource(serverUrl(`/api/markets/live?symbol=${encodeURIComponent(symbol)}`));
    let quiet: number | undefined;
    source.addEventListener('price', event => {
      try {
        const data = JSON.parse((event as MessageEvent).data);
        if (!Number.isFinite(data.price)) return;
        setTick({ price: data.price, at: data.at });
        window.clearTimeout(quiet);
        quiet = window.setTimeout(() => setTick(null), LIVE_FOR);
      } catch {
        // A malformed message: keep the last price.
      }
    });
    // Not traded on the feed, or prices off: stay on the delayed price, without retrying.
    source.addEventListener('unavailable', () => {
      source.close();
      setTick(null);
    });
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) setTick(null);
    };
    return () => {
      window.clearTimeout(quiet);
      source.close();
    };
  }, [symbol]);
  return tick;
}

/** Watched listings with today's price, the move since the previous close and a line of the day. */
function Watchlist({ items, onOpen }: { items: WatchItem[]; onOpen: (item: WatchItem) => void }) {
  const { t } = useTranslation('markets');
  const { unitPrice } = usePreferences();
  const data = useQuotes(items.map(item => item.symbol));
  return (
    <Card title={t('watchlist')} subtitle={t('watchlistNote', { count: items.length })}>
      <ul className="watchlist" aria-label={t('watchlist')}>
        {items.map(item => {
          const quote = data === null ? undefined : (data.quotes[item.symbol] ?? null);
          const change = quote ? dayChange(quote) : null;
          const tone = !change || Math.abs(change.percent) < 0.005 ? 'flat' : change.percent > 0 ? 'up' : 'down';
          return (
            <li key={item.symbol}>
              <button className="watch-open" onClick={() => onOpen(item)}>
                <strong>{item.symbol}</strong>
                <span className="secondary-text">{item.name}</span>
              </button>
              {quote && quote.closes.length > 1 && (
                <span className={`watch-line market-tile-line ${tone}`}>
                  <Sparkline
                    values={quote.closes}
                    fit
                    baseline={quote.previous}
                    color="currentColor"
                    label={t('overview.line', { name: item.name })}
                  />
                </span>
              )}
              <span className="watch-quote">
                {quote === undefined ? (
                  <LoadState kind="line" label={item.symbol} />
                ) : quote === null ? (
                  <small className="muted">{t('noPrice')}</small>
                ) : (
                  <>
                    <strong className="num">{unitPrice(quote.price, quote.currency)}</strong>
                    {change && (
                      <Delta
                        value={change.amount}
                        percent={change.percent}
                        format={n => unitPrice(n, quote.currency, { sign: true })}
                      />
                    )}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Listings to compare a chart with: broad markets, gold and the largest coin. */
const COMPARE = [
  { symbol: '^GSPC', name: 'overview.names.sp500' },
  { symbol: '^IXIC', name: 'overview.names.nasdaq' },
  { symbol: 'URTH', name: 'compare.world' },
  { symbol: 'GC=F', name: 'overview.names.gold' },
  { symbol: 'BTC-USD', name: 'overview.names.bitcoin' },
] as const;
const NO_COMPARE = 'none';
const RANGE_CHOSEN = '.range-switch [aria-pressed="true"]';
const compareName = (symbol: string) => COMPARE.find(c => c.symbol === symbol)?.name ?? null;
