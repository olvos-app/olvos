// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reads the market data service's answers and the exchanges' lists into this app's own shapes: pure, asks nobody.
import { MINOR_QUOTES } from '../../shared/core/currency.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { isIsin } from '../../shared/core/identifiers.mjs';
import { addDays, addMonthsClamped, DAY } from '../../shared/core/period.mjs';
import { validCandle } from '../../shared/markets/chart.mjs';

export const SPARK_BATCH = 20; // symbols per request to the service
/** The reported lines asked for, per period: what the business sold, kept and had left in cash. */
export const LINES = { revenue: 'TotalRevenue', netIncome: 'NetIncome', freeCashFlow: 'FreeCashFlow' };
/** Yahoo's kinds of asset, in the app's asset classes. Others (options, warrants) aren't offered. */
export const KINDS = {
  EQUITY: 'Stock',
  ETF: 'ETF',
  MUTUALFUND: 'Fund',
  BOND: 'Bond',
  CRYPTOCURRENCY: 'Crypto',
  INDEX: 'Index',
  FUTURE: 'Future',
  CURRENCY: 'Forex',
};
/** Ranges within the trading day or week: points carry their time, and the prices are kept minutes, not an hour. */
export const INTRADAY = new Set(['1d', '5d']);
export const SYMBOL = /^[A-Z0-9^][A-Z0-9.\-=^]{0,23}$/;
const US_EXCHANGES = { N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe BZX', V: 'IEX' };
const XETRA_KINDS = { CS: 'Stock', ETF: 'ETF', ETN: 'ETF', ETC: 'Commodity' };
const decimal = n => Number(n.toPrecision(10));
export const clean = text =>
  String(text ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A search response → assets this app can show, or null when the response isn't a search result. */
export function normalizeSearch(body) {
  if (!Array.isArray(body?.quotes)) return null;
  return body.quotes
    .map(q => ({
      symbol: String(q?.symbol ?? '').toUpperCase(),
      name: clean(q?.longname || q?.shortname).slice(0, 120),
      kind: KINDS[q?.quoteType],
      exchange: clean(q?.exchDisp || q?.exchange).slice(0, 40) || null,
    }))
    .filter(a => SYMBOL.test(a.symbol) && a.name && a.kind);
}

/** A chart response → the latest price, the day's change and the closes, or null. Pence become pounds. */
export function normalizeChart(body, range = null) {
  const result = body?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.symbol !== 'string' || typeof meta.currency !== 'string') return null;
  const [currency, divisor] = MINOR_QUOTES[meta.currency] ?? [meta.currency, 1];
  if (!Object.hasOwn(currencies, currency)) return null;
  const price = Number(meta.regularMarketPrice) / divisor;
  if (!Number.isFinite(price) || price <= 0) return null;
  const offset = Number(meta.gmtoffset) || 0;
  const quote = result.indicators?.quote?.[0] ?? {};
  const closes = quote.close ?? [];
  // Bars shorter than a day (5m, 30m, 1h) keep the exchange's local time of day as well as the date.
  const intraday = /^\d+[mh]$/.test(String(meta.dataGranularity ?? ''));
  const stamps = result.timestamp ?? [];
  const dayOf = stamp => new Date((stamp + offset) * 1000).toISOString().slice(0, 10);
  // The service gives the latest session's daily bar without a close for a while, and that session's price apart.
  // When both are for the same day, the price is that day's close: otherwise every daily chart ends a day early.
  // A missing time is no time: Number(null) would read as the first second of 1970.
  const marketTime = meta.regularMarketTime == null ? NaN : Number(meta.regularMarketTime);
  const timed = Number.isFinite(marketTime) && marketTime > 0;
  const last = stamps.length - 1;
  const latestIsOpen =
    !intraday && last >= 0 && closes[last] == null && timed && dayOf(marketTime) === dayOf(stamps[last]);
  const points = stamps
    .map((stamp, i) => ({
      date: dayOf(stamp),
      time: intraday ? new Date((stamp + offset) * 1000).toISOString().slice(11, 16) : undefined,
      close: latestIsOpen && i === last ? Number(meta.regularMarketPrice) : closes[i],
      open: quote.open?.[i],
      high: quote.high?.[i],
      low: quote.low?.[i],
      // A latest session filled in from the live price has only the volume traded so far: none is kept for it.
      volume: latestIsOpen && i === last ? undefined : quote.volume?.[i],
    }))
    .filter(p => typeof p.close === 'number' && Number.isFinite(p.close) && p.close > 0)
    .map(p => ({
      date: p.date,
      ...(p.time ? { time: p.time } : {}),
      close: decimal(p.close / divisor),
      ...(validCandle(p)
        ? { open: decimal(p.open / divisor), high: decimal(p.high / divisor), low: decimal(p.low / divisor) }
        : {}),
      // Units traded that session, when the service reports it (not for every kind of listing).
      ...(Number.isFinite(p.volume) && p.volume >= 0 ? { volume: Math.round(p.volume) } : {}),
    }));
  // Dividends paid in the range, per unit in the quote's currency; the service dates them by the ex date.
  const dividends = Object.values(result.events?.dividends ?? {})
    .flatMap(event => {
      const amount = Number(event?.amount) / divisor;
      const stamp = Number(event?.date);
      return Number.isFinite(amount) && amount > 0 && amount <= 1e6 && Number.isFinite(stamp) && stamp > 0
        ? [{ date: new Date((stamp + offset) * 1000).toISOString().slice(0, 10), amount: decimal(amount) }]
        : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-400);
  const regular = meta.currentTradingPeriod?.regular;
  const sessionStart = Number(regular?.start);
  const sessionEnd = Number(regular?.end);
  const session =
    Number.isFinite(sessionStart) && Number.isFinite(sessionEnd) && sessionStart > 0 && sessionEnd >= sessionStart
      ? {
          day: dayOf(sessionStart),
          starts: new Date(sessionStart * 1000).toISOString(),
          ends: new Date(sessionEnd * 1000).toISOString(),
        }
      : null;
  const dayNow = timed ? dayOf(marketTime) : (points.at(-1)?.date ?? null);
  const previous = Number(meta.chartPreviousClose ?? meta.previousClose) / divisor;
  const high = Number(meta.fiftyTwoWeekHigh) / divisor;
  const low = Number(meta.fiftyTwoWeekLow) / divisor;
  const positive = n => Number.isFinite(n) && n > 0;
  return {
    symbol: meta.symbol.toUpperCase(),
    name: clean(meta.longName || meta.shortName).slice(0, 120) || null,
    exchange: clean(meta.fullExchangeName || meta.exchangeName).slice(0, 40) || null,
    kind: KINDS[meta.instrumentType] ?? null,
    currency,
    price: decimal(price),
    // Before the first close of the range: what the change over the chart is measured from.
    start: positive(previous) ? decimal(previous) : (points[0]?.close ?? null),
    yearHigh: positive(high) ? decimal(high) : null,
    yearLow: positive(low) ? decimal(low) : null,
    at: timed ? new Date(marketTime * 1000).toISOString() : null,
    // The price's day where it trades, which a reader in another time zone would otherwise see as another day.
    date: timed ? dayOf(marketTime) : null,
    baseline: range
      ? baselineOf({
          range,
          points,
          session,
          meta,
          divisor,
          today: dayNow,
          opens: stamps.length ? dayOf(stamps[0]) : null,
        })
      : null,
    // How often the service says a bar was drawn, for naming one of them.
    interval: typeof meta.dataGranularity === 'string' ? meta.dataGranularity : null,
    // The trading session the service counts as current: its exchange-local day, and when it ends.
    session,
    points,
    dividends,
  };
}

/**
 * What a chart's change is measured from, stated rather than left to be worked out: the close `before` the day of the
 * first bar, where the service reports it, or the `first` price drawn. `whole`: the bars go back as far as the range.
 * The close before is the one before the range the service sent (`opens`, its first day): it is the first bar's only
 * when that day's bars are there, not left out for want of a price.
 */
function baselineOf({ range, points, session, meta, divisor, today, opens }) {
  const first = points[0];
  if (!first) return null;
  const whole = fillsRange(
    range,
    points.map(p => p.date),
    today ?? first.date,
  );
  const usable = n => Number.isFinite(n) && n > 0;
  if (INTRADAY.has(range) && opens === first.date) {
    const reported = Number(meta.chartPreviousClose ?? NaN) / divisor;
    // `previousClose` is the one before the current session: the same day's chart may use it, no other.
    const oneDay = range === '1d' && session?.day === first.date && points.at(-1).date === first.date;
    const close = usable(reported) ? reported : oneDay ? Number(meta.previousClose ?? NaN) / divisor : NaN;
    if (usable(close)) return { kind: 'before', date: first.date, price: decimal(close), whole };
  }
  return { kind: 'first', date: first.date, time: first.time ?? null, price: first.close, whole };
}

const RANGE_MONTHS = { '1m': 1, '6m': 6, '1y': 12, '5y': 60, daily5y: 60 };
/** Days a range may start late and still be whole: weekends, holidays and weekly bars. */
export const RANGE_SLACK = 10;
/** The first day a range ending `today` asks for. */
const rangeStart = (range, today) =>
  range === 'max'
    ? '0000-01-01'
    : range === '1d'
      ? today
      : range === '5d'
        ? addDays(today, -6)
        : range === 'ytd'
          ? `${today.slice(0, 4)}-01-01`
          : addMonthsClamped(today, -(RANGE_MONTHS[range] ?? 0));
/** How many days of a range ending `today` bars cover, from the first to the last within it. */
export function covered(range, points, today) {
  if (points.length < 2) return 0;
  const from = Math.max(Date.parse(points[0].date), Date.parse(rangeStart(range, today)));
  const to = Math.min(Date.parse(points.at(-1).date), Date.parse(today));
  return Math.max(0, (to - from) / DAY);
}

/** Whether bars on `dates` (sorted YYYY-MM-DD) cover a range ending `today`: from its start, with no long gap. */
export function fillsRange(range, dates, today) {
  if (range === '1d' || range === 'max') return true;
  const first = dates[0];
  if (!first) return false;
  // Five sessions, each with bars: reaching back four days at the least, more over a weekend.
  if (range === '5d') return new Set(dates).size >= 5 && first <= addDays(today, -4);
  const start = rangeStart(range, today);
  return (
    first <= addDays(start, RANGE_SLACK) && dates.every((date, i) => !i || date <= addDays(dates[i - 1], RANGE_SLACK))
  );
}

/** A batch of today's quotes → per symbol: price, previous close and the day's closes; chart checks apply to each. */
export function normalizeSpark(body) {
  const results = body?.spark?.result;
  if (!Array.isArray(results)) return null;
  const quotes = {};
  for (const entry of results.slice(0, SPARK_BATCH)) {
    const response = Array.isArray(entry?.response) ? entry.response[0] : null;
    const chart = response && normalizeChart({ chart: { result: [response] } });
    if (!chart || chart.symbol !== String(entry.symbol ?? '').toUpperCase()) continue;
    // The day's move is measured only from the close the service reports for the session before; never from the
    // day's first price, which would make up a move.
    const divisor = MINOR_QUOTES[response.meta.currency]?.[1] ?? 1;
    const reported = response.meta.chartPreviousClose ?? response.meta.previousClose;
    const previous = reported == null ? NaN : Number(reported) / divisor;
    quotes[chart.symbol] = {
      symbol: chart.symbol,
      name: chart.name,
      kind: chart.kind,
      currency: chart.currency,
      price: chart.price,
      previous: Number.isFinite(previous) && previous > 0 ? decimal(previous) : null,
      at: chart.at,
      date: chart.date,
      session: chart.session,
      closes: chart.points.map(point => point.close).slice(-200),
    };
  }
  return quotes;
}

/**
 * Reported financials → yearly and quarterly revenue, net income and free cash flow, oldest first, in the reported
 * currency. A period without any known line, or with mixed currencies, is left out.
 */
export function normalizeFinancials(body) {
  const results = body?.timeseries?.result;
  if (!Array.isArray(results)) return null;
  const periods = { annual: new Map(), quarterly: new Map() };
  let currency = null;
  for (const result of results.slice(0, 20)) {
    const type = Array.isArray(result?.meta?.type) ? result.meta.type[0] : null;
    const match = typeof type === 'string' && type.match(/^(annual|quarterly)([A-Za-z]+)$/);
    const line = match && Object.entries(LINES).find(([, name]) => name === match[2])?.[0];
    if (!line || !Array.isArray(result[type])) continue;
    for (const row of result[type].slice(-12)) {
      const date = typeof row?.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.asOfDate) ? row.asOfDate : null;
      const raw = row?.reportedValue?.raw;
      const code = row?.currencyCode;
      if (!date || typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 1e15) continue;
      if (!Object.hasOwn(currencies, code) || (currency && code !== currency)) continue;
      currency = code;
      const map = periods[match[1]];
      map.set(date, { ...(map.get(date) ?? { date }), [line]: raw });
    }
  }
  const rows = map => [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-8);
  const annual = rows(periods.annual);
  const quarterly = rows(periods.quarterly);
  return annual.length || quarterly.length ? { currency, annual, quarterly } : null;
}

/** Whether an address is a story's picture on the price service's own image host: the only pictures this server fetches for news. */
export function newsPicture(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' && !url.username && !url.password && !url.port && /(^|\.)yimg\.com$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/** Headlines about a listing → title, publisher, https link and time; only items the service ties to the symbol. */
export function normalizeNews(body, symbol) {
  if (!Array.isArray(body?.news)) return null;
  return body.news
    .filter(
      item => !Array.isArray(item?.relatedTickers) || item.relatedTickers.some(t => String(t).toUpperCase() === symbol),
    )
    .flatMap(item => {
      const title = clean(item?.title).slice(0, 240);
      const publisher = clean(item?.publisher).slice(0, 80) || null;
      const stamp = Number(item?.providerPublishTime);
      let link;
      try {
        const url = new URL(item?.link);
        link = url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
      } catch {
        link = null;
      }
      // The story's own small picture, when the service gives one from its own image host.
      const sizes = Array.isArray(item?.thumbnail?.resolutions) ? item.thumbnail.resolutions : [];
      const small = sizes
        .filter(size => typeof size?.url === 'string' && Number(size.width) >= 100)
        .sort((a, b) => Number(a.width) - Number(b.width))[0];
      const image = small && newsPicture(small.url) ? small.url.slice(0, 600) : null;
      return title && link && Number.isFinite(stamp) && stamp > 0
        ? [{ title, publisher, link, at: new Date(stamp * 1000).toISOString(), ...(image ? { image } : {}) }]
        : [];
    })
    .slice(0, 8);
}

/** Listings people also look at, by the service's own measure; the symbols only. */
export function normalizeSimilar(body, symbol) {
  const result = body?.finance?.result?.[0];
  if (!Array.isArray(result?.recommendedSymbols)) return null;
  return [...new Set(result.recommendedSymbols.map(r => String(r?.symbol ?? '').toUpperCase()))]
    .filter(s => SYMBOL.test(s) && s !== symbol)
    .slice(0, 6);
}

/** Nasdaq Trader's pipe-separated symbol directories → assets in the price service's symbols (BRK.B is BRK-B). */
export function parseUsList(text, exchange = null) {
  const lines = String(text).split(/\r?\n/);
  const head = lines[0]?.split('|') ?? [];
  const col = name => head.indexOf(name);
  const symbolCol = col('Symbol') >= 0 ? col('Symbol') : col('ACT Symbol');
  if (symbolCol < 0 || col('Security Name') < 0) return [];
  return lines
    .slice(1)
    .map(line => line.split('|'))
    .filter(f => f.length === head.length && f[col('Test Issue')] !== 'Y')
    .map(f => ({
      symbol: f[symbolCol].trim().replace(/\./g, '-'),
      name: clean(f[col('Security Name')])
        .replace(/ - (Common Stock|Ordinary Shares|Class [A-Z] Common Stock)$/, '')
        .slice(0, 120),
      kind: f[col('ETF')] === 'Y' ? 'ETF' : 'Stock',
      exchange: exchange ?? US_EXCHANGES[f[col('Exchange')]] ?? null,
      currency: 'USD',
    }))
    .filter(a => /^[A-Z][A-Z0-9-]{0,9}$/.test(a.symbol) && a.name);
}

/** Deutsche Börse's daily Xetra list (semicolon-separated) → active shares and ETPs as XETRA listings (XEON.DE). */
export function parseXetraList(text) {
  const rows = String(text)
    .split(/\r?\n/)
    .map(line => line.split(';'));
  const header = rows.findIndex(r => r.includes('Mnemonic') && r.includes('ISIN'));
  if (header < 0) return [];
  const col = name => rows[header].indexOf(name);
  const [name, isin, mnemonic, type, currency, status] = [
    'Instrument',
    'ISIN',
    'Mnemonic',
    'Instrument Type',
    'Currency',
    'Instrument Status',
  ].map(col);
  return rows
    .slice(header + 1)
    .filter(
      r =>
        r.length > Math.max(name, isin, mnemonic, type) &&
        (status < 0 || r[status] === 'Active') &&
        XETRA_KINDS[r[type]],
    )
    .map(r => ({
      symbol: `${r[mnemonic].trim().toUpperCase()}.DE`,
      name: clean(r[name]).slice(0, 120),
      kind: XETRA_KINDS[r[type]],
      exchange: 'XETRA',
      currency: currency >= 0 && Object.hasOwn(currencies, r[currency]) ? r[currency] : 'EUR',
      isin: isIsin(r[isin]) ? r[isin] : null,
    }))
    .filter(a => SYMBOL.test(a.symbol) && a.name);
}
