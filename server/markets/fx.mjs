// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Daily reference exchange rates, fetched once and cached; quotes are per 1 EUR (internal pivot).
import { currencies, dateValid, minor, RATE_DIGITS, toAmount, UNRATED } from '../../shared/core/domain.mjs';
import { DAY, utcDay } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { readText } from '../lib/http.mjs';
// ECB reference rates served by Frankfurter; a currency in UNRATED has none (manual only).
const quotes = Object.keys(currencies).filter(c => c !== 'EUR' && !UNRATED.has(c));
export const ENDPOINT = `https://api.frankfurter.dev/v2/providers/ecb/rates?base=EUR&quotes=${quotes.join(',')}`;
export const historyEndpoint = (codes, from, to) =>
  `https://api.frankfurter.dev/v2/providers/ecb/rates?base=EUR&quotes=${codes.join(',')}&from=${from}&to=${to}`;
const HISTORY_CHECK = 12 * 3600000;
const HISTORY_RECENT = 36 * 3600000;
const MAX_HISTORY_BYTES = 8_000_000;

/** Rows for the history table: [date, code, rate]. Anything unexpected rejects the whole response. */
export function normalizeHistory(rows, codes, now = new Date()) {
  if (!Array.isArray(rows)) throw Error('Unsupported FX response.');
  return rows.map(row => {
    if (
      row.base !== 'EUR' ||
      !codes.includes(row.quote) ||
      !dateValid(row.date) ||
      Date.parse(row.date) > now.getTime() ||
      typeof row.rate !== 'number' ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0 ||
      row.rate > 10_000_000
    ) {
      throw Error('Invalid reference rate.');
    }
    return [row.date, row.quote, String(row.rate)];
  });
}

export function normalizeRates(rows, now = new Date()) {
  if (!Array.isArray(rows) || !rows.length || rows.length > quotes.length) throw Error('Unsupported FX response.');
  const rates = { EUR: '1' },
    dates = new Set();
  for (const row of rows) {
    if (
      row.base !== 'EUR' ||
      !quotes.includes(row.quote) ||
      Object.hasOwn(rates, row.quote) ||
      !dateValid(row.date) ||
      Date.parse(row.date) > now.getTime() ||
      typeof row.rate !== 'number' ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0 ||
      row.rate > 10_000_000
    ) {
      throw Error('Invalid reference rate.');
    }
    rates[row.quote] = String(row.rate);
    dates.add(row.date);
  }
  if (dates.size !== 1) throw Error('FX dates are inconsistent.');
  if (!rates.USD) throw Error('Reference rates are incomplete.');
  return {
    base: 'EUR',
    date: [...dates][0],
    rates,
    provider: 'ECB reference rates via Frankfurter',
    fetchedAt: now.toISOString(),
  };
}
export function createFX(store, { fetchImpl = fetch, now = () => new Date() } = {}) {
  let pending;
  const historyFills = new Map();
  let historyRetryAfter = 0;
  // Fills run one after another: each reads the record of what is covered and writes it back whole.
  let fillQueue = Promise.resolve();
  const withAge = value => ({ ...value, stale: now().getTime() - Date.parse(value.date) > 7 * DAY });
  let retryAfter = 0;
  /** Ask the rate service now; one asking at a time. Keeps what it brings, and after a failure waits five minutes. */
  function fetchLatest() {
    if (pending) return pending;
    const generation = store.generation();
    pending = (async () => {
      try {
        const r = await fetchImpl(ENDPOINT, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
          headers: { Accept: 'application/json' },
        });
        if (!r.ok) throw Error();
        const body = await readText(r, 200_000, '');
        const value = normalizeRates(JSON.parse(body), now());
        // Restored or erased meanwhile: these rates belong to the workspace that asked.
        if (generation === store.generation()) store.cache.put('fx-latest', value);
        retryAfter = 0;
        return value;
      } catch (error) {
        retryAfter = now().getTime() + 5 * 60000;
        throw error;
      } finally {
        pending = null;
      }
    })();
    return pending;
  }
  /**
   * Today's rates: kept ones answer at once (refreshed behind the request after six hours); only with none, or over a
   * week old, does the request wait. `wait` (a rate about to be saved) waits for the newest.
   */
  async function latest({ wait = false } = {}) {
    const cached = store.cache.get('fx-latest');
    const kept = cached ? withAge(cached) : null;
    if (kept && now().getTime() - Date.parse(cached.fetchedAt) < 6 * 3600000) return kept;
    const waiting = now().getTime() < retryAfter;
    if (kept && !kept.stale && !wait) {
      if (!waiting) void fetchLatest().catch(() => {});
      return kept;
    }
    try {
      if (waiting) throw Error();
      return withAge(await fetchLatest());
    } catch {
      if (cached) return { ...cached, stale: true };
      throw fail('Automatic exchange rates are unavailable. Try again later or use a manual rate.', 503);
    }
  }
  async function toEUR(currency) {
    if (!Object.hasOwn(currencies, currency)) throw Error('Unsupported currency.');
    if (UNRATED.has(currency)) {
      throw Object.assign(Error(`No daily reference rate for ${currency}. Choose a manual exchange rate.`), {
        noRate: true,
        never: true,
      });
    }
    if (currency === 'EUR') return { fx: '1', fxDate: utcDay(now()), fxProvider: 'Identity' };
    const data = await latest({ wait: true });
    if (data.stale) throw Error('Cached exchange rates are stale. Refresh FX or choose a manual rate.');
    // A currency the provider no longer publishes (or not yet) has no rate: said as such, not as a bad amount.
    const published = String(data.rates[currency] ?? '');
    if (!/^\d+(\.\d+)?$/.test(published) || !(Number(published) > 0)) {
      throw Object.assign(Error(`No daily reference rate for ${currency}. Choose a manual exchange rate.`), {
        noRate: true,
      });
    }
    const scaled = minor(published, 10);
    const inverse = (10n ** 20n + scaled / 2n) / scaled;
    return {
      fx: toAmount(inverse, RATE_DIGITS),
      fxDate: data.date,
      fxProvider: data.provider,
    };
  }
  /**
   * Fetch past rates once for these currencies and dates, then keep them current. Coverage is kept per currency
   * (`per`), since currencies are asked for in different sets and from different days.
   */
  async function fillHistory(codes, from) {
    const seen = store.cache.get('fx-history') ?? {};
    const today = utcDay(now());
    // A record without per-currency coverage can't be trusted for any one: each is fetched again from its first day.
    const start = !seen.per && seen.from && seen.from < from ? seen.from : from;
    const per = { ...seen.per };
    const fetchRange = async (list, since) => {
      const r = await fetchImpl(historyEndpoint(list, since, today), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json' },
      });
      if (!r.ok) throw Error();
      const body = await readText(r, MAX_HISTORY_BYTES, '');
      store.rates.put(normalizeHistory(JSON.parse(body), list, now()));
    };
    const save = () => store.cache.put('fx-history', { per });
    // Currencies never fetched, or not from this far back: their whole range.
    const whole = codes.filter(c => !per[c] || per[c].from > start);
    let failed = null;
    if (whole.length) {
      try {
        await fetchRange(whole, start);
        for (const c of whole) per[c] = { from: start, to: today, checkedAt: now().toISOString() };
        save();
      } catch (error) {
        failed = error; // the currencies already covered are still brought up to date below
      }
    }
    // The others: only what was published since each was last fetched, a couple of times a day at most.
    const due = codes.filter(
      c => !whole.includes(c) && now().getTime() - Date.parse(per[c].checkedAt) >= HISTORY_CHECK,
    );
    if (due.length) {
      await fetchRange(due, due.map(c => per[c].to).sort()[0]);
      for (const c of due) per[c] = { ...per[c], to: today, checkedAt: now().toISOString() };
      save();
    }
    if (failed) throw failed;
  }
  /**
   * Rates of a past day: the latest published on or before it (none on weekends). Null when only EUR is involved; on
   * failure today's rates stand in for days nothing is stored for.
   */
  async function history(accountCurrencies, from, { strict = false } = {}) {
    const codes = [...new Set(accountCurrencies)].filter(c => c !== 'EUR' && !UNRATED.has(c)).sort();
    if (!codes.length || !from) return null;
    // Shared only by callers asking for the same currencies from the same day: one asking further back needs its own.
    const key = `${codes.join()}|${from}`;
    let pendingFill = historyFills.get(key);
    // After a fetch failed, the service is left alone for five minutes: every page asking would only wait in turn.
    if (!pendingFill && now().getTime() >= historyRetryAfter) {
      pendingFill = fillQueue
        .then(() => fillHistory(codes, from))
        .then(
          () => {
            historyRetryAfter = 0;
          },
          () => {
            historyRetryAfter = now().getTime() + 5 * 60000;
          },
        )
        .finally(() => historyFills.delete(key));
      fillQueue = pendingFill;
      historyFills.set(key, pendingFill);
    }
    const per = store.cache.get('fx-history')?.per;
    // Kept rates checked within a day and a half answer at once (newer days are fetched behind the request); anything
    // older is waited for, or the days since would all convert at the last rate kept.
    const recent = code => now().getTime() - Date.parse(per[code].checkedAt) < HISTORY_RECENT;
    const covered = Boolean(per) && codes.every(code => per[code] && per[code].from <= from && recent(code));
    if (!covered) await pendingFill;
    const byCode = Object.fromEntries(codes.map(code => [code, store.rates.of(code)]));
    if (!Object.values(byCode).some(list => list.length)) return null;
    return date => {
      const rates = { EUR: '1' };
      for (const [code, list] of Object.entries(byCode)) {
        let low = 0;
        let high = list.length - 1;
        let found = null;
        while (low <= high) {
          const mid = (low + high) >> 1;
          if (list[mid].date <= date) {
            found = list[mid];
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
        const rate = found?.rate ?? (strict ? undefined : list[0]?.rate);
        if (rate !== undefined) rates[code] = rate;
      }
      return rates;
    };
  }
  /**
   * One unit of `from` in `to` over time: a point for each day rates were published, from `since` on. Fetches what
   * is missing first. Null for a currency with no reference rate; an empty list when nothing could be fetched.
   */
  async function series(from, to, since) {
    const known = code => code === 'EUR' || quotes.includes(code);
    if (!known(from) || !known(to) || from === to || !dateValid(since)) return null;
    await history([from, to], since);
    const dated = code =>
      code === 'EUR' ? null : new Map(store.rates.of(code).map(row => [row.date, Number(row.rate)]));
    const [leaving, reaching] = [dated(from), dated(to)];
    // Rates are per euro and published for every currency on the same days.
    const days = [...(leaving ?? reaching).keys()].filter(
      date => date >= since && (!leaving || !reaching || reaching.has(date)),
    );
    return days
      .map(date => ({ date, rate: (reaching?.get(date) ?? 1) / (leaving?.get(date) ?? 1) }))
      .filter(point => Number.isFinite(point.rate) && point.rate > 0);
  }
  function saved() {
    const cached = store.cache.get('fx-latest');
    return cached ? withAge(cached) : null;
  }
  /** Resolves once every fetch of past rates begun so far has finished (a request doesn't always wait for its own). */
  const settled = () => fillQueue;
  return { latest, toEUR, history, series, saved, settled };
}
