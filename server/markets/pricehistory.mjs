// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Daily closing prices per listing, filled in the background so no page waits on them. Re-fetchable, so they stay out
// of backups; one failure ends a run and keeps what's saved.
import { MINOR_QUOTES } from '../../shared/core/currency.mjs';
import { currencies, dateValid } from '../../shared/core/domain.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { splitRatio } from '../../shared/investments/splits.mjs';
import { readText } from '../lib/http.mjs';
import { BROWSER_UA } from '../operations/useragent.mjs';
import { normalTicker } from './logos.mjs';
import { listings } from './prices.mjs';
import { treasuryCusip } from './treasuries.mjs';

const ENDPOINT = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const CHECK_EVERY_MS = 12 * 3_600_000; // daily closes: twice a day is plenty
const MISSING_MS = 7 * DAY; // unknown symbols are retried weekly
const RETRIED = 'price-history-renamed-v1'; // set once listings found under a broker's own name were asked again
const MAX_YEARS = 20;
const MAX_BODY = 4_000_000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const decimal = n => String(Number(n.toPrecision(10)));

/** Storage for price history; `store.prices`. */
export function createPriceStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS price_series (symbol TEXT NOT NULL, currency TEXT NOT NULL, listing TEXT, wanted_from TEXT NOT NULL,
   filled_from TEXT, first_date TEXT, last_date TEXT, checked_at INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'waiting', PRIMARY KEY(symbol,currency));
 CREATE TABLE IF NOT EXISTS price_history (listing TEXT NOT NULL, date TEXT NOT NULL, close TEXT NOT NULL, adj_close TEXT NOT NULL, PRIMARY KEY(listing,date)) WITHOUT ROWID;`);
  createSplitTables(db);
  // A start that is no day would never be fetched: five years, asked anew.
  db.exec(
    "UPDATE price_series SET wanted_from=date('now','-5 years'),checked_at=0 WHERE date(wanted_from) IS NOT wanted_from",
  );
  const put = db.prepare(
    'INSERT INTO price_history VALUES(?,?,?,?) ON CONFLICT(listing,date) DO UPDATE SET close=excluded.close,adj_close=excluded.adj_close',
  );
  return {
    track(symbol, currency, from) {
      db.prepare(
        `INSERT INTO price_series(symbol,currency,wanted_from) VALUES(?,?,?)
         ON CONFLICT(symbol,currency) DO UPDATE SET checked_at=CASE WHEN excluded.wanted_from<wanted_from THEN 0 ELSE checked_at END,
         wanted_from=MIN(wanted_from,excluded.wanted_from)`,
      ).run(symbol, currency, from);
    },
    series: () => db.prepare('SELECT * FROM price_series ORDER BY checked_at').all(),
    /** Stops following a symbol in a currency: its row goes, its closes stay with their listing. */
    forget: (symbol, currency) =>
      db.prepare('DELETE FROM price_series WHERE symbol=? AND currency=?').run(symbol, currency),
    /** The earliest day any series read from this listing asks for: its closes are kept once, for all of them. */
    earliest: listing =>
      db.prepare('SELECT MIN(wanted_from) AS "from" FROM price_series WHERE listing=?').get(listing)?.from ?? null,
    get: (symbol, currency) =>
      db.prepare('SELECT * FROM price_series WHERE symbol=? AND currency=?').get(symbol, currency),
    update(symbol, currency, values) {
      const keys = Object.keys(values);
      db.prepare(`UPDATE price_series SET ${keys.map(k => `${k}=?`).join(',')} WHERE symbol=? AND currency=?`).run(
        ...keys.map(k => values[k]),
        symbol,
        currency,
      );
    },
    /** A listing's closes replaced wholesale: for prices entered by hand, where one can be taken back. */
    replace(listing, rows) {
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM price_history WHERE listing=?').run(listing);
        db.prepare('DELETE FROM price_split_coverage WHERE listing=?').run(listing);
        db.prepare('DELETE FROM price_splits WHERE listing=?').run(listing);
        for (const r of rows) put.run(listing, r.date, r.close, r.adjClose);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** Save closes atomically, so a failed run never leaves a partial range. */
    save(listing, rows, coverage = null) {
      db.exec('BEGIN');
      try {
        if (coverage) {
          db.prepare('DELETE FROM price_history WHERE listing=?').run(listing);
          db.prepare('DELETE FROM price_splits WHERE listing=?').run(listing);
          for (const split of coverage.splits) {
            db.prepare('INSERT INTO price_splits VALUES(?,?,?,?)').run(
              listing,
              split.date,
              split.numerator,
              split.denominator,
            );
          }
          db.prepare('INSERT OR REPLACE INTO price_split_coverage VALUES(?,?,?,?)').run(
            listing,
            coverage.from,
            coverage.through,
            coverage.asOf,
          );
        } else {
          db.prepare('DELETE FROM price_split_coverage WHERE listing=?').run(listing);
        }
        for (const r of rows) put.run(listing, r.date, r.close, r.adjClose);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    splitHistory(listing) {
      const coverage = db
        .prepare(
          'SELECT from_date AS "from",through_date AS through,as_of AS asOf FROM price_split_coverage WHERE listing=?',
        )
        .get(listing);
      return coverage
        ? {
            ...coverage,
            splits: db
              .prepare('SELECT date,numerator,denominator FROM price_splits WHERE listing=? ORDER BY date')
              .all(listing)
              .map(row => ({ ...row })),
          }
        : null;
    },
    range: (listing, from, to) =>
      db
        .prepare(
          'SELECT date,close,adj_close AS adjClose FROM price_history WHERE listing=? AND date>=? AND date<=? ORDER BY date',
        )
        .all(listing, from, to),
  };
}

export function createSplitTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS price_splits (
    listing TEXT NOT NULL, date TEXT NOT NULL, numerator TEXT NOT NULL, denominator TEXT NOT NULL,
    PRIMARY KEY(listing,date)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS price_split_coverage (
    listing TEXT PRIMARY KEY, from_date TEXT NOT NULL, through_date TEXT NOT NULL, as_of TEXT NOT NULL);`);
}

/** A chart response → { currency, rows }, or null. Days without a close are skipped; pence become pounds. */
export function normalizeHistory(body) {
  const result = body?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.currency !== 'string') return null;
  const [currency, divisor] = MINOR_QUOTES[meta.currency] ?? [meta.currency, 1];
  if (!Object.hasOwn(currencies, currency)) return null;
  const stamps = result.timestamp ?? [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const adjusted = result.indicators?.adjclose?.[0]?.adjclose ?? [];
  const offset = Number(meta.gmtoffset) || 0; // bars are stamped at the open: use the exchange's own calendar day
  const rows = [];
  stamps.forEach((stamp, i) => {
    const close = closes[i];
    if (typeof close !== 'number' || !Number.isFinite(close) || close <= 0) return;
    const adj = typeof adjusted[i] === 'number' && adjusted[i] > 0 ? adjusted[i] : close;
    rows.push({
      date: iso((stamp + offset) * 1000),
      close: decimal(close / divisor),
      adjClose: decimal(adj / divisor),
    });
  });
  // Split events from the provider, or null when they can't be read: then no split coverage is claimed.
  let splits = [];
  const reported = result.events?.splits;
  if (reported != null && (typeof reported !== 'object' || Array.isArray(reported))) splits = null;
  for (const event of splits ? Object.values(reported ?? {}) : []) {
    const numerator = String(event?.numerator);
    const denominator = String(event?.denominator);
    if (!event || !Number.isFinite(event.date) || !splitRatio(numerator, denominator)) {
      splits = null;
      break;
    }
    splits.push({ date: iso((event.date + offset) * 1000), numerator, denominator });
  }
  splits?.sort((left, right) => left.date.localeCompare(right.date));
  return { currency, rows, splits };
}

const UNREAD_IN_A_ROW = 3;

export function createPriceHistory(
  store,
  { fetchImpl = fetch, now = () => new Date(), enabled = () => true, pause = 250 } = {},
) {
  let running = null;
  let lastError = null;

  async function fetchRange(listing, from, to) {
    const period1 = Math.floor(Date.parse(from) / 1000);
    const period2 = Math.floor(Date.parse(to) / 1000) + 86_400;
    const r = await fetchImpl(
      `${ENDPOINT}${encodeURIComponent(listing)}?period1=${period1}&period2=${period2}&interval=1d&events=splits`,
      {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json', 'User-Agent': BROWSER_UA },
      },
    );
    if (r.status === 404) return 'missing';
    if (r.status === 429 || r.status >= 500) throw Error('unavailable');
    if (!r.ok) return 'unread';
    try {
      return normalizeHistory(JSON.parse(await readText(r, MAX_BODY, 'unavailable'))) ?? 'missing';
    } catch (error) {
      if (error instanceof SyntaxError) return 'unread';
      throw error;
    }
  }

  /** The listing of a symbol in its currency, and its prices for the range; 'unread' when an answer made no sense. */
  async function findListing(series, from, to) {
    if (series.listing) return { listing: series.listing, result: await fetchRange(series.listing, from, to) };
    let unread = false;
    for (const listing of listings(series.symbol, series.currency)) {
      const result = await fetchRange(listing, from, to);
      if (result.currency === series.currency) return { listing, result };
      unread ||= result === 'unread';
    }
    return { listing: null, result: unread ? 'unread' : 'missing' };
  }

  async function update(series, today) {
    const yesterday = iso(Date.parse(today) - DAY); // today's close isn't final yet
    const oldest = iso(Date.parse(today) - MAX_YEARS * 365.25 * DAY);
    const within = date => (date < oldest ? oldest : date);
    // A listing's closes are kept once and replaced whole, so they reach back as far as any series read from it asks.
    const reach = listing =>
      within([series.wanted_from, store.prices.earliest(listing) ?? series.wanted_from].sort()[0]);
    let from = reach(series.listing);
    // Checked as of now, unless track() moved `wanted_from` back during the fetch: then the series stays due.
    const stamp = () => ({
      checked_at:
        (store.prices.get(series.symbol, series.currency)?.wanted_from ?? series.wanted_from) < series.wanted_from
          ? 0
          : now().getTime(),
    });
    if (from > yesterday) return store.prices.update(series.symbol, series.currency, { ...stamp(), status: 'ready' });
    const generation = store.generation();
    const found = await findListing(series, from, today);
    const { listing } = found;
    let { result } = found;
    if (listing && reach(listing) < from) {
      from = reach(listing);
      result = await fetchRange(listing, from, today);
    }
    if (generation !== store.generation()) return undefined; // restored or erased meanwhile: don't bring this back
    if (result === 'unread') {
      store.prices.update(series.symbol, series.currency, stamp());
      return result;
    }
    if (result === 'missing') {
      return store.prices.update(series.symbol, series.currency, { ...stamp(), status: 'missing' });
    }
    // A listing that now reports another currency is skipped like a missing one, so the rest of the run continues.
    if (result.currency !== series.currency) {
      return store.prices.update(series.symbol, series.currency, { ...stamp(), status: 'missing' });
    }
    const rows = result.rows.filter(r => r.date >= from && r.date <= yesterday);
    // Unreadable split events: keep this listing's saved closes and split proof as they were, and let the run go on.
    if (!result.splits) return store.prices.update(series.symbol, series.currency, stamp());
    store.prices.save(listing, rows, {
      from,
      through: today,
      asOf: today,
      splits: result.splits.filter(split => split.date >= from && split.date <= today),
    });
    const dates = rows.map(r => r.date);
    store.prices.update(series.symbol, series.currency, {
      ...stamp(),
      listing,
      status: 'ready',
      filled_from: from,
      first_date: dates[0] ?? null,
      last_date: dates.at(-1) ?? null,
    });
  }

  /** One background pass over the listings that are due. Only one runs at a time. */
  async function sync({ limit = 25 } = {}) {
    if (!enabled()) return { updated: 0, skipped: true };
    // Once: series missed under a broker's own form of a name (".RTH", ".NV", a padded Hong Kong code) are due again.
    if (!store.cache.get(RETRIED)) {
      for (const series of store.prices.series()) {
        if (
          series.status === 'missing' &&
          !series.listing &&
          normalTicker(series.symbol) !== String(series.symbol).toUpperCase()
        ) {
          store.prices.update(series.symbol, series.currency, { checked_at: 0 });
        }
      }
      store.cache.put(RETRIED, { at: now().toISOString() });
    }
    running ??= (async () => {
      let updated = 0;
      const today = iso(now().getTime());
      const due = store.prices
        .series()
        // Prices entered by hand have no service to ask.
        .filter(s => s.status !== 'manual')
        // Nor US Treasuries, even ones registered before they were priced from the yield curve.
        .filter(s => !treasuryCusip(s.symbol))
        .filter(s => now().getTime() - s.checked_at >= (s.status === 'missing' ? MISSING_MS : CHECK_EVERY_MS))
        .slice(0, limit);
      try {
        let unread = 0;
        for (const series of due) {
          // One listing it won't answer for is left for later; several in a row are the service itself.
          if ((await update(series, today)) === 'unread') {
            if (++unread >= UNREAD_IN_A_ROW) throw Error('unavailable');
          } else {
            unread = 0;
            updated++;
            lastError = null;
          }
          if (pause) await new Promise(done => setTimeout(done, pause));
        }
      } catch {
        // Offline or rate-limited: stop here, keep what's saved, and try again on the next pass.
        lastError = now().toISOString();
      }
      return { updated, failed: lastError !== null };
    })().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    sync,
    /** Ask for a symbol's history from a date. Saved prices are reused. */
    track(symbol, currency, from) {
      if (dateValid(from) && listings(symbol, currency).length && !treasuryCusip(symbol)) {
        store.prices.track(String(symbol).toUpperCase(), currency, from);
      }
    },
    /** Saved daily closes of a symbol. `adjClose` includes dividends, for returns. */
    prices(symbol, currency, from, to) {
      const series = store.prices.get(String(symbol).toUpperCase(), currency);
      return series?.listing ? store.prices.range(series.listing, from, to) : [];
    },
    /** Whether a symbol's history is still to be fetched: never checked, or asked from an earlier date since. */
    pending(symbol, currency) {
      const series = store.prices.get(String(symbol).toUpperCase(), currency);
      return Boolean(series) && series.checked_at === 0;
    },
    /** Where a symbol's history stands: 'waiting', 'ready' or 'missing'. */
    status: (symbol, currency) => store.prices.get(String(symbol).toUpperCase(), currency)?.status ?? 'waiting',
    /** How complete the history is, for Settings. */
    summary() {
      const all = store.prices.series();
      return {
        total: all.length,
        ready: all.filter(s => s.status === 'ready').length,
        missing: all.filter(s => s.status === 'missing').length,
        through:
          all
            .map(s => s.last_date)
            .filter(Boolean)
            .sort()
            .at(-1) ?? null,
        failing: lastError !== null,
      };
    },
  };
}
