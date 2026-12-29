// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How held listings moved since the previous close, as a map or ranked list. The money is an estimate: values come
// from the last sync, the move from the listing.
import '../../i18n/text/markets';

import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { treemapLayout } from '../../../shared/markets/treemap.mjs';
import { useChartStyle } from '../../app/chartStyles';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { useWide } from '../../app/useWide';
import { getHeldQuotes, type MarketQuote, peek } from '../../lib/api';
import { heldLines, unitIn } from '../../lib/heldLines.mjs';
import { combinedHoldings, type Holding, isValued } from '../../lib/investments';
import { shortDate } from '../../lib/model';
import { DEMO } from '../../lib/server';
import { useTextSize } from '../../lib/textsize';
import { HeldCalendar } from '../charts/HeldCalendar';
import { Sparkline } from '../charts/Sparkline';
import { Held } from '../ui/Held';
import { useLastRows } from '../ui/Steady';
import { Card, InfoTip, Segmented } from '../ui/ui';
import { percentText } from './MarketOverview';

const MAX_HELD = 30;
type HeldQuotes = Awaited<ReturnType<typeof getHeldQuotes>>;
const OFFLINE: HeldQuotes = { quotes: {}, online: false };
/** How many holdings a long list shows before Show all. */
const COMPACT = 5;

/** A saved holding with today's quote when one was found: the move, and in money from the quantity held. */
type Line = {
  holding: Holding;
  quote: MarketQuote | null;
  percent: number | null;
  /** The quote is today's, for this very listing: only then does the list show figures worked out from it. */
  usable: boolean;
  /** Today's move and value in the reporting currency, from the quantity and the quote; null when either is unknown. */
  cash: number | null;
  now: number | null;
  /** Today's price puts the holding far from its saved value: likely another listing or unit, so nothing from it. */
  mismatch: boolean;
  ownQuote: boolean;
};
type Row = Line & { quote: MarketQuote; percent: number };
export type HeldPick = { symbol: string; name: string; kind: string; exchange: string | null; currency: string | null };

/** The listing a holding is priced on: its first broker listing, with the exchange and currency that help find it. */
const listingOf = (h: Holding) => {
  const listing = h.listings?.[0];
  return {
    symbol: h.symbol!,
    // The name tells two funds with the same ticker apart.
    name: h.name,
    exchange: listing?.exchange ?? h.exchange ?? null,
    currency: listing?.currency ?? null,
    crypto: h.assetClass === 'Crypto',
  };
};

/** Gains in the positive colour, losses in the negative one; a 1% day is a faint tint, 4% and more the strongest. */
const dayFill = (percent: number) =>
  `color-mix(in srgb, var(${percent >= 0 ? '--positive' : '--negative'}) ${Math.round(Math.min(46, 8 + Math.abs(percent) * 9.5))}%, var(--surface))`;

export function HoldingsToday({ onOpen }: { onOpen: (pick: HeldPick) => void }) {
  const { t } = useTranslation('markets');
  const { format, value, hidden } = usePreferences();
  const { insights, insightsError } = useData();
  const model = useModel();
  // A phone opens on the list, where every holding has its name; a wide screen on the map. A choice is kept. The
  // width is the one the card opened at: resizing later doesn't swap the view under the focus.
  const [openedWide] = useState(useWide());
  const [view, setView] = useChartStyle('holdings-today', openedWide ? 'map' : 'list', ['map', 'list']);
  const [all_, setAll] = useState(false);
  const all = combinedHoldings(model.investments, model.insightsFor, model.value)
    .filter(isValued)
    .filter(h => h.symbol && h.positions > 0 && h.value > 0 && h.assetClass !== 'Cash')
    .sort((a, b) => b.value - a.value);
  // Before the holdings and the rates are read, what is held isn't known: not an empty list.
  const unknown = model.investments.length > 0 && (model.ratesPending || (!insights && !insightsError));
  const last = useLastRows('markets-held', unknown ? null : all.length, COMPACT + 2);
  // The largest ones: a move in the hundredth holding doesn't change the day.
  const held = all.slice(0, MAX_HELD);
  const items = held.map(listingOf);
  const key = JSON.stringify(items);
  const read = useRead(
    () => (items.length ? getHeldQuotes(items) : Promise.resolve(OFFLINE)),
    [key],
    () => peek<HeldQuotes>('markets/held', { items }) ?? null,
  );
  // A failed read says the prices aren't available, as an offline answer does.
  const data = unknown ? null : (read.data ?? (read.failed ? OFFLINE : null));
  if (!held.length && !unknown) return null;
  const perUnit = (code: string) => unitIn(value, code);
  const lines: Line[] = heldLines(held, data?.quotes ?? {}, perUnit, data?.byListing);
  // Priced holdings for the map, the count and the calendar: a quote rejected as another listing or unit is no price
  // for it, so the holding keeps its line in the list (saying so) but draws no move on the map.
  const rows = lines.filter((line): line is Row => line.quote !== null && line.ownQuote);
  const counted = lines.filter(line => line.cash !== null && line.now !== null);
  /** When the saved value was last read: the latest of its sources. */
  const savedOn = (h: Holding) =>
    h.sources
      .map(s => s.asOf)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  const total = counted.reduce((s, line) => s + line.cash!, 0);
  const base = counted.reduce((s, line) => s + line.now! - line.cash!, 0);
  const dayPercent = base > 0 ? (total / base) * 100 : 0;
  const open = (holding: Holding) =>
    onOpen({
      symbol: holding.symbol!,
      name: holding.name,
      kind: holding.assetClass,
      exchange: listingOf(holding).exchange,
      currency: listingOf(holding).currency,
    });
  // Biggest rise first; a holding without today's move keeps its place by value, after them.
  const move = (line: Line) => (line.usable ? line.percent : null);
  const size = (line: Line) => {
    const value = move(line);
    return value === null ? -1 : Math.abs(value);
  };
  const sorted = [...lines].sort((a, b) => (move(b) ?? -Infinity) - (move(a) ?? -Infinity));
  const shown = rows.length ? view : 'list';
  // A long list starts with the holdings that moved most, up or down, in the same order; the rest are one press away.
  const compact = !all_ && sorted.length > COMPACT + 1;
  const biggest = new Set(
    [...lines]
      // Size of the move, up or down; a holding without one today comes after every one that moved.
      .sort((a, b) => size(b) - size(a))
      .slice(0, COMPACT)
      .map(line => line.holding.key),
  );
  const listed = compact ? sorted.filter(line => biggest.has(line.holding.key)) : sorted;
  // Coins have no results or dividends; every other held listing found goes to the calendar.
  const dated = rows
    .filter(r => r.holding.assetClass !== 'Crypto')
    .map(r => ({ listing: r.quote.symbol, row: r, symbol: r.holding.symbol!, name: r.holding.name }));
  return (
    <>
      <Card
        title={t('held.title')}
        subtitle={
          data === null
            ? t('held.subtitle')
            : rows.length
              ? all.length > held.length
                ? t('held.coveredLargest', { count: rows.length, shown: held.length, total: all.length })
                : t('held.covered', { count: rows.length, total: held.length })
              : t(DEMO ? 'held.demo' : 'held.unavailable')
        }
        action={
          // A map needs today's moves; without any, the list is all there is. While they load it keeps its place.
          (data === null || rows.length > 0) && (
            <Segmented
              label={t('held.view')}
              value={view}
              options={[
                { value: 'map', label: t('held.map') },
                { value: 'list', label: t('held.list') },
              ]}
              onChange={setView}
            />
          )
        }
      >
        {data === null ? (
          // What is held is known before today's prices are: the map stands at its size, and takes its colours later.
          <div className="held-today">
            <div className="held-summary" role="status">
              <span className="muted">{t('held.checking')}</span>
              <strong className="num held-total" aria-hidden="true">
                …
              </strong>
            </div>
            {view === 'map' && unknown ? (
              <Held label={t('held.title')}>
                <HeldMap rows={[]} onOpen={() => {}} />
              </Held>
            ) : view === 'map' ? (
              <HeldMap
                rows={lines.map(line => ({ holding: line.holding, percent: null }))}
                onOpen={r => open(r.holding)}
              />
            ) : (
              <Held label={t('held.title')}>
                <ol className="held-list">
                  {Array.from({ length: unknown ? (last > COMPACT + 1 ? COMPACT : last) : listed.length }, (_, i) => (
                    <li key={i}>
                      <span className="held-row">
                        <span className="held-name">
                          <strong>…</strong>
                          <small>…</small>
                        </span>
                        <span className="held-line" />
                        <span className="held-figures">
                          <strong>…</strong>
                          <small className="held-move">…</small>
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                {(unknown ? last : sorted.length) > COMPACT + 1 && <span className="text-button held-more">…</span>}
              </Held>
            )}
          </div>
        ) : (
          <div className="held-today">
            {!rows.length && !DEMO && <p className="muted">{data.online ? t('held.noPrices') : t('held.offline')}</p>}
            {rows.length > 0 && (
              <div className="held-summary">
                <span className="muted">
                  {t('held.estimate')} <InfoTip label={t('held.title')}>{t('held.estimateNote')}</InfoTip>
                </span>
                <strong className={`num held-total market-change ${counted.length ? tone(dayPercent) : 'flat'}`}>
                  {counted.length ? format(total, undefined, { sign: true }) : '—'}
                </strong>
                {/* Your holdings' combined move gives their mix away, so hidden amounts hide it too. */}
                {base > 0 && (
                  <span className={`market-change ${tone(dayPercent)}`}>
                    {hidden ? '••••' : percentText(dayPercent)}
                  </span>
                )}
                {counted.length < rows.length && (
                  <small className="muted">{t('held.from', { count: counted.length })}</small>
                )}
              </div>
            )}
            {shown === 'map' ? (
              <HeldMap rows={rows} onOpen={r => open(r.holding)} />
            ) : (
              <ol className="held-list" id="held-list">
                {listed.map(line => (
                  <li key={line.holding.key}>
                    <button className="held-row" onClick={() => open(line.holding)}>
                      <span className="held-name">
                        <strong>{line.holding.symbol}</strong>
                        <small className="muted">{line.holding.name}</small>
                      </span>
                      <span className={`held-line ${move(line) === null ? 'flat' : tone(move(line)!)}`}>
                        {line.quote && (
                          <Sparkline
                            values={line.quote.closes}
                            fit
                            baseline={line.quote.previous}
                            color="currentColor"
                            label={t('overview.line', { name: line.holding.name })}
                          />
                        )}
                      </span>
                      <span className="held-figures">
                        <strong className="num">
                          {line.now !== null
                            ? format(line.now)
                            : line.holding.value !== null && Number.isFinite(line.holding.value)
                              ? format(line.holding.value)
                              : '—'}
                        </strong>
                        {line.now === null && (
                          <small className="muted">
                            {savedOn(line.holding)
                              ? t('held.savedOn', { date: shortDate(savedOn(line.holding)!) })
                              : t('held.saved')}
                          </small>
                        )}
                        {/* Today's price would put it far from what its source says: likely another listing or unit. */}
                        {line.mismatch && <small className="muted">{t('held.mismatch')}</small>}
                        <small className="held-move">
                          {move(line) === null ? (
                            '—'
                          ) : (
                            <span className={`market-change ${tone(move(line)!)}`}>{percentText(move(line)!)}</span>
                          )}{' '}
                          <span className="num muted">
                            {line.cash === null ? '—' : format(line.cash, undefined, { sign: true })}
                          </span>
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {shown === 'list' && sorted.length > COMPACT + 1 && (
              <button
                type="button"
                className="text-button held-more"
                aria-expanded={!compact}
                aria-controls="held-list"
                onClick={() => setAll(!all_)}
              >
                {compact ? t('held.showAll', { count: sorted.length }) : t('held.showFewer')}
              </button>
            )}
          </div>
        )}
      </Card>
      <HeldCalendar
        reading={data === null && (unknown || held.some(h => h.assetClass !== 'Crypto'))}
        listings={dated.map(({ listing, symbol, name }) => ({ listing, symbol, name }))}
        onOpen={listing => {
          const found = dated.find(d => d.listing === listing);
          if (found) open(found.row.holding);
        }}
      />
    </>
  );
}

const tone = (percent: number) => (Math.abs(percent) < 0.005 ? 'flat' : percent > 0 ? 'up' : 'down');

/** A tile's holding and today's move; null while prices are on their way. */
type Tile = { holding: Holding; percent: number | null };

/** The holdings as tiles: area by what each is worth, tint by how it moved today. */
function HeldMap({ rows, onOpen }: { rows: Tile[]; onOpen: (r: Tile) => void }) {
  const { t } = useTranslation('markets');
  const { scale } = useTextSize();
  const { hidden } = usePreferences();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!wrap.current) return;
    // Measured before the first paint, so the map opens at its own height.
    setWidth(Math.floor(wrap.current.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  const w = Math.max(240, width || 320);
  const moved = (r: Tile) => (r.percent === null ? '…' : percentText(r.percent));
  const h = Math.round(Math.min(300, Math.max(200, w * 0.36)));
  const rects = treemapLayout(
    // Only valued holdings are listed here. Hidden amounts draw equal tiles, so their sizes give no mix away.
    rows.map(r => ({ key: r.holding.key, value: hidden ? 1 : (r.holding.value ?? 0) })),
    w,
    h,
  );
  return (
    <div className="held-map" ref={wrap} style={{ height: h }} role="group" aria-label={t('held.mapLabel')}>
      {rects.map(rect => {
        const r = rows.find(x => x.holding.key === rect.key)!;
        // A label only where both lines fit at the text size on screen; a smaller tile keeps its name in the tooltip.
        const roomy = rect.w >= 64 * scale && rect.h >= 52 * scale;
        // Too small for both lines but wide enough for the symbol: the symbol alone, so no pressable tile is blank.
        const named = !roomy && rect.w >= ((r.holding.symbol ?? '').length * 8 + 12) * scale && rect.h >= 28 * scale;
        const style = {
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          background: r.percent === null ? 'var(--surface-2)' : dayFill(r.percent),
        };
        // Too small to tap: a shape only, left out for screen readers; the list view has every holding.
        if (rect.w < 24 || rect.h < 24) {
          return (
            <span
              key={rect.key}
              className="held-tile small"
              style={style}
              title={`${r.holding.name}: ${moved(r)}`}
              aria-hidden="true"
            />
          );
        }
        return (
          <button
            key={rect.key}
            className="held-tile"
            style={style}
            title={`${r.holding.name}: ${moved(r)}`}
            aria-label={roomy ? undefined : `${r.holding.symbol} ${moved(r)}, ${r.holding.name}`}
            onClick={() => onOpen(r)}
          >
            {named && (
              <strong className="held-tile-symbol" aria-hidden="true">
                {r.holding.symbol}
              </strong>
            )}
            {roomy && (
              <>
                <strong>{r.holding.symbol}</strong>
                <span className="num">{moved(r)}</span>
                <span className="sr-only">, {r.holding.name}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
