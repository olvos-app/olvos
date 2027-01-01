// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Market data providers: which services may be asked, in what order, with whose key. Keys are sealed and go only to
// their own provider; only symbols are sent, never amounts. OLVOS_PRICES=off stops them all.
import { fail } from '../lib/errors.mjs';
import { isObject, kept, putQuietly } from '../lib/kept.mjs';
import { sealedFor } from '../storage/sealed.mjs';

export const PROVIDERS_KEY = kept('market-providers-v1', 'providers', isObject);

/**
 * Every provider, in default order: price adapters in quoteproviders.mjs, `news` in newsproviders.mjs; a `reader`
 * scores headlines; `optIn` ones stay off until switched on.
 */
export const PROVIDERS = [
  {
    id: 'yahoo',
    name: 'Yahoo Finance',
    region: 'Global',
    covers: ['Stocks', 'ETFs', 'Funds', 'Crypto'],
    key: false,
    url: 'https://finance.yahoo.com/',
    note: 'Unofficial, no key. Prices, price history, search, and facts for holdings you haven’t described: sector, country, fund charges and sector split.',
  },
  {
    id: 'wikidata',
    name: 'Wikidata',
    region: 'Global',
    covers: ['Company country'],
    key: false,
    facts: true,
    url: 'https://www.wikidata.org/',
    note: 'Open data (CC0), no key. The country of a company you hold, looked up by its ISIN at most monthly.',
  },
  {
    id: 'issuers',
    name: 'Fund issuers',
    region: 'Global',
    covers: ['Fund countries', 'Fund sectors'],
    key: false,
    facts: true,
    url: 'https://www.ishares.com/',
    note: 'No key. The countries and sectors of a fund you hold, from the company that runs it (iShares in Europe, Amundi, SPDR), found by its ISIN and read at most monthly. A fund run by someone else takes them from one of these issuers’ funds on the same index, found by the index its name gives.',
  },
  {
    id: 'twelvedata',
    name: 'Twelve Data',
    region: 'Global',
    covers: ['Stocks', 'ETFs', 'Crypto'],
    key: true,
    url: 'https://twelvedata.com/pricing',
    note: 'Free key: 800 requests a day. Listings in Europe and Asia as well as the US.',
  },
  {
    id: 'alphavantage',
    name: 'Alpha Vantage',
    region: 'Global',
    covers: ['Stocks', 'ETFs', 'Fund profiles', 'Announced dividends'],
    key: true,
    url: 'https://www.alphavantage.co/support/#api-key',
    note: 'Free key: 25 requests a day, end-of-day prices. US, Frankfurt (Xetra) and Toronto.',
  },
  {
    id: 'finnhub',
    name: 'Finnhub',
    region: 'US',
    covers: ['Stocks', 'ETFs', 'News'],
    key: true,
    news: true,
    url: 'https://finnhub.io/register',
    note: 'Free key: 60 requests a minute, US listings only. Also a week of company news for US listings. Its plans are for personal use.',
  },
  {
    id: 'marketdata',
    name: 'MarketData.app',
    region: 'US',
    covers: ['Stocks', 'ETFs'],
    key: true,
    url: 'https://www.marketdata.app/',
    note: 'Free key: 100 requests a day, US listings only.',
  },
  {
    id: 'marketaux',
    name: 'Marketaux',
    region: 'Global',
    covers: ['News', 'Sentiment'],
    key: true,
    news: true,
    sentiment: true,
    url: 'https://www.marketaux.com/',
    note: 'Free key, a daily allowance and a few headlines per request. Headlines tagged with a listing, each with a sentiment score for it. No prices. The key travels in the address, the only way it accepts one.',
  },
  {
    id: 'assistant',
    name: 'Your AI assistant',
    region: 'Global',
    covers: ['Sentiment'],
    key: false,
    reader: true,
    optIn: true,
    url: '',
    note: 'Off until you turn it on. Reads the tone of headlines that came without a score, with the model set up in Settings → AI assistant. Sends those headlines and the ticker symbol to that AI provider, nothing else.',
  },
  {
    id: 'metalsdev',
    name: 'Metals.dev',
    region: 'Global',
    covers: ['Gold', 'Silver', 'Platinum', 'Palladium'],
    key: true,
    url: 'https://metals.dev/',
    note: 'Free key, a monthly allowance. Spot prices per troy ounce for holdings named XAU, XAG, XPT or XPD, in their own currency. The key travels in the address, the only way it accepts one.',
  },
];

const ids = new Set(PROVIDERS.map(p => p.id));
const byId = new Map(PROVIDERS.map(p => [p.id, p]));
const MAX_KEY = 200;

/** Saved choices, cleaned: a full order (new providers join at the end), what's switched off, sealed keys, status. */
export function readState(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const saved = Array.isArray(value.order) ? value.order.filter(id => ids.has(id)) : [];
  const order = [...new Set([...saved, ...PROVIDERS.map(p => p.id)])];
  const off = Array.isArray(value.off) ? value.off.filter(id => ids.has(id) && !byId.get(id).optIn) : [];
  // Opt-in providers are on only when named here: leaving one out of `off` never switches it on.
  const on = Array.isArray(value.on) ? [...new Set(value.on.filter(id => byId.get(id)?.optIn))] : [];
  const keys =
    value.keys && typeof value.keys === 'object'
      ? Object.fromEntries(Object.entries(value.keys).filter(([id, k]) => ids.has(id) && typeof k === 'string'))
      : {};
  const status = value.status && typeof value.status === 'object' ? value.status : {};
  return { order, off, keys, status, on };
}

export function createProviders(store) {
  const state = () => {
    const saved = readState(store.cache.get(PROVIDERS_KEY));
    // Which ones were switched off isn't known then: none is asked.
    return store.cache.unreadable?.(PROVIDERS_KEY) ? { ...saved, off: [...ids] } : saved;
  };
  const save = next => store.cache.put(PROVIDERS_KEY, next);
  const purpose = sealedFor.market;
  const keyOf = (id, s = state()) => {
    if (!s.keys[id]) return null;
    try {
      return store.auth.open(s.keys[id], purpose(id));
    } catch {
      return null; // sealed on another installation (a restored backup): ask for it again
    }
  };
  const usable = (id, s = state()) =>
    byId.get(id).optIn ? s.on.includes(id) : !s.off.includes(id) && (!byId.get(id).key || keyOf(id, s) !== null);

  return {
    /** Providers to ask, in order, with their keys. */
    active() {
      const s = state();
      return s.order
        .filter(id => usable(id, s))
        .map(id => ({ ...byId.get(id), apiKey: byId.get(id).key ? keyOf(id, s) : null }));
    },
    /** What Settings shows: no keys, only whether one is saved. */
    list() {
      const s = state();
      return s.order.map(id => {
        const p = byId.get(id);
        return {
          id,
          name: p.name,
          region: p.region,
          covers: p.covers,
          needsKey: p.key,
          hasKey: p.key ? keyOf(id, s) !== null : false,
          on: usable(id, s),
          switchedOff: p.optIn ? !s.on.includes(id) : s.off.includes(id),
          optIn: Boolean(p.optIn),
          url: p.url,
          note: p.note,
          status: s.status[id] ?? null,
        };
      });
    },
    /** Order and on/off; a keyed provider needs its key. `on` lists every opt-in provider switched on, each time. */
    configure({ order, off, on } = {}) {
      const s = state();
      if (order !== undefined) {
        if (!Array.isArray(order) || order.some(id => !ids.has(id))) {
          throw fail('Unknown provider.');
        }
        s.order = [...new Set([...order, ...s.order])];
      }
      if (off !== undefined) {
        if (!Array.isArray(off) || off.some(id => !ids.has(id))) {
          throw fail('Unknown provider.');
        }
        s.off = [...new Set(off)].filter(id => !byId.get(id).optIn);
      }
      if (on !== undefined) {
        if (!Array.isArray(on) || on.some(id => !byId.get(id)?.optIn)) {
          throw fail('Unknown provider.');
        }
        s.on = [...new Set(on)];
      }
      save(s);
      return this.list();
    },
    /** Save or remove a provider's key. Saving one switches the provider on. */
    setKey({ id, key }) {
      if (!byId.get(id)?.key) throw fail('This provider has no key.');
      const s = state();
      const text = typeof key === 'string' ? key.trim() : '';
      if (key !== null && (!text || text.length > MAX_KEY || /\s/.test(text))) {
        throw fail('Paste the key exactly as the provider shows it.');
      }
      if (key === null) {
        delete s.keys[id];
      } else {
        s.keys[id] = store.auth.seal(text, purpose(id));
        s.off = s.off.filter(x => x !== id);
      }
      delete s.status[id];
      save(s);
      return this.list();
    },
    /** The last answer from a provider: when, and whether it worked. Errors are short and never include the key. */
    record(id, ok, error = null) {
      const s = state();
      const next = { at: new Date().toISOString(), ok, ...(ok ? {} : { error: String(error).slice(0, 120) }) };
      // The same answer within the hour isn't written again: every write here drops the remembered answers.
      const last = s.status[id];
      if (
        last &&
        last.ok === next.ok &&
        (last.error ?? null) === (next.error ?? null) &&
        Date.parse(next.at) - Date.parse(last.at) < 3_600_000
      ) {
        return;
      }
      s.status[id] = next;
      putQuietly(store, PROVIDERS_KEY, s);
    },
  };
}
