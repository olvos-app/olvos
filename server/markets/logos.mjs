// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Logos for holdings and sources, fetched by this server and cached, so the page's CSP stays 'self'. Only raster
// images are accepted: an SVG served from this origin could run script.
import { lookup } from 'node:dns/promises';

import { ISIN, isIsin } from '../../shared/core/identifiers.mjs';
import { DAY } from '../../shared/core/period.mjs';
import { viewerKey } from '../access/viewer.mjs';
import { EXCHANGE_SUFFIX } from '../lib/exchanges.mjs';
import { readBytes } from '../lib/http.mjs';
import { publicAddress, publicFetch } from '../lib/netguard.mjs';

const FOUND_MS = 30 * DAY;
const MISSING_MS = 7 * DAY; // try again later: new listings get logos
const RETRY_MS = 10 * 60_000; // after a fetch that failed for now
/** How many logos are downloaded at the same time. */
const LOOKUPS = 6;
const MAX_BYTES = 500_000;
// Connects to the very address it checked, so a name can't answer differently the second time.
const GUARDED = publicFetch(fetch);

const SIGNATURES = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46]],
  ['image/x-icon', [0x00, 0x00, 0x01, 0x00]],
];
const sniff = bytes => SIGNATURES.find(([, sig]) => sig.every((b, i) => bytes[i] === b))?.[0] ?? null;

const SYMBOL = /^[A-Z0-9][A-Z0-9.\-^=]{0,19}$/;
// The logo services know a Frankfurt listing by its Xetra ticker, and more brokers' codes than the price feed needs.
const SUFFIX = {
  ...EXCHANGE_SUFFIX,
  XFRA: '.DE',
  FWB: '.DE',
  FWB2: '.DE',
  XETRA: '.DE',
  GETTEX: '.DE',
  TGATE: '.DE',
  LSEIOB1: '.L',
  VIRTX: '.SW',
  SWX: '.SW',
  VENTURE: '.V',
  XTSX: '.V',
  TSEJ: '.T',
  CPH: '.CO',
  KFB: '.CO',
  OSE: '.OL',
  HEX: '.HE',
  BVL: '.LS',
  ISED: '.IR',
  WSE: '.WA',
  XWAR: '.WA',
};
const suffixFor = exchange => SUFFIX[String(exchange || '').toUpperCase()] ?? '';

/**
 * Broker tickers as logo services write them: eToro's `.RTH`, `.US` and `.24-7` are the US listing, `.NV` Amsterdam,
 * `.ZU` Zurich; Hong Kong drops leading zeros (01211.HK → 1211.HK); an underscore is a dash.
 */
export function normalTicker(symbol) {
  const s = String(symbol || '')
    .trim()
    .slice(0, 100) // longer than any, and short enough for the patterns below
    .toUpperCase()
    .replace(/_/g, '-');
  return s
    .replace(/\.(RTH|US|24-7)$/, '')
    .replace(/\.NV$/, '.AS')
    .replace(/\.ZU$/, '.SW')
    .replace(/^0+(\d{4,})\.HK$/, '$1.HK');
}
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Candidate URLs for a logo, in order of preference. Returns null for input that isn't a valid key. */
export function logoSources(type, rawId, { isin, exchange } = {}) {
  const id = String(rawId || '').trim();
  if (type === 'security') {
    // ISIN identifies the security globally; a ticker alone can refer to unrelated listings.
    const symbol = normalTicker(id);
    const validIsin = ISIN.test(String(isin || ''));
    if (!SYMBOL.test(symbol) && !validIsin) return null;
    const urls = [];
    if (validIsin) urls.push(`https://assets.parqet.com/logos/isin/${isin}?format=png`);
    if (SYMBOL.test(symbol)) {
      const suffix = suffixFor(exchange);
      const qualified = suffix && !symbol.includes('.') ? symbol + suffix : symbol;
      urls.push(...logoSources('ticker', qualified));
    }
    return [...new Set(urls)];
  }
  if (type === 'ticker') {
    const symbol = id.toUpperCase();
    if (!SYMBOL.test(symbol)) return null;
    return [`https://financialmodelingprep.com/image-stock/${encodeURIComponent(symbol)}.png`];
  }
  if (type === 'crypto') {
    const asset = id.toLowerCase();
    if (!/^[a-z0-9]{1,15}$/.test(asset)) return null;
    return [`https://assets.coincap.io/assets/icons/${asset}@2x.png`];
  }
  if (type === 'url') {
    // An image address given by a source (e.g. a bank's logo): https on a public hostname only.
    let url;
    try {
      url = new URL(id);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !DOMAIN.test(url.hostname)) {
      return null;
    }
    return [url.toString()];
  }
  if (type === 'domain') {
    let host = id.toLowerCase();
    try {
      if (host.includes('/')) host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
    } catch {
      return null;
    }
    host = host.replace(/^www\./, '');
    if (!DOMAIN.test(host)) return null;
    // Then the provider's own site (no third party involved).
    return [
      `https://${host}/apple-touch-icon.png`,
      `https://www.${host}/apple-touch-icon.png`,
      `https://icons.duckduckgo.com/ip3/${host}.ico`,
      `https://${host}/favicon.ico`,
    ];
  }
  return null;
}

export function createLogos(
  store,
  {
    enabled = () => true,
    fetchImpl = GUARDED,
    now = () => Date.now(),
    // Where a host name leads. With a stand-in for the network (tests) no name is looked up for real.
    addressesOf = fetchImpl === GUARDED
      ? host => lookup(host, { all: true })
      : async () => [{ address: '93.184.216.34' }],
  } = {},
) {
  const inflight = new Map();
  const later = new Map(); // key → when a fetch that failed may be tried again
  let renewing = 0; // kept logos being fetched again behind requests

  // Public HTTPS on a host that resolves only to public addresses: hosts come from outside content, so neither they
  // nor their redirects may reach this machine or its network.
  async function publicUrl(value) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !DOMAIN.test(host)) return null;
    if (/\.(local|localhost|lan|internal|intranet|home|corp|test|invalid|example|arpa)$/.test(host)) return null;
    try {
      const addresses = await addressesOf(host);
      return addresses.length && addresses.every(a => publicAddress(a.address)) ? url : null;
    } catch {
      return null;
    }
  }
  /** { type, bytes } when found; 'missing' when the service says there's no logo; 'failed' otherwise. */
  async function download(start) {
    try {
      // The address exactly as it was asked for goes out first; only a redirect's target is rebuilt.
      let url = (await publicUrl(start)) && start;
      let response = null;
      // Redirects are followed by hand, a few at most, each checked like the first address.
      for (let hop = 0; url && hop < 4; hop++) {
        response = await fetchImpl(url.toString(), {
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
          headers: { Accept: 'image/*' },
        });
        const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
        if (!next) break;
        const target = new URL(next, url).toString();
        url = (await publicUrl(target)) && target;
        response = null;
      }
      if (!url || !response) return 'missing';
      if (response.status === 404 || response.status === 410) return 'missing';
      if (!response.ok) return 'failed'; // rate limits and outages are not "no logo"
      // Read no further than a logo can be.
      const bytes = await readBytes(response, MAX_BYTES).catch(() => null);
      if (!bytes?.length) return 'missing';
      const type = sniff(bytes);
      // Tiny images are usually "no logo" placeholders.
      return type && bytes.length > 120 ? { type, bytes } : 'missing';
    } catch {
      return 'failed';
    }
  }

  // Logos a broker supplied, by ticker. Kept per viewer, so asking for one says nothing about what others hold.
  let brokerIndex = { revision: null, bySymbol: new Map() };
  function brokerLogos(symbol) {
    const revision = `${store.dataRevision()}:${viewerKey()}`;
    if (brokerIndex.revision !== revision) {
      const bySymbol = new Map();
      for (const connection of store.sources.list()) {
        for (const position of store.sources.details(connection.id)?.positions ?? []) {
          if (typeof position.symbol !== 'string' || typeof position.logo !== 'string') continue;
          // A coin's logo never stands for a share with the same ticker; coins have their own lookup.
          if (position.assetClass === 'Crypto') continue;
          if (!logoSources('url', position.logo)) continue; // https on a public host only
          const key = position.symbol.toUpperCase();
          if (!bySymbol.has(key)) bySymbol.set(key, position.logo);
        }
      }
      brokerIndex = { revision, bySymbol };
    }
    const found = brokerIndex.bySymbol.get(String(symbol).toUpperCase());
    return found ? [found] : [];
  }
  // The image addresses this workspace's own records hold: an account's logo, and the picture of an investor it copies.
  // Per viewer, as above, and read once per change: every row of a list asks.
  let givenIndex = { revision: null, addresses: new Set() };
  /** Whether a record the viewer can see holds this address; the logo route asks for no other. */
  function given(address) {
    const revision = `${store.dataRevision()}:${viewerKey()}`;
    if (givenIndex.revision !== revision) {
      const addresses = new Set(store.accounts().accounts.map(a => a.logo));
      for (const connection of store.sources.list()) {
        const details = store.sources.details(connection.id);
        for (const part of [details, ...(details?.accounts ?? [])]) {
          for (const copied of part?.copies ?? []) addresses.add(copied?.avatar);
        }
      }
      givenIndex = { revision, addresses };
    }
    return typeof address === 'string' && givenIndex.addresses.has(address);
  }
  /** Where to look for a security's logo, most exact first; no name matching, so another company's can't appear. */
  function securityCandidates(id, extra) {
    const base = logoSources('security', id, extra);
    if (!base && !brokerLogos(id).length) return null;
    const isin = String(extra.isin || '');
    const listed =
      isIsin(isin) && store.catalogue
        ? store.catalogue
            .find(isin, 5)
            .filter(a => a.isin === isin)
            .flatMap(a => logoSources('ticker', a.symbol) ?? [])
        : [];
    const ticker = (base ?? []).filter(u => !u.includes('/isin/'));
    const byIsin = (base ?? []).filter(u => u.includes('/isin/'));
    return [...new Set([...brokerLogos(id), ...byIsin, ...listed, ...ticker])];
  }

  async function resolve(type, id, extra) {
    // Bump the version to retry cached misses after a change to where logos are looked for.
    // One found at a broker's own address is kept under it, so only who holds it there is shown it.
    const broker =
      type === 'security'
        ? brokerLogos(id)
            .map(address => `~${address}`)
            .join('')
        : '';
    const key = `v5:${type}:${type === 'url' ? String(id) : String(id).toLowerCase()}${extra.isin ? `:${extra.isin}` : ''}${extra.exchange ? `@${String(extra.exchange).toLowerCase()}` : ''}${broker}`;
    const cached = store.logos.get(key);
    if (cached && now() - cached.fetchedAt < (cached.type ? FOUND_MS : MISSING_MS)) return cached.type ? cached : null;
    if (!enabled()) return cached?.type ? cached : null;
    // After a fetch that failed for now, it is left alone for a while: each page showing it would only wait in turn.
    if ((later.get(key) ?? 0) > now()) return cached?.type ? cached : null;
    // A logo kept past its time is still the logo: it shows at once, and is fetched again behind the request.
    if (cached?.type) {
      if (!inflight.has(key) && renewing < 4) {
        // A few at a time: a page of logos that all ran out on the same day must not ask for them all at once.
        renewing++;
        void fetchLogo(key, type, id, extra)
          .catch(() => {})
          .finally(() => renewing--);
      }
      return cached;
    }
    return inflight.get(key) ?? fetchLogo(key, type, id, extra);
  }

  // Six downloads at once, whoever asks: a long list seen for the first time waits its turn instead of asking the logo
  // services for everything together. A logo lines up again for each place it is looked for, so one whose services
  // don't answer holds the others up for one try, never for its whole list.
  let looking = 0;
  const waiting = [];
  async function turn() {
    if (looking < LOOKUPS) looking++;
    else await new Promise(resolve => waiting.push(resolve));
  }
  function turnOver() {
    // The turn passes straight to the next in line, so the count never dips below what is under way.
    const next = waiting.shift();
    if (next) next();
    else looking--;
  }

  function fetchLogo(key, type, id, extra) {
    const job = (async () => {
      const urls = type === 'security' ? securityCandidates(id, extra) : logoSources(type, id, extra);
      if (!urls) return null;
      return look(key, urls, store.generation());
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }
  /** `generation`: the workspace it was asked for; one replaced since keeps nothing from it. */
  async function look(key, urls, generation) {
    let found = null;
    let failed = false;
    for (const url of urls) {
      await turn();
      let result;
      try {
        // Turned off, or the workspace replaced, while it waited: nothing more is asked, and nothing is remembered.
        if (!enabled() || generation !== store.generation()) return null;
        result = await download(url);
      } finally {
        turnOver();
      }
      if (typeof result === 'object') {
        found = result;
        break;
      }
      if (result === 'failed') failed = true;
    }
    // Remember a logo, or a definite "no logo"; after a temporary failure, try again in a while.
    if ((found || !failed) && generation === store.generation()) {
      store.logos.put(key, { type: found?.type ?? null, bytes: found?.bytes ?? null, fetchedAt: now() });
    } else if (!found) {
      if (later.size > 2000) later.clear();
      later.set(key, now() + RETRY_MS);
    }
    return found ? { ...found, fetchedAt: now() } : null;
  }

  // Stories' pictures: many, and soon stale, so they are held in memory for a while and never written to the database.
  const pictures = new Map();
  const PICTURES_KEPT = 300;
  async function picture(address) {
    const kept = pictures.get(address);
    if (kept) return kept.found;
    if (!enabled()) return null;
    const result = await download(address);
    const found = typeof result === 'object' ? { ...result, fetchedAt: now() } : null;
    if (result !== 'failed') {
      pictures.set(address, { found });
      if (pictures.size > PICTURES_KEPT) pictures.delete(pictures.keys().next().value);
    }
    return found;
  }

  return {
    /** A story's picture: { type, bytes } or null. The caller decides which addresses may be asked for. */
    picture,
    given,
    /** { type, bytes } or null (no logo: the app shows initials). */
    async get(type, id, extra = {}) {
      const clean = {
        isin: ISIN.test(String(extra.isin || '')) ? extra.isin : undefined,
        exchange: /^[A-Z0-9.]{1,20}$/i.test(String(extra.exchange || '')) ? extra.exchange : undefined,
      };
      if (!logoSources(type, id, clean)) return null;
      return resolve(type, id, clean);
    },
  };
}
