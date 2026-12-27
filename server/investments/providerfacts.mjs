// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Facts about held instruments from market data providers (sectors, countries, fund charges, announced dividends).
// They fill gaps only: a person's saved facts always win, each fact names its source, and lookups are at most monthly.
import { DAY, utcDay } from '../../shared/core/period.mjs';
import { createFactsRun, issuerKey } from './factsrun.mjs';

export const PROVIDER_FACTS_KEY = 'provider-facts-v1';
const FRESH = 30 * DAY;
const MAX_PER_RUN = 120;
// Bump to read every fund again after a change to what is read from the same answers.
const READS = 6;
const FUNDS = ['ETF', 'Fund'];
// Instruments nobody answered for, in a row, before the service is taken to be away.
const MOST_SILENT = 5;

/**
 * The background job for held instruments: fund issuers first, then Yahoo, Alpha Vantage and Wikidata; personal
 * overrides win.
 */
export function createProviderFacts(
  store,
  {
    yahooFacts,
    providers,
    fetchImpl = fetch,
    now = () => new Date(),
    enabled = () => true,
    pause = 350,
    listings = null,
  },
) {
  const read = () => {
    const v = store.cache.get(PROVIDER_FACTS_KEY);
    return v && v.version === 1 && v.entries && typeof v.entries === 'object' ? v : { version: 1, entries: {} };
  };
  const on = id => (providers ? providers.active().find(p => p.id === id) : id === 'yahoo' ? { id } : null);

  /** The held instruments to ask about: new ones, those last read a month ago, and those not read whole. */
  const waitingFor = (held, state) =>
    held.filter(h => {
      const saved = state.entries[h.key];
      return (
        !saved ||
        now().getTime() - Date.parse(saved.fetchedAt) > FRESH ||
        // A fund read by an earlier version of the reading is read again.
        (FUNDS.includes(h.assetClass) && saved.reads !== READS) ||
        // So is one whose ISIN was corrected since: what was found belongs to the other instrument.
        (Object.hasOwn(saved, 'isin') && saved.isin !== (h.isin ?? null)) ||
        // No facts, and the service may not have answered.
        (!saved.facts && !saved.asked)
      );
    });
  /** What is remembered beside the entries, without what is over a month old. */
  function forget(state) {
    const old = known => now().getTime() - Date.parse(known.at) > FRESH;
    // Where a company is based, so it is asked once a month however many funds hold it.
    state.based ??= {};
    for (const [symbol, known] of Object.entries(state.based)) if (old(known)) delete state.based[symbol];
    // Which issuer runs a fund: kept for good once found, and "none of them" for a month. For a fund no issuer here
    // runs, another issuer's fund on the same index, by the held fund's key.
    state.issuers ??= {};
    state.standIns ??= {};
    for (const saved of [state.issuers, state.standIns]) {
      for (const [key, known] of Object.entries(saved)) if (known.none && old(known)) delete saved[key];
    }
    // A fund's own holdings, by the held fund's key: kept apart from its facts, which every view reads.
    state.lines ??= {};
  }
  /** Instruments no longer held drop out, so the store only ever holds what's in the portfolio. */
  function keepHeld(state, held) {
    const keep = new Set(held.map(h => h.key));
    const funds = new Set(held.map(issuerKey).filter(Boolean));
    for (const saved of [state.entries, state.standIns, state.lines]) {
      for (const key of Object.keys(saved)) if (!keep.has(key)) delete saved[key];
    }
    for (const key of Object.keys(state.issuers)) if (!funds.has(key)) delete state.issuers[key];
  }
  /** One holding's reading as it is kept. */
  function keep(state, r, today) {
    const { h, fund, whole, from, before } = r;
    // Holdings read this time replace the ones kept; a fund read whole without any has none kept.
    if (r.lines) state.lines[h.key] = { ...r.lines, at: now().toISOString() };
    else if (fund && whole) delete state.lines[h.key];
    // A fund not read whole keeps what was known and is read again next run, not half an answer for a month.
    if (!whole && before?.facts) {
      state.entries[h.key] = { ...before, reads: undefined };
      return;
    }
    // Saved even when empty: "looked, nothing known" waits a month like an answer does.
    state.entries[h.key] = {
      fetchedAt: now().toISOString(),
      asked: true,
      isin: h.isin ?? null,
      reads: whole ? READS : undefined,
      ...(from.length
        ? {
            // The same shape as saved facts, so every view reads them alike.
            facts: {
              annualCharge: null,
              constituents: [],
              payments: [],
              ...r.carried,
              ...r.facts,
              asOf: r.dated ?? today,
              reference: [...new Set(from)].join(', '),
            },
          }
        : {}),
    };
  }

  async function refresh(held) {
    if (!enabled()) return { checked: 0, skipped: 'off' };
    const today = utcDay(now());
    const generation = store.generation();
    const state = read();
    const waiting = waitingFor(held, state);
    const due = waiting.slice(0, MAX_PER_RUN);
    // Each holding's listing found by name and currency: a broker's bare symbol can be another market's, or nobody's.
    let listed = {};
    try {
      // Only with the price service on: finding a listing asks it too.
      listed = (listings && on('yahoo') && due.length ? await listings(due) : null) ?? {};
    } catch {
      // Not found this time: each holding's own first guess is asked.
    }
    forget(state);
    const status = new Map();
    const run = createFactsRun({ state, status, yahooFacts, on, fetchImpl, now, today, pause });
    let done = 0;
    let silent = 0; // shares in a row nobody answered for
    let again = 0; // holdings left to be asked about once more
    for (const h of due) {
      if (generation !== store.generation()) break;
      const fund = FUNDS.includes(h.assetClass);
      const kept = state.entries[h.key];
      // Facts found for another ISIN are not kept for this one.
      const before = kept && Object.hasOwn(kept, 'isin') && kept.isin !== (h.isin ?? null) ? undefined : kept;
      if (!before) delete state.lines[h.key];
      // `null` from the finder: no listing's name fits, so none is asked (the bare symbol is one it turned down).
      const unlisted = listed[h.key] === null;
      const listing = unlisted ? null : (listed[h.key] ?? h.listing ?? undefined);
      const r = await run.read(h, { fund, listing, before });
      done++;
      // A share nobody answered for is asked again next run.
      if (!fund && r.unanswered && !r.from.length) {
        // After three silent runs it is noted as unknown and waits its month. Only a first silence counts towards the
        // service being away, so a repeat one can't block the holdings after it.
        const tries = (before?.tries ?? 0) + 1;
        state.entries[h.key] =
          tries >= 3
            ? { ...before, fetchedAt: now().toISOString(), asked: true, tries: undefined }
            : { ...before, tries };
        if (tries < 3) again++;
        if (tries === 1 && !unlisted && ++silent >= MOST_SILENT) break;
        continue;
      }
      if (!r.unanswered) silent = 0;
      keep(state, r, today);
    }
    // Restored or erased meanwhile: what was found belongs to the workspace before.
    if (generation !== store.generation()) return { checked: 0, skipped: 'changed' };
    keepHeld(state, held);
    store.cache.put(PROVIDER_FACTS_KEY, state);
    for (const [id, { ok, error }] of status) providers?.record(id, ok, error);
    // `more`: holdings still waiting (beyond this run's share, or left when the service went quiet).
    return { checked: done, more: waiting.length > done || again > 0 };
  }

  /** Provider facts by instrument key: only entries with an answer. */
  const entries = () =>
    Object.fromEntries(Object.entries(read().entries).flatMap(([k, v]) => (v.facts ? [[k, v.facts]] : [])));
  /** Each held fund's holdings by instrument key: { lines: [ISIN, currency, percent][], asOf, source, via? }. */
  const lines = () => ({ ...(read().lines ?? {}) });
  /** The ISIN each looked-up entry was read for, by instrument key (entries from before this was noted have none). */
  const readFor = () =>
    Object.fromEntries(
      Object.entries(read().entries).flatMap(([k, v]) => (Object.hasOwn(v, 'isin') ? [[k, v.isin]] : [])),
    );
  return { refresh, entries, lines, readFor };
}
