// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How much held funds overlap, and the securities held through more than one holding, from each fund's own lines.
// Only what is held twice leaves the server: a world fund's thousand other lines stay here.

// Short forms that stay in capitals when a name written in capitals is put in ordinary case.
const KEEP = new Set(['ADR', 'AG', 'AB', 'ASA', 'ETF', 'NV', 'PLC', 'REIT', 'SA', 'SE', 'SPA', 'UK', 'US', 'USA']);
/** Issuers write names in capitals ("AMAZON.COM INC"); shown as "Amazon.com Inc". Any other name is kept as it is. */
export function tidyName(name) {
  const text = String(name ?? '');
  if (text !== text.toUpperCase() || !/[A-Z]{2}/.test(text)) return text;
  return text.replace(/[A-Z][A-Z0-9.'-]*/g, word => (KEEP.has(word) ? word : word[0] + word.slice(1).toLowerCase()));
}

/** A fund's holdings by currency, as [code, percent], largest first; lines without a currency stay outside. */
export function currencyMix(lines) {
  const by = new Map();
  for (const [, currency, weight] of lines) {
    if (!/^[A-Z]{3}$/.test(String(currency ?? '')) || !(weight > 0)) continue;
    by.set(currency, (by.get(currency) ?? 0) + weight);
  }
  return [...by].map(([code, weight]) => [code, Number(weight.toFixed(2))]).sort((a, b) => b[1] - a[1]);
}

/** How much two funds hold in common: the smaller weight of every security both hold, summed, in percent. */
export function overlapOf(a, b) {
  const [few, many] = a.length <= b.length ? [a, b] : [b, a];
  const weights = new Map(many.map(line => [line[0], line[2]]));
  let percent = 0;
  let shared = 0;
  for (const [isin, , weight] of few) {
    const other = weights.get(isin);
    if (!other) continue;
    percent += Math.min(weight, other);
    shared++;
  }
  return { percent: Number(percent.toFixed(2)), shared };
}

/**
 * Held funds' overlap. `lines` is each fund's holdings by instrument key ({ lines, source, via, asOf });
 * `funds` the held funds' keys; `direct` the ISINs held otherwise (directly, or in holdings saved by hand). Each fund
 * keeps only the lines held somewhere else too, as [ISIN, percent], and its holdings by currency; `names` names those
 * securities; `pairs` is every two funds with lines, most shared first.
 */
export function fundOverlap(lines, funds, direct = new Set()) {
  const known = [...new Set(funds)].filter(key => Object.hasOwn(lines, key) && lines[key]?.lines?.length);
  const count = new Map();
  for (const key of known) for (const [isin] of lines[key].lines) count.set(isin, (count.get(isin) ?? 0) + 1);
  const elsewhere = isin => count.get(isin) > 1 || direct.has(isin);
  const names = {};
  const out = {};
  for (const key of known) {
    const entry = lines[key];
    const kept = entry.lines.filter(line => elsewhere(line[0]));
    for (const [isin, , , name] of kept) if (name && !Object.hasOwn(names, isin)) names[isin] = tidyName(name);
    out[key] = {
      source: entry.source ?? null,
      via: entry.via ?? null,
      asOf: entry.asOf ?? null,
      count: entry.lines.length,
      currencies: currencyMix(entry.lines),
      lines: kept.map(([isin, , weight]) => [isin, weight]),
    };
  }
  const pairs = [];
  for (let i = 0; i < known.length; i++) {
    for (let j = i + 1; j < known.length; j++) {
      pairs.push({ a: known[i], b: known[j], ...overlapOf(lines[known[i]].lines, lines[known[j]].lines) });
    }
  }
  pairs.sort((x, y) => y.percent - x.percent);
  return { funds: out, names, pairs };
}

/** The overlap of the funds held today, over the contents kept here: saved by hand first, else read from the issuer. */
export function heldOverlap(analytics, providerFacts) {
  // Looked-up lines count only for the ISIN they were read for; saved holdings always stand.
  const isins = analytics.fundIsins();
  const readFor = providerFacts.readFor();
  const lines = Object.fromEntries(
    Object.entries(providerFacts.lines()).filter(
      ([key]) => !Object.hasOwn(readFor, key) || !Object.hasOwn(isins, key) || readFor[key] === isins[key],
    ),
  );
  return fundOverlap(
    { ...lines, ...analytics.savedFundLines() },
    analytics.heldFunds(),
    analytics.isinsHeldOtherwise(),
  );
}
