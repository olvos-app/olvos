// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One holding on its own page (#/investments/holding?key=…): price chart, position, facts and where it is held.
// The holding dialog is the quick preview that links here.
import '../i18n/text/addholding';
import '../i18n/text/holding';

import { ArrowLeft, ArrowUpRight, NotebookPen, Pencil, Plus, Tag } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { evidenceOf } from '../../shared/app/explain.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { holdingAt } from '../../shared/investments/instruments.mjs';
import { useData } from '../app/data';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useListingChart } from '../app/useListingChart';
import { useModel } from '../app/useModel';
import { useWide } from '../app/useWide';
import { MiniRing } from '../components/charts/Mini';
import { PriceChart, type PriceMark } from '../components/charts/PriceChart';
import { AccountAvatar, HoldingAvatar } from '../components/identity/Avatar';
import { AddHolding } from '../components/investments/AddHolding';
import { AfterSale } from '../components/investments/AfterSale';
import { ClassificationAssignments } from '../components/investments/ClassificationAssignments';
import { HoldingHistory } from '../components/investments/HoldingHistory';
import { HoldingLots } from '../components/investments/HoldingLots';
import { HoldingNotesCard } from '../components/investments/HoldingNotes';
import { InstrumentEditor } from '../components/investments/InstrumentEditor';
import { InvestmentActivity } from '../components/investments/InvestmentActivity';
import { MoveToPot } from '../components/investments/MoveToPot';
import { PriceFeedForm } from '../components/investments/PriceFeedForm';
import { ListingSignals, type SurveyPlace } from '../components/markets/ListingSignals';
import { MarketFacts } from '../components/markets/MarketFacts';
import { FocusHandoff } from '../components/ui/FocusHandoff';
import { LoadState } from '../components/ui/LoadState';
import { MoreInAdvanced } from '../components/ui/MoreInAdvanced';
import { PageActions } from '../components/ui/PageActions';
import { Button } from '../components/ui/primitives/button';
import { Card, ChangeChip, Empty, ReadFailed, Segmented, Stat } from '../components/ui/ui';
import { getHistory, type MarketRange } from '../lib/api';
import { assetClassName } from '../lib/assetClasses';
import { onPageEntry } from '../lib/dialogsteps';
import { farOff, unitIn } from '../lib/heldLines.mjs';
import { combinedHoldings, type Holding, pnlPercent } from '../lib/investments';
import { continued, shortDate } from '../lib/model';
import { drawnShare, formatPercent, toneOf } from '../lib/numbers.mjs';
import { portfolioTotal } from '../lib/portfolio';

const RANGES: { value: MarketRange; label: string }[] = [
  { value: '1m', label: '1M' },
  { value: '6m', label: '6M' },
  { value: '1y', label: '1Y' },
  { value: '5y', label: '5Y' },
  { value: 'max', label: '' }, // named in the language file: rangeMax
];
const RANGE_CHOSEN = '.holding-chart > .range-row > .segmented [aria-pressed="true"]';
/** A buy or a sell as the activity history lists it; the quantity only where the source gives it. */
type TradeRow = { date: string; kind: string; amount: string; currency: string; symbol?: string; quantity?: string };
type Tab = 'about' | 'notes' | 'sources' | 'activity' | 'history' | 'lots' | 'price';
/** A country's name in the reader's language, from its two-letter code. */
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(appLocale(), { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

export function HoldingPage({ holdingKey }: { holdingKey: string }) {
  const model = useModel();
  const { navigate, params } = useRoute();
  const { t } = useTranslation('holding');
  const holdings = combinedHoldings(model.investments, model.insightsFor, model.value);
  // The positions last shown at this address: corrected facts give the holding another key while its page is open.
  const [shown, setShown] = useState<{ at: string; scopes: string[] } | null>(null);
  const holding = holdingAt(holdings, holdingKey, shown?.at === holdingKey ? shown.scopes : null);
  const scopes = holding?.scopes?.map(scope => scope.key) ?? [];
  if (holding && (shown?.at !== holdingKey || shown.scopes.join('\n') !== scopes.join('\n'))) {
    setShown({ at: holdingKey, scopes });
  }
  // The address takes the key in force, in the same history entry, once an open dialog has given its own step back.
  const inForce = holding?.key;
  useEffect(() => {
    if (!inForce || inForce === holdingKey) return;
    return onPageEntry(() =>
      navigate('investments', 'holding', { ...params, key: inForce }, { replace: true, keepScroll: true }),
    );
  }, [inForce, holdingKey, navigate, params]);
  // Its share sets a value from the insights against a total from the workspace (both at your ownership): worked out only
  // when the two were read together, else the last share they gave, since a refresh can bring the workspace before its
  // insights, or fail to bring them.
  const { insights, insightsCurrent, insightsError, retryInsights } = useData();
  const total = portfolioTotal(model.totals);
  // A holding without a value today has no share: its cost isn't what it's worth.
  const complete =
    holding && holding.value !== null && total !== null && total > 0 ? (holding.value / total) * 100 : null;
  const [kept, setKept] = useState<{ key: string; share: number | null } | null>(null);
  if (insightsCurrent && holding && (kept?.key !== holding.key || kept.share !== complete)) {
    setKept({ key: holding.key, share: complete });
  }
  if (!holding && !insights) {
    return (
      <div className="card">
        <LoadState label={t('position')} error={insightsError} retry={retryInsights} />
      </div>
    );
  }
  if (!holding) {
    return (
      <Empty title={t('gone')}>
        <Button variant="secondary" onClick={() => navigate('investments')}>
          <ArrowLeft size={15} /> {t('back')}
        </Button>
      </Empty>
    );
  }
  const held = insightsCurrent ? undefined : { share: kept?.key === holding.key ? kept.share : null };
  return <HoldingView holding={holding} portfolioValue={total ?? 0} held={held} />;
}

/** A share as a figure: its number, and its ring where it reads as part of a whole. Hidden amounts hide both. */
function shareFigure(share: number | null, hidden: boolean) {
  if (hidden) return { value: share === null ? '—' : '••••', visual: undefined };
  return {
    value: share === null ? '—' : formatPercent(share),
    visual: share !== null && drawnShare(share) !== null ? <MiniRing percent={share} /> : undefined,
  };
}

/** `held`: the last complete share, shown while the figures it comes from are being read again. */
function HoldingView({
  holding,
  portfolioValue,
  held,
}: {
  holding: Holding;
  portfolioValue: number;
  held?: { share: number | null };
}) {
  const model = useModel();
  const { reload, workspace } = useData();
  const { navigate, back, params } = useRoute();
  const { format, detail, hidden, units, unitPrice, value, currency } = usePreferences();
  const { t } = useTranslation('holding');
  const { t: tAdd } = useTranslation('addholding');
  const [editing, setEditing] = useState(false);
  // The facts form takes the page's place: closed, focus returns to the button it was opened from (More on a phone).
  const head = useRef<HTMLDivElement>(null);
  const edited = useRef(false);
  useEffect(() => {
    if (!editing && edited.current) {
      [...(head.current?.querySelectorAll<HTMLElement>('.page-actions button') ?? [])].at(-1)?.focus();
    }
    edited.current = editing;
  }, [editing]);
  // A new price or a buy of this fund, recorded from its own page.
  const [recording, setRecording] = useState<'buy' | 'price' | null>(null);
  // The hand-kept account whose record of this fund is being moved into a pension pot.
  const [moving, setMoving] = useState<string | null>(null);
  const wide = useWide();
  // The analysts' survey is drawn once: with the signals when they have it, else among the facts.
  const [survey, setSurvey] = useState<SurveyPlace>('pending');
  const [tab, setTab] = useState<Tab>('about');
  const [noteAsked, setNoteAsked] = useState(0);
  // With no market chart, what the stand-in value history drew: no range is offered when no range could draw one.
  const [history, setHistory] = useState({ drawn: false, ranged: false });
  const range = (RANGES.some(r => r.value === params.range) ? params.range : '1y') as MarketRange;
  const ranges = RANGES.map(r => (r.value === 'max' ? { ...r, label: t('rangeMax') } : r));
  const listing = holding.listings?.[0];
  const {
    key,
    drawn,
    latest: chart,
    failure,
    retry,
  } = useListingChart(holding.symbol, range, {
    exchange: listing?.exchange ?? null,
    currency: listing?.currency ?? null,
    name: holding.name,
  });
  // The service has nothing for it, or is off: the holding's own value stands in. Any other failure can be retried.
  const chartError = failure && [404, 409].includes(failure.status) ? t('noPrices') : '';
  // Facts follow the listing the chart found (a European fund's ticker carries the exchange suffix): the bare ticker
  // may be another market's listing.
  const [factsListing, setFactsListing] = useState<{ of: string; symbol: string } | null>(null);
  const factsSymbol = factsListing?.of === holding.key ? factsListing.symbol : null;
  const found = chart?.symbol;
  const failed = !!failure;
  // A fund kept only by hand that no exchange lists (a pension fund added by name): its code is its own, not a market's
  // ticker, so facts come only from a listing the chart found for it by name, never from whatever the bare code names
  // elsewhere. A broker's fund keeps the broker's ticker.
  const unlisted =
    holding.assetClass === 'Fund' &&
    !holding.exchange &&
    !listing?.exchange &&
    holding.sources.every(account => account.source?.providerId === 'manual');
  useEffect(() => {
    const symbol = holding.symbol;
    // Kept per holding, not per ticker: two holdings can share a ticker on different exchanges.
    const of = holding.key;
    if (!symbol) return;
    if (found) setFactsListing({ of, symbol: found });
    else if (failed && !unlisted) setFactsListing(known => (known?.of === of ? known : { of, symbol }));
  }, [holding.symbol, holding.key, found, failed, unlisted]);

  // Buys and sells in the chart's range, as dots on the price line.
  const [traded, setTraded] = useState<{ key: string; rows: TradeRow[]; failed?: boolean }>({ key: '', rows: [] });
  const [tradesAgain, setTradesAgain] = useState(0);
  const sourceIds = holding.sources.map(account => account.id).join(',');
  const from = drawn?.points[0]?.date;
  const to = drawn?.points.at(-1)?.date;
  useEffect(() => {
    if (!holding.symbol || !from || !to) return;
    let live = true;
    // Read every page: a busy holding can exceed one page, and the newest trades are on the last.
    const symbol = holding.symbol;
    const read = async () => {
      const rows: TradeRow[] = [];
      // A source with positions and closed trades but no buy and sell lines (a copy-trading broker): open and close
      // dates stand in for them. A short position is sold to open and bought to close.
      type Opened = {
        symbol: string | null;
        openedAt?: string;
        closedAt?: string;
        quantity?: string;
        invested?: string;
        currency: string;
        direction?: string | null;
      };
      // Source by source: one source's buy and sell lines say nothing about another's.
      for (const accountId of sourceIds.split(',')) {
        let found = 0;
        for (let page = 0; ; page++) {
          const result = await getHistory<TradeRow>({
            kind: 'activity',
            kinds: ['TradeOpen', 'TradeClose'],
            accountIds: [accountId],
            query: symbol,
            from,
            to,
            page,
            pageSize: 200,
            sort: 'date-asc',
          });
          const own = result.rows.filter(row => row.symbol === symbol);
          rows.push(...own);
          found += own.length;
          if (!live || page >= result.pages - 1) break;
        }
        if (found || !live) continue;
        for (const kind of ['positions', 'trades'] as const) {
          for (let page = 0; ; page++) {
            const result = await getHistory<Opened>({ accountId, kind, query: symbol, page, pageSize: 200 }).catch(
              () => null,
            );
            if (!result) break;
            for (const row of result.rows) {
              if (row.symbol !== symbol) continue;
              const base = { symbol, quantity: row.quantity, currency: row.currency };
              const [opens, closes] =
                row.direction === 'Short' ? ['TradeClose', 'TradeOpen'] : ['TradeOpen', 'TradeClose'];
              if (row.openedAt) rows.push({ ...base, date: row.openedAt, kind: opens, amount: row.invested ?? '0' });
              if (kind === 'trades' && row.closedAt) {
                rows.push({ ...base, date: row.closedAt, kind: closes, amount: '0' });
              }
            }
            if (!live || page >= result.pages - 1) break;
          }
        }
      }
      const [first, last] = [from.slice(0, 10), to.slice(0, 10)];
      return rows
        .filter(row => row.date.slice(0, 10) >= first && row.date.slice(0, 10) <= last)
        .sort((a, b) => a.date.localeCompare(b.date));
    };
    read()
      .then(rows => live && setTraded({ key, rows }))
      .catch(() => live && setTraded({ key, rows: [], failed: true }));
    return () => {
      live = false;
    };
  }, [holding.symbol, sourceIds, key, from, to, tradesAgain]);
  // Only those read for this listing and range: the last ones stay until the new are read. Memoised so the chart isn't
  // redrawn for nothing.
  const marks = useMemo<PriceMark[]>(
    () =>
      (traded.key === key ? traded.rows : []).map(row => {
        const kind = row.kind === 'TradeClose' ? ('sell' as const) : ('buy' as const);
        const { count, amount } = tradeFigures(row);
        const label = tradeLabel(row, kind, shortDate(row.date.slice(0, 10)));
        return { date: row.date, kind, label, count, amount, currency: row.currency };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [traded, key, hidden],
  );
  // Most exact first. A zero amount isn't a price: some sources keep a trade's cash on another line.
  function tradeFigures(row: TradeRow) {
    const quantity = Math.abs(Number(row.quantity));
    const amount = Math.abs(Number(row.amount));
    return {
      // Hidden amounts hide how many too.
      count:
        quantity > 0 ? (hidden ? '••••' : quantity.toLocaleString(appLocale(), { maximumFractionDigits: 8 })) : null,
      amount: amount > 0 ? amount : null,
    };
  }
  function tradeLabel(row: TradeRow, kind: 'buy' | 'sell', date: string) {
    const { count, amount } = tradeFigures(row);
    // The cash is in the row's currency; the execution price may be in the listing's currency or units (pence for a
    // London share), which the row doesn't say, so it is left out.
    const paid = amount !== null ? format(amount, row.currency) : null;
    if (count && paid) return t(`${kind}.countFor`, { count, amount: paid, date });
    if (count) return t(`${kind}.count`, { count, date });
    if (paid) return t(`${kind}.for`, { amount: paid, date });
    return t(`${kind}.plain`, { date });
  }

  // Your value is the sources' own valuation, so it says when they valued it: apart from the market price above.
  // Dated by the prices behind it, not the day the app last worked it out.
  const priceDay = (account: (typeof holding.sources)[number]) => evidenceOf(account).date ?? account.asOf;
  const valued = holding.sources
    .map(priceDay)
    .filter(Boolean)
    .map(date => date.slice(0, 10))
    .sort();
  const valuedOn = holding.costOnly
    ? holding.costSince
      ? t('atWhatWasPaidOn', { date: shortDate(holding.costSince) })
      : t('atWhatWasPaid')
    : !valued.length
      ? t('yourValue')
      : valued[0] === valued.at(-1)
        ? t('yourValueOn', { date: shortDate(valued[0]) })
        : t('yourValueBetween', { from: shortDate(valued[0]), to: shortDate(valued.at(-1)!) });
  const rows = holding.sources.flatMap(account => {
    const row = combinedHoldings([account], model.insightsFor, model.value).find(h => h.key === holding.key);
    return row ? [{ account, row }] : [];
  });
  const quantity = holding.quantity !== null && holding.quantity !== undefined ? Number(holding.quantity) : null;
  const percent = pnlPercent(holding.pnl, holding.invested);
  // The listing's price and your value side by side: average cost also in the price's currency, and a value far
  // from units × today's price (a source's own valuation, or a quote for another listing or unit) says so.
  const perUnit = chart ? unitIn(value, chart.currency) : null;
  const atPrice = chart && perUnit !== null && quantity !== null ? quantity * chart.price * perUnit : null;
  const priceOff = atPrice !== null && holding.value !== null && holding.value > 0 && farOff(atPrice, holding.value);
  const averageCost = holding.invested && quantity ? holding.invested / quantity : null;
  const averageListed =
    averageCost !== null && chart && perUnit && chart.currency !== currency ? averageCost / perUnit : null;
  const share = holding.value !== null && portfolioValue > 0 ? (holding.value / portfolioValue) * 100 : null;
  // What the change is measured from is the server's to state; without it there is no change to show.
  const since = drawn?.baseline ?? null;
  const short = since !== null && !since.whole;
  const rangeLabel = ranges.find(r => r.value === range)?.label ?? '';
  const priceChange = chart && since ? chart.price - since.price : null;
  const priceChangePercent = chart && since ? ((chart.price - since.price) / since.price) * 100 : null;
  const last = chart?.points.at(-1);
  // Which bar it is: a range can be drawn in days, weeks or months.
  const lastBar =
    chart?.interval === '1d'
      ? 'lastDay'
      : chart?.interval === '1wk'
        ? 'lastWeek'
        : chart?.interval === '1mo'
          ? 'lastMonth'
          : 'lastBar';
  const price = (n: number) => unitPrice(n, chart?.currency);
  const kind = assetClassName(holding.assetClass);
  const facts = holding.facts;
  const manual = rows.filter(({ account }) => account.source?.providerId === 'manual');
  const typedOnly = rows.length > 0 && manual.length === rows.length;
  const tabs: { value: Tab; label: string }[] = [
    { value: 'about', label: t('about') },
    { value: 'notes', label: t('notes.tab') },
    { value: 'sources', label: t('heldIn', { count: rows.length }) },
    ...(holding.symbol ? [{ value: 'activity' as Tab, label: t('activity') }] : []),
    ...(holding.symbol && !chartError ? [{ value: 'history' as Tab, label: t('valueHistory') }] : []),
    ...(holding.symbol ? [{ value: 'lots' as Tab, label: t('lots') }] : []),
    ...(holding.symbol && manual.length ? [{ value: 'price' as Tab, label: t('priceLink') }] : []),
  ];

  // Keyed, so it is the same control through loading, a failure and the chart: focus on it stays.
  const ranged = (
    // One row on a phone: the shortcuts and More side by side.
    <div key="ranges" className="range-row">
      <Segmented
        label={t('priceRange')}
        quiet
        shortcuts={['1m', '6m', '1y']}
        value={range}
        options={ranges}
        onChange={r => navigate('investments', 'holding', { key: holding.key, ...(r === '1y' ? {} : { range: r }) })}
      />
    </div>
  );
  const failedRange = (
    <FocusHandoff to={RANGE_CHOSEN}>
      <ReadFailed what={t('rangeWhat', { range: rangeLabel })} onRetry={retry} />
    </FocusHandoff>
  );

  if (editing) return <InstrumentEditor holding={holding} onClose={() => setEditing(false)} />;
  return (
    <div className="holding-page">
      <div className="holding-page-head" ref={head}>
        {/* On a phone or tablet the top bar carries the way back, as a phone app keeps it. */}
        {wide && (
          <button className="icon-btn" aria-label={t('back')} title={t('back')} onClick={() => back('investments')}>
            <ArrowLeft size={18} />
          </button>
        )}
        <HoldingAvatar
          symbol={holding.symbol}
          name={holding.name}
          crypto={holding.assetClass === 'Crypto'}
          isin={holding.isin}
          exchange={holding.exchange}
          size={44}
        />
        <div className="grow">
          <h1>{holding.name}</h1>
          <p>
            {[holding.symbol, listing?.exchange ?? holding.exchange, chart?.currency ?? listing?.currency]
              .filter(Boolean)
              .join(', ')}
          </p>
        </div>
        <PageActions
          actions={[
            ...(manual.length > 0 && holding.symbol
              ? [
                  { id: 'price', label: t('newPrice'), icon: <Tag size={14} />, run: () => setRecording('price') },
                  // A fund kept by hand is mostly bought into, month by month.
                  {
                    id: 'buy',
                    label: t('recordBuy'),
                    icon: <Plus size={14} />,
                    run: () => setRecording('buy'),
                    main: true,
                  },
                ]
              : []),
            // A synced holding is read-only here: writing down why it's held is what's left to do.
            {
              id: 'note',
              label: t('writeNote'),
              icon: <NotebookPen size={14} />,
              run: () => {
                setTab('notes');
                setNoteAsked(n => n + 1);
              },
              main: manual.length === 0,
            },
            { id: 'facts', label: t('editFacts'), icon: <Pencil size={14} />, run: () => setEditing(true) },
          ]}
        />
        {recording && (
          // The fund's own form, back on this page when saved or closed.
          <AddHolding
            key={recording}
            initial={{
              symbol: holding.symbol!,
              name: holding.name,
              kind: holding.assetClass,
              exchange: holding.exchange ?? null,
              currency: holding.listings?.[0]?.currency ?? manual[0]?.account.currency ?? null,
              isin: holding.isin ?? null,
            }}
            startSide={recording}
            potAccountId={manual.length === 1 ? manual[0].account.id : undefined}
            onClose={() => setRecording(null)}
          />
        )}
      </div>

      <div className="holding-hero">
        <section
          className={`card holding-chart${holding.symbol && !chart && chartError && !history.drawn ? ' quiet' : ''}`}
          aria-label={t('price')}
        >
          {holding.symbol ? (
            chart ? (
              <>
                <div className="holding-price">
                  <strong>{price(chart.price)}</strong>
                  <ChangeChip
                    digits={2}
                    value={priceChange}
                    percent={priceChangePercent}
                    format={n => unitPrice(n, chart.currency, { sign: true })}
                  />
                  <small className="muted">
                    {short ? t('since', { date: shortDate(since.date) }) : rangeLabel},{' '}
                    {chart.stale ? `${continued(t('savedPrice'))}, ` : ''}
                    {chart.at ? shortDate(chart.at) : ''}
                  </small>
                </div>
                {drawn && failure && failedRange}
                {traded.failed && traded.key === key && (
                  <ReadFailed what={t('tradesWhat')} onRetry={() => setTradesAgain(n => n + 1)} />
                )}
                <PriceChart
                  points={drawn?.points ?? []}
                  pending={
                    !drawn ? (
                      failure ? (
                        failedRange
                      ) : (
                        <p role="status">{t('loadingRange', { range: rangeLabel })}</p>
                      )
                    ) : drawn.points.length < 2 ? (
                      <p>{t('noRangeHistory')}</p>
                    ) : undefined
                  }
                  marks={marks}
                  format={price}
                  label={t('price')}
                  name={holding.symbol}
                  // Beside the position panel on a wide screen the card is tall: the chart takes the room.
                  height={wide ? 380 : 280}
                />
                {ranged}
              </>
            ) : (
              <>
                {failure ? (
                  <FocusHandoff to={RANGE_CHOSEN}>
                    {chartError && typedOnly ? (
                      // Kept only in accounts added by hand: its prices are the ones typed, never fetched, so a retry
                      // can't find one.
                      <p className="muted">{t('typedPrices')}</p>
                    ) : (
                      <LoadState label={t('loadingPrices')} error={chartError || failure.message} retry={retry} />
                    )}
                  </FocusHandoff>
                ) : (
                  <LoadState label={t('loadingPrices')} />
                )}
                {/* No market prices, for now or at all: the holding's own value over time, from its sources, stands in. */}
                {failure && (
                  <HoldingHistory
                    symbol={holding.symbol}
                    accounts={rows.map(({ account }) => account)}
                    range={range}
                    onDrawn={setHistory}
                  />
                )}
                {/* A failed read of one range leaves the others to try; with no prices for the asset at all, a range only
                    helps where its own history could draw one. */}
                {(!chartError || history.ranged) && ranged}
              </>
            )
          ) : (
            <p className="chart-empty">{t('noTicker')}</p>
          )}
        </section>

        <aside className="card holding-panel" aria-label={t('position')}>
          <div className="holding-panel-top">
            <div>
              <strong>{quantity === null ? '—' : units(quantity)}</strong>
              <small>{holding.assetClass === 'Crypto' ? t('units') : t('shares')}</small>
            </div>
            <div className="right">
              <strong>{holding.value === null ? '—' : format(holding.value)}</strong>
              <small>{holding.value === null ? t('valueUnknown') : valuedOn}</small>
              {holding.value !== null && holding.atCost && !holding.costOnly && (
                <small className="holding-value-note">{t('includesWhatWasPaid')}</small>
              )}
              {priceOff && <small className="holding-value-note">{t('valueFarFromPrice')}</small>}
            </div>
          </div>
          <div className="stats holding-stats">
            <Stat label={t('invested')} value={holding.invested ? format(holding.invested) : '—'} />
            <Stat
              label={t('averageCost')}
              value={averageCost !== null ? unitPrice(averageCost) : '—'}
              hint={averageListed !== null && chart ? unitPrice(averageListed, chart.currency) : undefined}
            />
            <Stat label={t('share')} info={t('shareInfo')} {...shareFigure(held ? held.share : share, hidden)} />
            <Stat
              label={t('openGain')}
              value={
                holding.pnl === null || !holding.positions
                  ? t('notReported')
                  : format(holding.pnl, undefined, { sign: true })
              }
              tone={holding.positions ? toneOf(holding.pnl) : undefined}
              hint={
                holding.pnl === null || !holding.positions || percent === null
                  ? undefined
                  : formatPercent(percent, 2, { sign: true })
              }
            />
          </div>
          {last && last.open !== undefined && last.high !== undefined && last.low !== undefined && (
            <>
              <h2 className="panel-label">{t(lastBar, { date: shortDate(last.date) })}</h2>
              <dl className="holding-facts two-col">
                <dt>{t('open')}</dt>
                <dd>{price(last.open)}</dd>
                <dt>{t('close')}</dt>
                <dd>{price(last.close)}</dd>
                <dt>{t('high')}</dt>
                <dd>{price(last.high)}</dd>
                <dt>{t('low')}</dt>
                <dd>{price(last.low)}</dd>
              </dl>
            </>
          )}
        </aside>
      </div>

      <Segmented label={t('sections')} value={tab} options={tabs} onChange={setTab} />
      {/* The chosen section under the chooser, which already names it: its card's own title is for screen readers. */}
      <div className="holding-section">
        {tab === 'about' && (
          <Card title={t('about')}>
            <div className="holding-chips">
              <span className="chip">{kind}</span>
              {facts?.sector && <span className="chip">{facts.sector}</span>}
              {facts?.country && <span className="chip">{countryName(facts.country)}</span>}
              {holding.isin && <span className="chip">{t('isin', { isin: holding.isin })}</span>}
              {facts?.annualCharge != null && (
                <span className="chip">{t('charges', { charge: facts.annualCharge })}</span>
              )}
            </div>
            {facts && (
              <p className="form-hint">
                {holding.factsFrom === 'provider'
                  ? t('factsFromProvider', { reference: facts.reference })
                  : t('factsFromYou', { reference: facts.reference })}
                {`, ${shortDate(facts.asOf)}`}
              </p>
            )}
            {factsSymbol && (
              <MarketFacts
                key={factsSymbol}
                symbol={factsSymbol}
                price={chart?.symbol === factsSymbol ? chart.price : null}
                priceCurrency={chart?.symbol === factsSymbol ? chart.currency : null}
                survey={survey === 'absent'}
              />
            )}
            {holding.symbol && (
              <ListingSignals
                symbol={holding.symbol}
                exchange={listing?.exchange}
                currency={listing?.currency}
                name={holding.name}
                onSurvey={setSurvey}
              />
            )}
            <ClassificationAssignments holdings={[holding]} />
            {holding.symbol && (
              <button
                className="text-button"
                onClick={() => {
                  const hints: Record<string, string> = {};
                  if (listing?.exchange) hints.exchange = listing.exchange;
                  if (listing?.currency) hints.currency = listing.currency;
                  navigate('markets', holding.symbol!, hints);
                }}
              >
                {t('openInMarkets')} <ArrowUpRight size={14} />
              </button>
            )}
          </Card>
        )}

        {tab === 'notes' && <HoldingNotesCard holding={holding} focus={noteAsked} />}

        {tab === 'sources' && (
          <Card title={t('heldIn', { count: rows.length })}>
            <div className="holding-source-list">
              {rows.map(({ account, row }) => (
                <div className="holding-source-row" key={account.id}>
                  <AccountAvatar account={account} />
                  <div className="grow">
                    <strong>{account.name}</strong>
                    <small>
                      {row.costOnly
                        ? t('valueAtCost', {
                            institution: account.institution,
                            date: row.costSince ? shortDate(row.costSince) : '—',
                          })
                        : t('valueFrom', { institution: account.institution, date: shortDate(priceDay(account)) })}
                    </small>
                    {row.portfolios.length > 0 && <small>{row.portfolios.join(', ')}</small>}
                  </div>
                  <div className="holding-source-value">
                    <strong>{row.value === null ? '—' : format(row.value)}</strong>
                    <small>
                      {row.pnl === null || !row.positions
                        ? t('gainNotReported')
                        : format(row.pnl, undefined, { sign: true })}
                    </small>
                  </div>
                  {holding.symbol && account.source?.providerId === 'manual' && !workspace?.demo && (
                    <Button
                      className="holding-move"
                      variant="secondary"
                      size="sm"
                      onClick={() => setMoving(account.id)}
                    >
                      {tAdd('move.open')}
                    </Button>
                  )}
                  <button
                    className="icon-btn"
                    aria-label={t('openAccount', { name: account.name })}
                    title={t('openAccount', { name: account.name })}
                    onClick={() => navigate('investments', account.id, { section: 'positions' })}
                  >
                    <ArrowUpRight size={18} />
                  </button>
                </div>
              ))}
            </div>
          </Card>
        )}
        {moving && holding.symbol && (
          <MoveToPot
            accountId={moving}
            symbol={holding.symbol}
            currency={rows.find(({ account }) => account.id === moving)?.account.currency ?? ''}
            onClose={() => setMoving(null)}
          />
        )}

        {tab === 'activity' && holding.symbol && (
          <>
            <InvestmentActivity
              key={holding.symbol}
              accounts={rows.map(({ account }) => account)}
              initialQuery={holding.symbol}
            />
            <AfterSale
              symbols={[
                ...new Set(
                  [holding.symbol, ...(holding.listings ?? []).map(listing => listing.symbol)].filter(Boolean),
                ),
              ]}
            />
          </>
        )}

        {tab === 'history' && holding.symbol && (
          <HoldingHistory symbol={holding.symbol} accounts={rows.map(({ account }) => account)} />
        )}

        {tab === 'lots' &&
          holding.symbol &&
          (detail === 'advanced' ? (
            <Card title={t('lots')}>
              {rows.map(({ account, row }) => (
                <details key={account.id} open={rows.length === 1}>
                  <summary>{account.name}</summary>
                  <HoldingLots accountId={account.id} symbol={row.symbol || holding.symbol!} />
                </details>
              ))}
            </Card>
          ) : (
            <MoreInAdvanced note={t('lotsInAdvanced')} />
          ))}

        {tab === 'price' &&
          holding.symbol &&
          manual.map(({ account, row }) => (
            <PriceFeedForm
              key={account.id}
              symbol={row.symbol || holding.symbol!}
              name={holding.name}
              currency={account.currency}
              held
              onTest={() => {}}
              onChange={() => {}}
              onUpdated={reload}
            />
          ))}
      </div>
    </div>
  );
}
