// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One run of asking about held instruments: the fund's issuer first, then the price service, Alpha Vantage and Wikidata,
// spaced out and each left alone for the rest of the run once it stops answering. providerfacts.mjs keeps the answers.
import { countryCode } from '../../shared/core/countries.mjs';
import { readText } from '../lib/http.mjs';
import { AV_SUFFIX } from '../markets/quoteproviders.mjs';
import { UA } from '../operations/useragent.mjs';
import {
  avSector,
  compact,
  countryFromWikidata,
  factsFromAlphaVantage,
  factsFromYahoo,
  paymentsFromAlphaVantage,
  weights,
} from './factformats.mjs';
import { issuerByTicker, issuerFacts, standInFacts, tickerOf } from './fundissuers.mjs';

// A fund's regions from its largest holdings: how many per fund, and how many companies one run may ask about.
const TOP_HOLDINGS = 10;
const TOP_LOOKUPS_PER_RUN = 40;
const AV_PER_RUN = 8; // the free key allows 25 requests a day
const MOST_FAILURES = 3; // in a row, before a service is left for the next run
// A fund held without an ISIN is remembered at its issuer by its whole listing (symbol, exchange and currency, as a
// broker may send them apart): "ABCD.L" and "ABCD.DE" can be two funds.
const tickerKey = h =>
  tickerOf(h.symbol)
    ? `ticker:${[h.symbol, h.exchange, h.currency]
        .map(part =>
          String(part ?? '')
            .trim()
            .toUpperCase(),
        )
        .join(':')}`
    : null;
/** The key a fund's issuer is remembered under: its ISIN, or its whole listing for a fund held without one. */
export const issuerKey = h => h.isin || tickerKey(h);

/** What one holding's answers add up to so far. The first answer to say something stands. */
function reading(h, fund, before) {
  const facts = {};
  const from = [];
  return {
    h,
    fund,
    before,
    facts,
    from,
    whole: true, // everything a fund is read for could be read this time
    unanswered: false, // not answering isn't knowing nothing: only the second is worth remembering for a month
    lines: null, // the fund's holdings, from its issuer or a stand-in
    dated: null,
    carried: {},
    partSectors: null, // an issuer's list that leaves a part out waits for a fuller one
    fill(found, name) {
      if (!found) return;
      let used = false;
      for (const [k, v] of Object.entries(found)) {
        if (facts[k] === undefined && v !== null && !(Array.isArray(v) && !v.length)) {
          facts[k] = v;
          used = true;
        }
      }
      if (used) from.push(name);
    },
    missing: () => (fund ? !facts.annualCharge || !facts.sectorWeights : !facts.sector || !facts.country),
  };
}

/**
 * The run's questions, over the saved `state` it adds to: `based` (where a company is), `issuers` (which one runs a
 * fund) and `standIns` (another issuer's fund on the same index). `status` takes how each service answered.
 */
export function createFactsRun({ state, status, yahooFacts, on, fetchImpl, now, today, pause }) {
  const breath = () => new Promise(done => setTimeout(done, pause));
  const at = () => now().toISOString();
  const memo = new Map(); // an issuer's answer that covers many funds, asked once in this run
  const av = on('alphavantage');
  let issuersAsked = 0;
  let issuersFailed = 0;
  let lookedUp = 0;
  let lookupsFailed = 0;
  let priced = 0;
  let avLeft = AV_PER_RUN;
  let avDown = false;
  let wikiDown = false;

  /**
   * Asks an issuer about a fund, starting from the place remembered in `saved`, and remembers where it was found
   * (`placeOf`), or that none has it. Couldn't be asked: what was known is kept and it is read next run; a remembered
   * place that keeps failing is looked for afresh.
   */
  async function askIssuer(r, saved, key, find, placeOf) {
    // After a few unreachable issuers in a row, the rest wait for the next run rather than keep a lesser answer.
    if (issuersFailed >= MOST_FAILURES) {
      r.whole = false;
      return null;
    }
    const known = saved[key];
    try {
      if (issuersAsked++ && pause) await breath();
      const answer = await find(known?.issuer ? known : null, { fetchImpl, sectorOf: avSector, memo });
      saved[key] = placeOf(answer) ?? { none: true, at: at() };
      issuersFailed = 0;
      status.set('issuers', { ok: true });
      return answer;
    } catch (error) {
      issuersFailed++;
      r.whole = false;
      if (known?.issuer) {
        const failed = (known.failed ?? 0) + 1;
        if (failed >= MOST_FAILURES) delete saved[key];
        else saved[key] = { ...known, failed };
      }
      status.set('issuers', { ok: false, error: error?.message });
      return null;
    }
  }
  /** An issuer's countries, and its sectors when they cover the fund. */
  function takeIssuer(r, facts, name) {
    const sectors = facts.sectorWeights;
    const covered = (sectors ?? []).reduce((sum, w) => sum + w.weight, 0);
    r.fill({ countryWeights: facts.countryWeights, sectorWeights: covered >= 95 ? sectors : null }, name);
    if (sectors && covered < 95) r.partSectors = { sectors, name };
    r.dated = facts.asOf;
  }
  /** The issuer first: it knows the whole fund, so what it says of its countries stands before any other answer. */
  async function askOwnIssuer(r) {
    const { h } = r;
    const key = issuerKey(h);
    if (!r.fund || !key || !on('issuers') || state.issuers[key]?.none) return;
    const answer = await askIssuer(
      r,
      state.issuers,
      key,
      (known, asked) => (h.isin ? issuerFacts(h.isin, known, asked) : issuerByTicker(h.symbol, h.name, known, asked)),
      found => found && { issuer: found.issuer, ref: found.ref, ...(found.isin ? { isin: found.isin } : {}) },
    );
    if (!answer?.facts) return;
    if (answer.facts.lines) {
      // Its own issuer speaks for it now, unless the lines it holds aren't what it follows.
      delete state.standIns[h.key];
      r.lines = { lines: answer.facts.lines, asOf: answer.facts.asOf, source: answer.name };
    }
    takeIssuer(r, answer.facts, answer.name);
  }
  /**
   * A fund none of them runs: another issuer's fund on the same index says where it is invested, labelled as such. So
   * does one whose issuer gave its countries but no holdings of its own (a fund on a swap): then only the stand-in's
   * holdings are taken.
   */
  async function askStandIn(r) {
    const { h, facts } = r;
    if (!r.fund || !h.name || !on('issuers') || !r.whole || state.standIns[h.key]?.none) return;
    const key = issuerKey(h);
    const linesOnly = Boolean(facts.countryWeights) && !r.lines;
    if (!linesOnly && (facts.countryWeights || (key && !state.issuers[key]?.none))) return;
    const answer = await askIssuer(
      r,
      state.standIns,
      h.key,
      (known, asked) => standInFacts(h.name, known, asked),
      // Kept only when it says what was asked; otherwise looked for again in a month.
      found =>
        (linesOnly ? found?.facts?.lines : found?.facts?.countryWeights)
          ? { issuer: found.issuer, ref: found.ref, isin: found.isin, via: found.via, index: found.index }
          : null,
    );
    if (!answer?.facts) return;
    const source = `${answer.name} (${answer.via === 'similar' ? 'a similar index' : 'the same index'})`;
    if ((linesOnly || answer.facts.countryWeights) && answer.facts.lines) {
      r.lines = { lines: answer.facts.lines, asOf: answer.facts.asOf, source, via: answer.via };
    }
    if (!linesOnly && answer.facts.countryWeights) takeIssuer(r, answer.facts, source);
  }

  /** A company's country code, null when the service doesn't say, or `undefined` when it couldn't be asked. */
  async function countryOf(symbol) {
    if (Object.hasOwn(state.based, symbol)) return state.based[symbol].code;
    if (lookedUp >= TOP_LOOKUPS_PER_RUN || lookupsFailed >= MOST_FAILURES) return undefined;
    if (lookedUp++ && pause) await breath();
    try {
      const answer = await yahooFacts({ symbol });
      if (!answer?.data) throw Error('no answer');
      lookupsFailed = 0;
      const code = countryCode(answer.data.country ?? '') || null;
      state.based[symbol] = { code, at: at() };
      return code;
    } catch {
      lookupsFailed++;
      return undefined;
    }
  }
  /** Countries of a fund's largest holdings, never scaled up; `complete` is false when one couldn't be asked. */
  async function countriesOfTop(top) {
    const byCountry = new Map();
    let complete = true;
    for (const holding of top.slice(0, TOP_HOLDINGS)) {
      if (!holding?.symbol || !(Number(holding.weight) > 0)) continue;
      const code = await countryOf(holding.symbol);
      if (code === undefined) complete = false;
      else if (code) byCountry.set(code, (byCountry.get(code) ?? 0) + Number(holding.weight));
    }
    return { complete, weights: weights([...byCountry].map(([name, weight]) => ({ name, weight }))) };
  }
  /**
   * The price service not answering: a fund is read again next time, unless its issuer already answered and it was
   * read before; then the issuer's answer is kept with the known charge and sectors.
   */
  function missed(r) {
    const known = r.before?.facts;
    if (!r.facts.countryWeights || !known) {
      r.whole = false;
      return;
    }
    r.carried = compact({
      annualCharge: known.annualCharge,
      sectorWeights: known.sectorWeights?.length ? known.sectorWeights : null,
    });
  }
  async function askYahoo(r, listing) {
    if (!on('yahoo') || !listing) return;
    try {
      // One after another with a breath between: asked all at once, the service stops answering.
      if (priced++ && pause) await breath();
      const answer = await yahooFacts({ symbol: listing });
      r.unanswered = !answer?.data && answer?.stale !== false;
      r.fill(factsFromYahoo(answer?.data ?? null, r.fund), 'Yahoo Finance');
      if (!r.fund) return;
      if (!answer?.data) missed(r);
      // Only for a fund whose issuer didn't say: its regions as far as its largest holdings go.
      if (!r.facts.countryWeights) {
        const regions = await countriesOfTop(answer?.data?.holdings ?? []);
        if (regions.complete) r.fill({ countryWeights: regions.weights }, 'Yahoo Finance');
        else r.whole = false;
      }
    } catch {
      // No answer this time: a fund is read again on the next run, and what was known of it is kept.
      r.unanswered = true;
      if (r.fund) missed(r);
    }
  }

  async function alphaVantage(fn, symbol) {
    avLeft--;
    const query = new URLSearchParams({ function: fn, symbol, apikey: av.apiKey });
    const r = await fetchImpl(`https://www.alphavantage.co/query?${query}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json', 'User-Agent': UA },
    });
    if (!r.ok) throw Error(`Unavailable (${r.status}).`);
    const text = await readText(r, 400_000, 'Unexpected answer.');
    const body = JSON.parse(text);
    if (body.Note || body.Information) throw Error('Rate limit reached.');
    return body;
  }
  async function askAlphaVantage(r) {
    const { h, fund } = r;
    const suffix = AV_SUFFIX[h.currency];
    if (!av || avDown || avLeft <= 0 || !h.symbol || suffix === undefined || (fund && !r.missing())) return;
    const symbol = String(h.symbol).split('.')[0] + suffix;
    try {
      if (r.missing()) {
        const answer = await alphaVantage(fund ? 'ETF_PROFILE' : 'OVERVIEW', symbol);
        r.fill(factsFromAlphaVantage(answer, fund), 'Alpha Vantage');
      }
      if (!fund && avLeft > 0) {
        const payments = paymentsFromAlphaVantage(await alphaVantage('DIVIDENDS', symbol), h.currency, today);
        if (payments?.length) r.fill({ payments }, 'Alpha Vantage');
      }
      status.set('alphavantage', { ok: true });
    } catch (error) {
      avDown = true;
      status.set('alphavantage', { ok: false, error: error?.message });
    }
  }
  async function askWikidata(r) {
    if (r.fund || r.facts.country || !r.h.isin || wikiDown || !on('wikidata')) return;
    try {
      r.fill({ country: await countryFromWikidata(r.h.isin, fetchImpl) }, 'Wikidata');
      status.set('wikidata', { ok: true });
    } catch (error) {
      wikiDown = true;
      status.set('wikidata', { ok: false, error: error?.message });
    }
  }

  return {
    /**
     * Everything the services say about one holding. `listing` is where the price service has it, null when no
     * listing's name fits; `before` is what was known.
     */
    async read(h, { fund, listing, before }) {
      const r = reading(h, fund, before);
      await askOwnIssuer(r);
      await askStandIn(r);
      if (listing === null) r.unanswered = true;
      await askYahoo(r, listing);
      await askAlphaVantage(r);
      // No fuller sector list came: the issuer's, as far as it goes.
      if (r.partSectors) r.fill({ sectorWeights: r.partSectors.sectors }, r.partSectors.name);
      await askWikidata(r);
      return r;
    },
  };
}
