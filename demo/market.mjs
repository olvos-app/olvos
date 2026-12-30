// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The demo's own price service: made-up prices for the sample's listings, answered in the shape the server reads, so
// Markets works without asking anyone. No headlines, financials or analysts: nothing is invented about a company.
import { PORTFOLIOS } from '../shared/app/seed.mjs';
import { addDays, DAY } from '../shared/core/period.mjs';

const HOUR = 3600;
const YEARS = 10;
/** What the page calls the maker of these facts, instead of the real service. */
export const SOURCE = 'Sample data';

const listing = (symbol, name, type, price, wobble, more = {}) => [
  symbol,
  { symbol, name, type, price, wobble, currency: 'USD', ...more },
];
const TYPES = { Stock: 'EQUITY', ETF: 'ETF', Crypto: 'CRYPTOCURRENCY' };
/** Per unit and quarter, for the holdings the sample is paid by. */
const DIVIDENDS = { VOO: 1.7, AAPL: 0.25, MSFT: 0.8, KO: 0.5 };

/** Today's price of what the sample sold. */
const SINCE_SOLD = { TSLA: 289.4, META: 396.2, NFLX: 571.8, AMD: 158.3, DIS: 96.7 };

/** Everything quoted: what the sample holds at the price it values it at, what it sold, and the market overview. */
const LISTINGS = new Map([
  ...Object.values(PORTFOLIOS).flatMap(portfolio =>
    portfolio.positions.map(([symbol, name, assetClass, , paid, price], i) => {
      // The sample's holdings were bought this many days ago (shared/app/seed.mjs), at this price.
      const dealt = { days: 300 - i * 37, price: paid };
      return assetClass === 'Crypto'
        ? listing(`${symbol}-USD`, name, TYPES.Crypto, price, 0.024, { dealt })
        : listing(symbol, name, TYPES[assetClass], price, assetClass === 'ETF' ? 0.008 : 0.015, {
            dealt,
            dividend: DIVIDENDS[symbol],
          });
    }),
  ),
  // What the sample sold, by way of the price it was sold at.
  ...Object.values(PORTFOLIOS).flatMap(portfolio =>
    portfolio.trades.map(([symbol, name, days, quantity, invested, gain]) =>
      listing(symbol, name, TYPES.Stock, SINCE_SOLD[symbol], 0.018, {
        dealt: { days, price: (invested + gain) / quantity },
      }),
    ),
  ),
  // What Investments compares with.
  listing('URTH', 'MSCI World', 'ETF', 158.4, 0.007),
  listing('VWRA', 'FTSE All-World', 'ETF', 141.7, 0.007),
  listing('SPY', 'S&P 500', 'ETF', 609.5, 0.008),
  listing('QQQ', 'Nasdaq 100', 'ETF', 521.3, 0.011),
  listing('XRP-USD', 'XRP', 'CRYPTOCURRENCY', 2.3, 0.026),
  listing('^GSPC', 'S&P 500', 'INDEX', 6120, 0.008),
  listing('^IXIC', 'Nasdaq Composite', 'INDEX', 19850, 0.011),
  listing('^DJI', 'Dow Jones', 'INDEX', 43900, 0.007),
  listing('^STOXX50E', 'Euro Stoxx 50', 'INDEX', 5080, 0.009, { currency: 'EUR' }),
  listing('^GDAXI', 'DAX', 'INDEX', 20400, 0.009, { currency: 'EUR' }),
  listing('^FTSE', 'FTSE 100', 'INDEX', 8460, 0.007, { currency: 'GBP' }),
  listing('^N225', 'Nikkei 225', 'INDEX', 39300, 0.011, { currency: 'JPY' }),
  listing('^HSI', 'Hang Seng', 'INDEX', 20100, 0.012, { currency: 'HKD' }),
  listing('GC=F', 'Gold', 'FUTURE', 2710, 0.008),
  listing('SI=F', 'Silver', 'FUTURE', 31.4, 0.015),
  listing('PL=F', 'Platinum', 'FUTURE', 985, 0.013),
  listing('HG=F', 'Copper', 'FUTURE', 4.3, 0.012),
  listing('CL=F', 'WTI crude oil', 'FUTURE', 71.8, 0.018),
  listing('BZ=F', 'Brent crude oil', 'FUTURE', 75.4, 0.018),
  listing('NG=F', 'Natural gas', 'FUTURE', 3.2, 0.028),
  listing('EURUSD=X', 'EUR/USD', 'CURRENCY', 1.0842, 0.004),
  listing('GBPUSD=X', 'GBP/USD', 'CURRENCY', 1.2715, 0.004),
  listing('EURGBP=X', 'EUR/GBP', 'CURRENCY', 0.8527, 0.003, { currency: 'GBP' }),
  listing('JPY=X', 'USD/JPY', 'CURRENCY', 151.3, 0.005, { currency: 'JPY' }),
  listing('CHF=X', 'USD/CHF', 'CURRENCY', 0.8814, 0.004, { currency: 'CHF' }),
  listing('^TNX', 'US 10-year yield', 'INDEX', 4.31, 0.01),
]);

/** The same number from 0 to 1 for the same words, spread evenly. */
function chance(words) {
  let hash = 2166136261;
  for (const letter of words) hash = Math.imul(hash ^ letter.codePointAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}
const around = words => (chance(`${words}a`) + chance(`${words}b`) + chance(`${words}c`) - 1.5) * 2;

const alwaysOpen = item => item.type === 'CRYPTOCURRENCY';
const offsetOf = item => (alwaysOpen(item) ? 0 : -5 * HOUR);
const weekend = day => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
/** When a day's trading starts and ends, in seconds. */
const hours = (item, day) => {
  const start = Date.parse(`${day}T${alwaysOpen(item) ? '00:00' : '14:30'}:00Z`) / 1000;
  return { day, start, end: start + (alwaysOpen(item) ? 24 : 6.5) * HOUR };
};

/** The latest session that has started, and how far into it `now` is. */
function latestSession(item, now) {
  const seconds = Math.floor(now.getTime() / 1000);
  let day = new Date((seconds + offsetOf(item)) * 1000).toISOString().slice(0, 10);
  // A few minutes in, so the day's line has something to draw.
  while ((!alwaysOpen(item) && weekend(day)) || hours(item, day).start + HOUR / 2 > seconds) day = addDays(day, -1);
  const session = hours(item, day);
  return { ...session, last: Math.min(seconds, session.end) };
}

/** Ten years of days, oldest first, wandering up to today's price by way of the one the sample bought or sold at. */
function daily(item, session) {
  const ages = [];
  for (let age = 0, day = session.day; age < YEARS * 366; age++, day = addDays(day, -1)) {
    if (alwaysOpen(item) || !weekend(day)) ages.push({ age, day });
  }
  // The close before each day, as a share of today's price.
  let level = 1;
  const wandering = ages.map(({ age, day }) => {
    level /= 1 + 0.0003 + item.wobble * around(item.symbol + day);
    return { age: age + 1, day, before: level };
  });
  const { days: since, price: paid } = item.dealt ?? {};
  const then = since && wandering.find(row => row.age >= since);
  const lean = then ? Math.log(paid / item.price / then.before) / then.age : 0;
  let close = item.price;
  const days = wandering.map(({ age, day, before: share }) => {
    const open = item.price * share * Math.exp(lean * Math.min(age, then?.age ?? 0));
    const reach = item.wobble * chance(`${item.symbol}${day}r`) * 0.6;
    const bar = {
      day,
      open,
      close,
      high: Math.max(open, close) * (1 + reach),
      low: Math.min(open, close) * (1 - reach),
    };
    close = open;
    return bar;
  });
  return days.reverse();
}

/** One session drawn every `step` seconds, from the close before it to its own. */
function within(item, day, session, step) {
  const { start, end, last = end } = session;
  const bars = [];
  for (let at = start; at <= last; at += step) {
    const along = (at - start) / Math.max(1, last - start);
    const stray = around(`${item.symbol}${day.day}${at}`) * item.wobble * 0.18 * Math.sin(Math.PI * along);
    bars.push({ at, close: (day.open + (day.close - day.open) * along) * (1 + stray) });
  }
  bars[bars.length - 1].close = day.close;
  return bars.map((bar, i) => {
    const open = bars[i - 1]?.close ?? day.open;
    return { ...bar, open, high: Math.max(open, bar.close), low: Math.min(open, bar.close) };
  });
}

const MONTHS = { '1mo': 1, '6mo': 6, '1y': 12, '5y': 60, max: YEARS * 12 };
/** The first day of a range, a few days early so it always reaches back far enough. */
function firstDay(range, today) {
  if (range === 'ytd') return `${today.slice(0, 4)}-01-01`;
  return addDays(today, -Math.ceil((MONTHS[range] ?? 12) * 30.5));
}
/** Days joined into weeks or months, each dated by its first. */
function joined(days, interval) {
  if (interval === '1d') return days;
  const groups = new Map();
  for (const day of days) {
    const key = interval === '1mo' ? day.day.slice(0, 7) : Math.floor((Date.parse(day.day) / DAY + 3) / 7);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...day });
    } else {
      group.close = day.close;
      group.high = Math.max(group.high, day.high);
      group.low = Math.min(group.low, day.low);
    }
  }
  return [...groups.values()];
}

/** Every 91 days, on a weekday, at a time of the quarter that is the listing's own. */
function quarterly(symbol, what, from, to) {
  const days = [];
  const start = Math.floor(chance(symbol + what) * 91);
  const first = Math.ceil((Date.parse(from) / DAY - start) / 91) * 91 + start;
  for (let n = first; n * DAY <= Date.parse(to); n += 91) {
    let day = new Date(n * DAY).toISOString().slice(0, 10);
    while (weekend(day)) day = addDays(day, 1);
    days.push(day);
  }
  return days;
}
const noon = day => Date.parse(`${day}T17:00:00Z`) / 1000;

function chart(item, { range, interval, since }, now) {
  const session = latestSession(item, now);
  const days = daily(item, session);
  const from = since ?? firstDay(range, session.day);
  let bars;
  let before;
  if (interval.endsWith('m')) {
    const shown = days.slice(range === '1d' ? -1 : -5);
    before = shown[0].open;
    bars = shown.flatMap(day =>
      within(item, day, day.day === session.day ? session : hours(item, day.day), parseInt(interval, 10) * 60),
    );
  } else {
    const shown = days.filter(day => day.day >= from);
    before = shown[0].open;
    bars = joined(shown, interval).map(day => ({ ...day, at: hours(item, day.day).start }));
  }
  const year = days.filter(day => day.day >= addDays(session.day, -365));
  const paid = item.dividend ? quarterly(item.symbol, 'ex', from, session.day) : [];
  const of = part => bars.map(bar => bar[part]);
  return {
    meta: {
      symbol: item.symbol,
      longName: item.name,
      instrumentType: item.type,
      currency: item.currency,
      gmtoffset: offsetOf(item),
      dataGranularity: interval,
      regularMarketPrice: item.price,
      regularMarketTime: session.last,
      chartPreviousClose: before,
      fiftyTwoWeekHigh: Math.max(...year.map(day => day.high)),
      fiftyTwoWeekLow: Math.min(...year.map(day => day.low)),
      currentTradingPeriod: { regular: { start: session.start, end: session.end } },
    },
    timestamp: of('at'),
    events: { dividends: Object.fromEntries(paid.map(day => [day, { date: noon(day), amount: item.dividend }])) },
    indicators: { quote: [{ open: of('open'), high: of('high'), low: of('low'), close: of('close') }] },
  };
}

/** What a listing is and the sample's dates for it; its figures stay unknown. */
function facts(item, now) {
  const { regularMarketTime, fiftyTwoWeekHigh, fiftyTwoWeekLow } = chart(
    item,
    { range: '1y', interval: '1d' },
    now,
  ).meta;
  const today = now.toISOString().slice(0, 10);
  const next = what => quarterly(item.symbol, what, today, addDays(today, 100))[0];
  const calendarEvents = {};
  if (item.type === 'EQUITY') calendarEvents.earnings = { earningsDate: [noon(next('results'))] };
  if (item.dividend) {
    calendarEvents.exDividendDate = noon(next('ex'));
    calendarEvents.dividendDate = noon(next('paid'));
  }
  return {
    price: { symbol: item.symbol, currency: item.currency, quoteType: item.type, regularMarketTime },
    summaryDetail: { fiftyTwoWeekHigh, fiftyTwoWeekLow },
    calendarEvents,
  };
}

function search(params) {
  const asked = (params.get('q') ?? '').toLowerCase();
  const found = [...LISTINGS.values()].filter(
    item => item.symbol.toLowerCase().startsWith(asked) || item.name.toLowerCase().includes(asked),
  );
  return {
    quotes: found.map(item => ({ symbol: item.symbol, longname: item.name, quoteType: item.type })),
    news: [],
  };
}

/** Stands in for `fetch` wherever the server asks the price service. */
export async function marketFetch(address, _options, now = new Date()) {
  const { pathname, searchParams } = new URL(address);
  const start = Number(searchParams.get('period1'));
  const wanted = {
    range: searchParams.get('range') ?? '1y',
    interval: searchParams.get('interval') ?? '1d',
    since: start ? new Date(start * 1000).toISOString().slice(0, 10) : null,
  };
  const item = LISTINGS.get(decodeURIComponent(pathname.split('/').pop()));
  const reply = body => new Response(JSON.stringify(body));
  if (pathname.endsWith('/finance/search')) return reply(search(searchParams));
  if (pathname.endsWith('/finance/spark')) {
    const asked = (searchParams.get('symbols') ?? '').split(',').filter(symbol => LISTINGS.has(symbol));
    const result = asked.map(symbol => ({
      symbol,
      response: [chart(LISTINGS.get(symbol), wanted, now)],
    }));
    return reply({ spark: { result } });
  }
  if (pathname.includes('/finance/timeseries/')) return reply({ timeseries: { result: [] } });
  if (pathname.includes('/recommendationsbysymbol/')) {
    return reply({ finance: { result: [{ recommendedSymbols: [] }] } });
  }
  if (item && pathname.includes('/finance/chart/')) {
    return reply({ chart: { result: [chart(item, wanted, now)] } });
  }
  if (item && pathname.includes('/quoteSummary/')) return reply({ quoteSummary: { result: [facts(item, now)] } });
  return new Response('', { status: 404 });
}
