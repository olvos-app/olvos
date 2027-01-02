// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's whole countries, sectors and holdings from its issuer, found by ISIN alone (or, for a fund a broker sends
// without one, its ticker): nothing about amounts or who holds it is sent. Answers and misses are kept a month
// (providerfacts.mjs holds both).
import { countryCode } from '../../shared/core/countries.mjs';
import { ISIN } from '../../shared/core/identifiers.mjs';
import { readBytes, readText } from '../lib/http.mjs';
import { UA } from '../operations/useragent.mjs';
import { readStatementFile } from '../sources/files.mjs';

const MOST_BYTES = 6_000_000; // a world fund's full list is about 1 MB

async function json(fetchImpl, url, init = {}) {
  const r = await fetchImpl(url, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    ...init,
    headers: { Accept: 'application/json', 'User-Agent': UA, ...init.headers },
  });
  if (!r.ok) throw Error(`Unavailable (${r.status}).`);
  const text = await readText(r, MOST_BYTES, 'Unexpected answer.');
  return JSON.parse(text);
}

/**
 * Rows of { name, weight (a fraction) } summed by name as percentages, largest first; shorts net off, non-positive
 * names drop. Null when the total exceeds the whole by more than rounding.
 */
export function summed(rows, nameOf = name => name) {
  const by = new Map();
  for (const row of rows) {
    const name = nameOf(row.name);
    const weight = Number(row.weight);
    if (!name || !Number.isFinite(weight)) continue;
    by.set(name, (by.get(name) ?? 0) + weight);
  }
  const list = [...by]
    .map(([name, weight]) => ({ name, weight: Number((weight * 100).toFixed(4)) }))
    .filter(row => row.weight > 0)
    .sort((a, b) => b.weight - a.weight);
  const total = list.reduce((sum, row) => sum + row.weight, 0);
  if (!list.length || total > 100.5) return null;
  return total > 100 ? list.map(row => ({ ...row, weight: Number(((row.weight * 100) / total).toFixed(4)) })) : list;
}

const CURRENCY = /^[A-Z]{3}$/;
const MOST_NAME = 80;
/**
 * A fund's holdings as [ISIN, currency, percent, name] lines, largest first. Lines without an ISIN (cash, futures)
 * stay outside, one security's lines are summed, and nothing left at or below zero is kept. Null when there are none
 * or they pass the whole by more than rounding.
 */
export function linesOf(rows) {
  const by = new Map();
  for (const row of rows) {
    const isin = String(row?.isin ?? '')
      .trim()
      .toUpperCase();
    const weight = Number(row?.weight);
    if (!ISIN.test(isin) || !Number.isFinite(weight)) continue;
    const currency = String(row?.currency ?? '')
      .trim()
      .toUpperCase();
    const name = String(row?.name ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MOST_NAME);
    const known = by.get(isin);
    by.set(isin, {
      currency: known?.currency ?? (CURRENCY.test(currency) ? currency : null),
      weight: (known?.weight ?? 0) + weight,
      name: known?.name || name || null,
    });
  }
  const list = [...by]
    .map(([isin, { currency, weight, name }]) => [isin, currency, Number((weight * 100).toFixed(4)), name])
    .filter(line => line[2] > 0)
    .sort((a, b) => b[2] - a[2]);
  const total = list.reduce((sum, line) => sum + line[2], 0);
  if (!list.length || total > 100.5) return null;
  return total > 100
    ? list.map(([isin, currency, weight, name]) => [isin, currency, Number(((weight * 100) / total).toFixed(4)), name])
    : list;
}

const isoDate = value => {
  const text = String(value ?? '');
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(text);
  const date = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  return date && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ? date : null;
};

/** iShares' list of a fund's holdings (columns of equal length) as its countries and sectors. */
export function fromIShares(body, sectorOf) {
  const columns = body?.componentsByNameMap?.holdings?.containersByNameMap?.all?.dataPointsByNameMap;
  const column = name => (Array.isArray(columns?.[name]?.value) ? columns[name].value : []);
  const weight = column('holdingPercent');
  const country = column('countryOfRisk');
  const sector = column('sectorName');
  const isin = column('isin');
  const currency = column('marketCurrencyCode');
  const issue = column('issueName');
  if (!weight.length || country.length !== weight.length) return null;
  const rows = weight.map((percent, i) => ({ weight: Number(percent) / 100, country: country[i], sector: sector[i] }));
  // Cash, futures and currency lines have no country of their own: they stay outside, as the unknown part.
  return {
    asOf: isoDate(columns?.asOfDate?.value),
    countryWeights: summed(
      rows.map(r => ({ name: r.country, weight: r.weight })),
      countryCode,
    ),
    sectorWeights:
      sector.length === weight.length
        ? summed(
            rows.map(r => ({ name: r.sector, weight: r.weight })),
            sectorOf,
          )
        : null,
    lines:
      isin.length === weight.length
        ? linesOf(
            weight.map((percent, i) => ({
              isin: isin[i],
              currency: currency[i],
              name: issue[i],
              weight: Number(percent) / 100,
            })),
          )
        : null,
  };
}

/** Amundi's own breakdown of a fund: the fund's holdings, or its index for a fund that holds a substitute basket. */
export function fromAmundi(body, isin, sectorOf) {
  const product = (body?.products ?? []).find(p => p?.productId === isin);
  if (!product) return null;
  const part = field => {
    const rows = (product.breakDowns ?? []).find(b => b?.aggregationField === field)?.breakDownData;
    return Array.isArray(rows) ? rows.map(r => ({ name: r?.aggregationName, weight: r?.weight })) : [];
  };
  const first = (...fields) => fields.map(part).find(rows => rows.length) ?? [];
  // A fund on a swap holds a basket that isn't what it follows: its lines say nothing of where it is invested.
  const physical = /physical/i.test(String(product.characteristics?.FUND_REPLICATION_METHODOLOGY ?? ''));
  const held = product.composition?.compositionData;
  // The index first: it is what the fund follows whether it holds the shares themselves or a swap on them.
  return {
    asOf: null,
    countryWeights: summed(first('INDEX_COUNTRIES', 'FUND_COUNTRIES'), countryCode),
    sectorWeights: summed(first('INDEX_SECTORS', 'FUND_SECTORS'), sectorOf),
    lines:
      physical && Array.isArray(held)
        ? linesOf(
            held.map(line => ({
              isin: line?.compositionCharacteristics?.isin,
              currency: line?.compositionCharacteristics?.currency,
              name: line?.compositionCharacteristics?.name,
              weight: line?.weight,
            })),
          )
        : null,
  };
}

/** One answer for one question within a run, however many funds ask it. */
const once = (memo, key, ask) => {
  if (!memo) return ask();
  if (!memo.has(key)) memo.set(key, ask());
  return memo.get(key);
};

const SPDR = 'https://www.ssga.com';
const SPDR_FUNDS = 'country=ie&language=en_gb&role=institutional&product=@all&ui=fund-finder';
const SPDR_FILE = /^\/library-content\/products\/fund-data\/etfs\/[a-z]+\/holdings-daily-[a-z0-9-]+\.xlsx$/;

/** The path of a fund's daily holdings file in SPDR's list of funds, or null when the fund isn't in it. */
export function spdrFile(list, isin) {
  const funds = list?.data?.funds?.etfs?.datas;
  const fund = (Array.isArray(funds) ? funds : []).find(f =>
    String(f?.keywords ?? '')
      .split(',')
      .some(word => word.trim() === isin),
  );
  return spdrPath(fund);
}
/** The daily holdings file of one fund on the list, or null. */
function spdrPath(fund) {
  const docs = (Array.isArray(fund?.documentPdf) ? fund.documentPdf : []).find(
    d => d?.docType === 'Holdings-daily',
  )?.docs;
  const path = String((Array.isArray(docs) ? docs : [])[0]?.path ?? '');
  return SPDR_FILE.test(path) ? path : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** SPDR's holdings sheet (a few lines about the fund, then a table) as the fund's countries and sectors. */
export function fromSpdr(rows, isin, sectorOf) {
  const text = cell => String(cell ?? '').trim();
  const about = label => text(rows.find(row => text(row[0]) === label)?.[1]);
  // The file says which fund it is: another fund's file is no answer for this one.
  if (about('ISIN:') !== isin) return null;
  const at = rows.findIndex(row => row.some(cell => text(cell) === 'Percent of Fund'));
  if (at < 0) return null;
  const head = rows[at].map(text);
  const [weight, country, sector, isinAt, currency, security] = [
    'Percent of Fund',
    'Trade Country Name',
    'Sector Classification',
    'ISIN',
    'Currency',
    'Security Name',
  ].map(name => head.indexOf(name));
  if (country < 0) return null;
  const lines = rows.slice(at + 1).map(row => ({
    weight: Number(text(row[weight])) / 100,
    country: text(row[country]),
    sector: text(row[sector]),
    isin: text(row[isinAt]),
    currency: text(row[currency]),
    name: text(row[security]),
  }));
  const day = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(about('Holdings As Of:'));
  const month = day ? MONTHS.indexOf(day[2].toLowerCase()) + 1 : 0;
  return {
    asOf: month ? isoDate(`${day[3]}-${String(month).padStart(2, '0')}-${day[1].padStart(2, '0')}`) : null,
    countryWeights: summed(
      lines.map(r => ({ name: r.country, weight: r.weight })),
      countryCode,
    ),
    sectorWeights:
      sector < 0
        ? null
        : summed(
            lines.map(r => ({ name: r.sector, weight: r.weight })),
            sectorOf,
          ),
    lines: isinAt < 0 ? null : linesOf(lines),
  };
}

const ISHARES = 'https://www.ishares.com/varnish-api';
// The European range, whose search knows a fund by ISIN (the US site's doesn't).
const ISHARES_SITE = { site: 'ishares-uk', search: 'en-gb', locale: 'en_GB' };

export const ISSUERS = [
  {
    id: 'ishares',
    name: 'iShares',
    /** The fund's own number at the issuer, or null when this ISIN isn't one of its funds. */
    async find(isin, fetchImpl) {
      const { site, search, locale } = ISHARES_SITE;
      const query = new URLSearchParams({
        query: isin,
        site,
        locale: search,
        rows: '5',
        start: '0',
        userType: 'individual',
      });
      const found = await json(fetchImpl, `${ISHARES}/core-search/search/products?${query}`);
      const id = String(found?.results?.[0]?.portfolioId ?? '');
      return /^\d{1,12}$/.test(id) ? { id, site, locale } : null;
    },
    async read(ref, isin, fetchImpl, sectorOf) {
      const query = new URLSearchParams({
        appType: 'PRODUCT_PAGE',
        appSubType: 'ISHARES',
        targetSite: ref.site,
        locale: ref.locale,
        portfolioId: ref.id,
        userType: 'individual',
        component: 'holdings',
      });
      return fromIShares(
        await json(fetchImpl, `${ISHARES}/uk-retail01-product-data/product-data/api/v2/get-product-data?${query}`),
        sectorOf,
      );
    },
  },
  {
    id: 'amundi',
    name: 'Amundi',
    // Asked by ISIN in one step: finding the fund and reading it are the same question.
    async find(isin, fetchImpl, memo) {
      return (await this.ask(isin, fetchImpl, memo))?.products?.some(p => p?.productId === isin) ? { id: isin } : null;
    },
    ask(isin, fetchImpl, memo) {
      return once(memo, `amundi:${isin}`, () => this.post(isin, fetchImpl));
    },
    post(isin, fetchImpl) {
      return json(fetchImpl, 'https://www.amundietf.de/mapi/ProductAPI/getProductsData', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: { countryCode: 'DEU', languageCode: 'de', userProfileName: 'RETAIL' },
          productIds: [isin],
          productType: 'PRODUCT',
          characteristics: ['ISIN', 'FUND_REPLICATION_METHODOLOGY'],
          historics: [],
          metrics: [],
          breakDown: { aggregationFields: ['FUND_COUNTRIES', 'FUND_SECTORS', 'INDEX_COUNTRIES', 'INDEX_SECTORS'] },
          composition: { compositionFields: ['isin', 'weight', 'currency', 'name'] },
        }),
      });
    },
    async read(ref, isin, fetchImpl, sectorOf, memo) {
      return fromAmundi(await this.ask(isin, fetchImpl, memo), isin, sectorOf);
    },
  },
  {
    id: 'spdr',
    name: 'SPDR',
    // One list names every fund's holdings file; it is read once however many funds are looked for in a run.
    async find(isin, fetchImpl, memo) {
      const list = await once(memo, 'spdr:funds', () =>
        json(fetchImpl, `${SPDR}/bin/v1/ssmp/fund/fundfinder?${SPDR_FUNDS}`),
      );
      const path = spdrFile(list, isin);
      return path ? { path } : null;
    },
    async read(ref, isin, fetchImpl, sectorOf) {
      if (!SPDR_FILE.test(String(ref?.path ?? ''))) throw Error('Unexpected answer.');
      const r = await fetchImpl(`${SPDR}${ref.path}`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: { 'User-Agent': UA },
      });
      if (!r.ok) throw Error(`Unavailable (${r.status}).`);
      const bytes = await readBytes(r, MOST_BYTES, 'Unexpected answer.');
      if (!bytes.length) throw Error('Unexpected answer.');
      const { sheets } = await readStatementFile({ fileName: 'holdings.xlsx', content: bytes.toString('base64') });
      return fromSpdr(sheets[0]?.rows ?? [], isin, sectorOf);
    },
  },
];

// Words in a fund's name that say who runs it or which share class it is, not which index it follows.
const NOT_INDEX = new Set(
  `ishares vanguard invesco xtrackers amundi lyxor spdr state street hsbc ubs wisdomtree vaneck jpmorgan jpm franklin fidelity legal general
   l&g deka bnp paribas easy comstage dws blackrock schwab ii
   core prime ucits etf etfs fund funds index tracker trust acc accumulating accumulation dist dis distributing distribution inc
   usd eur gbp chf jpy hedged hdg unhedged class share shares plc dr tr nr ntr net total return physical swap synthetic eqqq
   1c 1d 2c 2d 3c 4c 5c a c d de lux the of`.split(/\s+/),
);
// A fund that holds something other than its index's own shares at their own weights: no stand-in for anyone.
const NOT_PLAIN = /\b(swap|synthetic|hedged|hdg)\b/i;
const MOST_WORDS = 6; // an index's name is short; anything longer is somebody's own wording, and isn't sent anywhere
// Whose index it is: a name with none of these in it isn't read as an index at all.
const INDEX_MAKERS = [
  's&p',
  'msci',
  'ftse',
  'nasdaq',
  'stoxx',
  'euro stoxx',
  'dax',
  'russell',
  'dow jones',
  'nikkei',
  'topix',
  'cac',
  'solactive',
];
// Two makers' indexes over the same markets, so close that one's countries stand for the other's.
const SIMILAR = new Map([
  ['ftse all world', 'msci acwi'],
  ['msci acwi', 'ftse all world'],
]);

/**
 * The index a fund follows, from its name ("Example S&P 500 UCITS ETF (USD) Acc" is "s&p 500"), or null when it names
 * no known maker's index or says more than this can weigh. Every other word counts: "s&p 500 information technology".
 */
export function indexOf(fundName) {
  const words = String(fundName ?? '')
    .toLowerCase()
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim()
    .split(' ')
    .filter(word => word && !NOT_INDEX.has(word));
  const phrase = ` ${words.join(' ')} `;
  const starts = INDEX_MAKERS.map(maker => phrase.indexOf(` ${maker} `)).filter(at => at >= 0);
  // The maker's name comes first once issuer and share-class words are gone; a word before it ("short", "ESG") makes
  // it no known index.
  if (!starts.length || Math.min(...starts) !== 0) return null;
  const index = phrase.trim();
  return index.split(' ').length <= MOST_WORDS ? index : null;
}

const plain = name => typeof name === 'string' && !NOT_PLAIN.test(name);
const ISIN_IN = /\b[A-Z]{2}[A-Z0-9]{9}\d\b/;
/** Funds each issuer runs on the index `wanted`: where to read one of them. */
const STAND_INS = [
  {
    issuer: 'ishares',
    async find(wanted, fetchImpl) {
      const { site, search, locale } = ISHARES_SITE;
      const query = new URLSearchParams({
        query: wanted,
        site,
        locale: search,
        rows: '25',
        start: '0',
        userType: 'individual',
      });
      const found = await json(fetchImpl, `${ISHARES}/core-search/search/products?${query}`);
      const fund = (Array.isArray(found?.results) ? found.results : []).find(
        r => plain(r?.fundName) && indexOf(r.fundName) === wanted && /^\d{1,12}$/.test(String(r?.portfolioId ?? '')),
      );
      return fund ? { ref: { id: String(fund.portfolioId), site, locale }, isin: null } : null;
    },
  },
  {
    issuer: 'spdr',
    async find(wanted, fetchImpl, memo) {
      const list = await once(memo, 'spdr:funds', () =>
        json(fetchImpl, `${SPDR}/bin/v1/ssmp/fund/fundfinder?${SPDR_FUNDS}`),
      );
      const funds = list?.data?.funds?.etfs?.datas;
      for (const fund of Array.isArray(funds) ? funds : []) {
        if (!plain(fund?.fundName) || indexOf(fund.fundName) !== wanted) continue;
        const isin = ISIN_IN.exec(String(fund?.keywords ?? ''))?.[0];
        const path = isin ? spdrFile(list, isin) : null;
        if (path) return { ref: { path }, isin };
      }
      return null;
    },
  },
];

/**
 * A fund's countries and sectors from another issuer's fund on the same index (via 'same', or 'similar' for another
 * maker's index over the same markets); null when none. Only the index's name is sent.
 */
export async function standInFacts(fundName, known, { fetchImpl = fetch, sectorOf = name => name, memo } = {}) {
  const read = async found => {
    const issuer = ISSUERS.find(i => i.id === found.issuer);
    const facts = await issuer.read(found.ref, found.isin, fetchImpl, sectorOf, memo);
    return {
      ...found,
      name: issuer.name,
      facts: facts && (facts.countryWeights || facts.sectorWeights) ? facts : null,
    };
  };
  const index = indexOf(fundName);
  if (!index) return null;
  // What was found before stands only for the index it was found for.
  if (known?.issuer && known.ref && known.index === index) {
    return read({ issuer: known.issuer, ref: known.ref, isin: known.isin ?? null, via: known.via, index });
  }
  let down = null;
  for (const [wanted, via] of [[index, 'same'], ...(SIMILAR.has(index) ? [[SIMILAR.get(index), 'similar']] : [])]) {
    for (const source of STAND_INS) {
      try {
        const found = await source.find(wanted, fetchImpl, memo);
        if (found) return await read({ issuer: source.issuer, ...found, via, index });
      } catch (error) {
        down ??= error;
      }
    }
  }
  if (down) throw down;
  return null;
}

/** The ticker in a broker's or the price service's symbol ("IB01.L" is "IB01"), or null. */
export function tickerOf(symbol) {
  const base = String(symbol ?? '')
    .trim()
    .toUpperCase()
    .split(/[.:\s]/)[0];
  return /^[A-Z0-9]{2,8}$/.test(base) ? base : null;
}

/** Issuers that know their funds by ticker, asked only for a fund whose name carries their brand. */
const BY_TICKER = [
  {
    issuer: 'ishares',
    brand: /\bishares\b/i,
    async find(ticker, fetchImpl) {
      const { site, search, locale } = ISHARES_SITE;
      const query = new URLSearchParams({
        query: ticker,
        site,
        locale: search,
        rows: '5',
        start: '0',
        userType: 'individual',
      });
      const found = await json(fetchImpl, `${ISHARES}/core-search/search/products?${query}`);
      // Only the share class that trades under this very ticker: the search also answers with near misses.
      const fund = (Array.isArray(found?.results) ? found.results : []).find(
        r =>
          Array.isArray(r?.fundTicker) &&
          r.fundTicker.some(t => String(t).toUpperCase() === ticker) &&
          /^\d{1,12}$/.test(String(r?.portfolioId ?? '')),
      );
      return fund ? { ref: { id: String(fund.portfolioId), site, locale }, isin: null } : null;
    },
  },
  {
    issuer: 'spdr',
    brand: /\bspdr\b/i,
    async find(ticker, fetchImpl, memo) {
      const list = await once(memo, 'spdr:funds', () =>
        json(fetchImpl, `${SPDR}/bin/v1/ssmp/fund/fundfinder?${SPDR_FUNDS}`),
      );
      const funds = list?.data?.funds?.etfs?.datas;
      for (const fund of Array.isArray(funds) ? funds : []) {
        const words = String(fund?.keywords ?? '')
          .split(',')
          .map(word => word.trim().toUpperCase());
        if (!words.includes(ticker)) continue;
        const isin = words.find(word => ISIN.test(word));
        const path = isin ? spdrPath(fund) : null;
        if (path) return { ref: { path }, isin };
      }
      return null;
    },
  },
];

/**
 * A fund's countries, sectors and holdings from its issuer, found by its ticker, for a fund held without an ISIN;
 * null when no issuer here has it. Only the ticker is sent, and only to the issuer the fund's name says runs it.
 * Throws when an issuer couldn't be asked.
 */
export async function issuerByTicker(
  symbol,
  fundName,
  known,
  { fetchImpl = fetch, sectorOf = name => name, memo } = {},
) {
  const ticker = tickerOf(symbol);
  if (!ticker) return null;
  const sources = BY_TICKER.filter(
    s => s.brand.test(String(fundName ?? '')) && (!known?.issuer || known.issuer === s.issuer),
  );
  let down = null;
  for (const source of sources) {
    try {
      const found =
        known?.issuer === source.issuer && known.ref
          ? { ref: known.ref, isin: known.isin ?? null }
          : await source.find(ticker, fetchImpl, memo);
      if (!found) continue;
      const issuer = ISSUERS.find(i => i.id === source.issuer);
      const read = await issuer.read(found.ref, found.isin, fetchImpl, sectorOf, memo);
      const facts = read && (read.countryWeights || read.sectorWeights) ? read : null;
      return { issuer: issuer.id, name: issuer.name, ref: found.ref, isin: found.isin, facts };
    } catch (error) {
      down ??= error;
    }
  }
  if (down) throw down;
  return null;
}

/**
 * A fund's countries and sectors from its issuer, or null when no issuer here has it. `memo` shares answers within a
 * run. Throws when an issuer couldn't be asked, so "not found" is never mistaken for "couldn't look".
 */
export async function issuerFacts(isin, known, { fetchImpl = fetch, sectorOf = name => name, memo } = {}) {
  if (!ISIN.test(String(isin ?? ''))) return null;
  const tried = known?.issuer ? ISSUERS.filter(i => i.id === known.issuer) : ISSUERS;
  let down = null;
  for (const issuer of tried) {
    try {
      const ref = known?.issuer === issuer.id && known.ref ? known.ref : await issuer.find(isin, fetchImpl, memo);
      if (!ref) continue;
      const read = await issuer.read(ref, isin, fetchImpl, sectorOf, memo);
      const facts = read && (read.countryWeights || read.sectorWeights) ? read : null;
      return { issuer: issuer.id, name: issuer.name, ref, facts };
    } catch (error) {
      // One issuer being away doesn't stop the next being asked; it only stops "no issuer has it" being the answer.
      down ??= error;
    }
  }
  if (down) throw down;
  return null;
}
