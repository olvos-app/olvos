// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Past markets for Retirement's historical sequences: Robert Shiller's public monthly U.S. data (shillerdata.com),
// downloaded by this server for its own use and kept; nothing of it ships with Olvos. Only the page and the file are
// asked for: no figure of the person's leaves the server. Yearly real returns come from the file's real total return
// indexes (stocks with dividends, and ten-year Treasury bonds), January to January.
import { Worker } from 'node:worker_threads';

import * as XLSX from 'xlsx';

import { DAY } from '../../shared/core/period.mjs';
import { readBytes, readText } from '../lib/http.mjs';
import { BROWSER_UA } from '../operations/useragent.mjs';

const PAGE = 'https://shillerdata.com/';
/** The file is linked from the page on the site builder's file host; its path changes with each upload. */
const FILE_HOST = 'img1.wsimg.com';
const KEY = 'market-years:v1';
/** A new month is added each month; a few months more of a 150-year record change nothing worth asking again for. */
const FRESH_MS = 180 * DAY;
/** After a failed attempt, the next waits a day. */
const RETRY_MS = DAY;
const PAGE_LIMIT = 2_000_000;
const FILE_LIMIT = 10_000_000;
/** Fewer years than this, or a gap, and the file isn't what it should be. */
const MIN_YEARS = 100;
/** The monthly sheet has about 1,900 rows and two dozen columns; far more means it isn't the file. */
const MAX_ROWS = 6000;
const MAX_COLUMNS = 64;
/** Hosts a request may go to (each redirect is checked before it is followed), and how many redirects at most. */
const HOSTS = new Set(['shillerdata.com', 'www.shillerdata.com', FILE_HOST]);
const MAX_REDIRECTS = 3;
/** The old Excel format is a compound file: it starts with these bytes. Anything else is not read. */
const COMPOUND_FILE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** The data file's address on the page, only on the expected file host over HTTPS, or null. */
export function fileLink(html) {
  for (const match of String(html).matchAll(/href="([^"]{1,2000})"/gi)) {
    if (!/ie_data\.xls/i.test(match[1])) continue;
    const raw = match[1].replace(/&amp;/g, '&');
    try {
      const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
      if (url.protocol === 'https:' && url.hostname === FILE_HOST) return url.href;
    } catch {
      // not an address
    }
  }
  return null;
}

/** A header cell's words, folded: "Real\nTotal" and "Real Total" read the same. */
const fold = value =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * The file's yearly real returns: [{ year, stocks, bonds }] (0.07 for 7%), consecutive, January to January. Throws when
 * the sheet, its columns or its figures are not as expected, so a changed file is never read as numbers it isn't.
 */
export function parseYears(bytes) {
  const data = Buffer.from(bytes);
  if (data.length < COMPOUND_FILE.length || !data.subarray(0, COMPOUND_FILE.length).equals(COMPOUND_FILE)) {
    throw Error('unreadable');
  }
  const book = XLSX.read(data, {
    type: 'buffer',
    sheets: 'Data',
    sheetRows: MAX_ROWS,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellText: false,
    cellDates: false,
  });
  const sheet = book.Sheets.Data;
  if (!sheet?.['!ref']) throw Error('unreadable');
  // A sheet that claims more columns than the file should have is not read; rows are capped when reading.
  const range = XLSX.utils.decode_range(sheet['!ref']);
  if (range.e.c - range.s.c + 1 > MAX_COLUMNS) throw Error('unreadable');
  /** @type {unknown[][]} */
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: false });
  const first = rows.findIndex(row => typeof row[0] === 'number' && row[0] > 1800 && row[0] < 2200);
  if (first < 1) throw Error('unreadable');
  const width = Math.max(...rows.slice(0, first).map(row => row.length));
  const headers = Array.from({ length: width }, (_, c) =>
    fold(
      rows
        .slice(0, first)
        .map(row => row[c])
        .filter(cell => typeof cell === 'string')
        .join(' '),
    ),
  );
  const stocksAt = headers.findIndex(h => h.endsWith('real total return price'));
  const bondsAt = headers.findIndex(h => h.endsWith('real total bond returns'));
  if (stocksAt < 0 || bondsAt < 0) throw Error('unreadable');
  // January's index levels by year. Dates are years with the month as two decimals: 1871.01, … 2026.1 is October.
  const january = new Map();
  for (const row of rows.slice(first)) {
    const date = row[0];
    if (typeof date !== 'number') continue;
    const year = Math.floor(date);
    const month = Math.round((date - year) * 100);
    const stocks = row[stocksAt];
    const bonds = row[bondsAt];
    if (month !== 1 || typeof stocks !== 'number' || typeof bonds !== 'number') continue;
    if (!(stocks > 0) || !(bonds > 0)) throw Error('unreadable');
    january.set(year, { stocks, bonds });
  }
  const years = [];
  for (const [year, now] of [...january].sort((a, b) => a[0] - b[0])) {
    const next = january.get(year + 1);
    if (!next) continue;
    const entry = { year, stocks: next.stocks / now.stocks - 1, bonds: next.bonds / now.bonds - 1 };
    // A real year's return beyond these has never happened: such a figure means the file was misread.
    if (![entry.stocks, entry.bonds].every(r => Number.isFinite(r) && r > -0.7 && r < 1.5)) throw Error('unreadable');
    years.push(entry);
  }
  if (years.length < MIN_YEARS || years.some((y, i) => i > 0 && y.year !== years[i - 1].year + 1)) {
    throw Error('unreadable');
  }
  return years;
}

/**
 * The years read in a worker of its own, with a memory cap and a time limit: a file that would take too much of either
 * stops there, never in the server that answers requests.
 */
export function parseInWorker(bytes, { timeout = 20_000 } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./marketyears-worker.mjs', import.meta.url), {
      workerData: bytes,
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(Error('unreadable'));
    }, timeout);
    worker.once('message', message => {
      clearTimeout(timer);
      void worker.terminate();
      if (message?.years) resolve(message.years);
      else reject(Error('unreadable'));
    });
    worker.once('error', () => {
      clearTimeout(timer);
      reject(Error('unreadable'));
    });
  });
}

/**
 * @param {*} store
 * @param {{ fetchImpl?: typeof fetch, now?: () => Date, enabled?: () => boolean }} [options]
 */
export function createMarketYears(
  store,
  { fetchImpl = fetch, now = () => new Date(), enabled = () => true, parse = parseInWorker } = {},
) {
  /** @type {Promise<unknown> | null} */
  let reading = null;
  /**
   * One request, its redirects followed by hand: each destination is checked (HTTPS, a known host, the usual port)
   * before it is asked, and nothing is asked once outside data is switched off.
   */
  async function ask(url, accept) {
    let target = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (target.protocol !== 'https:' || !HOSTS.has(target.hostname) || target.port !== '' || !enabled()) {
        throw Error('unavailable');
      }
      const response = await fetchImpl(target.href, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
        headers: { Accept: accept, 'User-Agent': BROWSER_UA },
      });
      if (response.status < 300 || response.status >= 400) return response;
      await response.body?.cancel?.().catch(() => {});
      const location = response.headers.get('location');
      if (!location) throw Error('unavailable');
      target = new URL(location, target);
    }
    throw Error('unavailable');
  }
  async function download() {
    const page = await ask(PAGE, 'text/html');
    if (!page.ok) throw Error('unavailable');
    const link = fileLink(await readText(page, PAGE_LIMIT, 'unavailable'));
    if (!link) throw Error('unavailable');
    const file = await ask(link, 'application/vnd.ms-excel, application/octet-stream');
    if (!file.ok) throw Error('unavailable');
    return parse(await readBytes(file, FILE_LIMIT, 'unavailable'));
  }
  const answer = (saved, reason = null) =>
    saved?.years
      ? {
          available: true,
          years: saved.years,
          from: saved.years[0].year,
          to: saved.years.at(-1).year,
          fetchedAt: saved.fetchedAt,
        }
      : { available: false, reason };

  /** The yearly returns, read once and kept; asked for again only when old, and never while outside data is off. */
  async function get() {
    const saved = store.cache.get(KEY);
    const at = now().getTime();
    const age = saved?.fetchedAt ? at - Date.parse(saved.fetchedAt) : Infinity;
    if (saved?.years && age < FRESH_MS) return answer(saved);
    if (!enabled()) return answer(saved, 'off');
    if (saved?.failedAt && at - Date.parse(saved.failedAt) < RETRY_MS) return answer(saved, 'unavailable');
    const generation = store.generation();
    reading ??= download()
      .then(years => {
        if (generation !== store.generation()) return;
        store.cache.put(KEY, { years, fetchedAt: now().toISOString() });
      })
      .catch(() => {
        if (generation !== store.generation()) return;
        // An older copy is still the best answer; only the attempt is noted.
        store.cache.put(KEY, { ...(store.cache.get(KEY) ?? {}), failedAt: now().toISOString() });
      })
      .finally(() => (reading = null));
    await reading;
    return answer(store.cache.get(KEY), 'unavailable');
  }
  return { get };
}
