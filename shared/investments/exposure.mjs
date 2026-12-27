// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dated holding facts drive exposure and overlap; fund constituents replace a fund's wrapper, never add to totals.
import { currencyOfCountry } from '../core/countries.mjs';
import { plainAmount, toAmount } from '../core/domain.mjs';

export const FUNDS = ['ETF', 'Fund'];
// A sector or country doesn't describe these, so a missing one isn't a gap in your research.
const NOT_APPLICABLE = ['Cash', 'Crypto', 'Metal', 'Commodity', 'Forex', 'Index'];
const isFund = h => FUNDS.includes(h.assetClass);
// A fund earning the overnight rate, or a money market fund, is cash in all but name: no sector, country or holdings to
// know, and nothing missing when there are none.
const CASH_LIKE = /\bovernight\b|\bmoney market\b|\bov\.\s?rate\b|€str|\b(estr|sofr|sonia|saron)\b/i;
export const cashLike = h => isFund(h) && CASH_LIKE.test(String(h.name ?? ''));
// The currency a cash-like fund holds, from its name: the rate it earns names it, or the code itself does.
const RATES = { '€STR': 'EUR', ESTR: 'EUR', SOFR: 'USD', SONIA: 'GBP', SARON: 'CHF' };
const nameCurrency = name => {
  const text = String(name ?? '').toUpperCase();
  const rate = Object.keys(RATES).find(word => text.includes(word));
  if (rate) return RATES[rate];
  const codes = [...new Set(text.match(/\b(EUR|USD|GBP|CHF|JPY)\b/g) ?? [])];
  return codes.length === 1 ? codes[0] : null;
};

/**
 * Bucket kinds: known; unknown (could have an answer, none saved); not-applicable; not-itemised (account value
 * outside these holdings).
 */
function buckets() {
  const rows = new Map();
  return {
    add(name, kind, value, holding) {
      if (value <= 0) return;
      const id = `${kind}:${name}`;
      const row = rows.get(id) ?? { name, kind, value: 0, contributors: new Map() };
      row.value += value;
      if (holding) {
        const part = row.contributors.get(holding.key) ?? { key: holding.key, name: holding.name, value: 0, holding };
        part.value += value;
        row.contributors.set(holding.key, part);
      }
      rows.set(id, row);
    },
    rows: () =>
      [...rows.values()]
        .map(r => ({ ...r, contributors: [...r.contributors.values()].sort((a, b) => b.value - a.value) }))
        .sort((a, b) => Number(a.kind !== 'known') - Number(b.kind !== 'known') || b.value - a.value),
  };
}

/** Holdings without saved facts that facts would help most, largest first. */
export function factGaps(holdings) {
  return holdings
    .filter(h => h.positions > 0 && !h.facts && !NOT_APPLICABLE.includes(h.assetClass) && !cashLike(h))
    .sort((a, b) => b.value - a.value);
}

/**
 * `overlap` (optional) is the server's fund overlap: each fund's lines held somewhere else too, by instrument key.
 * A fund's saved contents stand before them.
 * @param {any[]} holdings
 * @param {number} total
 * @param {{ funds: Record<string, { lines: [string, number][], currencies?: [string, number][], asOf?: string | null, via?: string | null }>, names?: Record<string, string> } | null} [overlap]
 */
export function exposureOf(holdings, total, overlap = null) {
  const sectors = buckets(),
    countries = buckets(),
    currencies = buckets(),
    underlying = new Map();
  let charged = 0,
    fundValue = 0,
    rated = 0,
    annualCost = 0;
  const describe = (map, field, h) => {
    const answer = h.facts?.[field];
    if (answer && !isFund(h)) map.add(answer, 'known', h.value, h);
    else if (NOT_APPLICABLE.includes(h.assetClass)) map.add('Not applicable', 'not-applicable', h.value, h);
    else map.add('Unknown', 'unknown', h.value, h);
  };
  // `lines`: the issuer's holdings the route was read from, with their own date and whether a fund on the same (or a
  // similar) index stood in for this one.
  const addUnderlying = (isin, name, value, h, route, lines = null) => {
    const row = underlying.get(isin) || { key: isin, name, value: 0, via: [], originKeys: [], routes: [] };
    // What you hold it as yourself names it best.
    if (route === 'direct') row.name = name;
    row.value += value;
    row.via.push(h.name);
    row.originKeys.push(h.key);
    row.routes.push({
      kind: route,
      holding: h,
      name: h.name,
      value,
      asOf: lines ? (lines.asOf ?? null) : (h.facts?.asOf ?? null),
      standIn: lines?.via ?? null,
    });
    underlying.set(isin, row);
  };
  // The unlisted rest of a fund stays unknown rather than being spread over its known countries.
  const fundCountries = h => {
    let known = 0;
    for (const w of h.facts?.countryWeights ?? []) {
      const value = (h.value * Number(w.weight)) / 100;
      known += value;
      countries.add(w.name, 'known', value, h);
    }
    countries.add('Unknown', 'unknown', h.value - known, h);
  };
  /** A fund's lines from its issuer (or a fund on its index), when the server has them. */
  const linesOf = h => {
    if (!overlap?.funds) return null;
    // By the fund it is (two funds that shared a wrong ISIN until one was corrected are two), else as listed.
    const keys = h.fundKeys?.length ? h.fundKeys : h.metadataKeys?.length ? h.metadataKeys : [h.key];
    const key = keys.find(k => Object.hasOwn(overlap.funds, k));
    return key ? overlap.funds[key] : null;
  };
  // Currencies: a fund by what it holds; a share by its home market's currency; a cash-like fund by the rate it earns.
  const listingCurrency = h => {
    const codes = [...new Set((h.listings ?? []).map(l => l?.currency).filter(Boolean))];
    return codes.length === 1 ? codes[0] : null;
  };
  const addCurrencies = (h, issued) => {
    if (NOT_APPLICABLE.includes(h.assetClass) && h.assetClass !== 'Cash') {
      currencies.add('Not applicable', 'not-applicable', h.value, h);
      return;
    }
    if (isFund(h) && issued?.currencies?.length) {
      let known = 0;
      for (const [code, weight] of issued.currencies) {
        const value = (h.value * Number(weight)) / 100;
        known += value;
        currencies.add(code, 'known', value, h);
      }
      currencies.add('Unknown', 'unknown', h.value - known, h);
      return;
    }
    // Only what says the currency held counts: the rate a cash-like fund earns, cash's own currency, a share's home
    // market. Where a fund trades, or a bond issuer's country, says nothing of it.
    const code = cashLike(h)
      ? nameCurrency(h.name)
      : h.assetClass === 'Cash'
        ? listingCurrency(h)
        : h.assetClass === 'Stock'
          ? currencyOfCountry(h.facts?.country)
          : null;
    currencies.add(code ?? 'Unknown', code ? 'known' : 'unknown', h.value, h);
  };
  let lined = 0;
  for (const h of holdings) {
    const f = h.facts;
    if (isFund(h)) {
      fundValue += h.value;
      if (f?.annualCharge != null) {
        rated += 1;
        charged += h.value;
        annualCost += (h.value * Number(f.annualCharge)) / 100;
      }
    }
    const parts = isFund(h) && f?.constituents?.length ? f.constituents : null;
    const issued = isFund(h) && !parts ? linesOf(h) : null;
    addCurrencies(h, issued);
    if (issued) {
      lined++;
      for (const [isin, weight] of issued.lines) {
        addUnderlying(isin, overlap.names?.[isin] ?? isin, (h.value * Number(weight)) / 100, h, 'fund', issued);
      }
    }
    // Read as cash from its name only when nothing says otherwise: weights saved or found for it still stand.
    if (cashLike(h) && !parts && !issued && !f?.sectorWeights?.length && !f?.countryWeights?.length) {
      sectors.add('Not applicable', 'not-applicable', h.value, h);
      countries.add('Not applicable', 'not-applicable', h.value, h);
    } else if (parts) {
      let known = 0;
      for (const p of parts) {
        const value = (h.value * Number(p.weight)) / 100;
        known += value;
        sectors.add(p.sector || 'Unknown', p.sector ? 'known' : 'unknown', value, h);
        countries.add(p.country || 'Unknown', p.country ? 'known' : 'unknown', value, h);
        if (p.isin) addUnderlying(p.isin, p.name, value, h, 'fund');
      }
      sectors.add('Unknown', 'unknown', h.value - known, h);
      countries.add('Unknown', 'unknown', h.value - known, h);
    } else if (isFund(h) && f?.sectorWeights?.length) {
      // A provider's sector split for a fund without its holdings listed: sectors known, countries not.
      let known = 0;
      for (const w of f.sectorWeights) {
        const value = (h.value * Number(w.weight)) / 100;
        known += value;
        sectors.add(w.name, 'known', value, h);
      }
      sectors.add('Unknown', 'unknown', h.value - known, h);
      fundCountries(h);
    } else if (isFund(h) && f?.countryWeights?.length) {
      sectors.add('Unknown', 'unknown', h.value, h);
      fundCountries(h);
    } else {
      describe(sectors, 'sector', h);
      describe(countries, 'country', h);
      if (h.isin && !isFund(h)) addUnderlying(h.isin, h.name, h.value, h, 'direct');
    }
  }
  const residual = total - holdings.reduce((s, h) => s + h.value, 0);
  sectors.add('Not itemised', 'not-itemised', residual);
  countries.add('Not itemised', 'not-itemised', residual);
  currencies.add('Not itemised', 'not-itemised', residual);
  const coverage = rows => {
    const sum = (...kinds) => rows.filter(r => kinds.includes(r.kind)).reduce((s, r) => s + r.value, 0);
    return { known: sum('known'), eligible: sum('known', 'unknown') };
  };
  const sectorRows = sectors.rows(),
    countryRows = countries.rows(),
    currencyRows = currencies.rows();
  return {
    sectors: sectorRows,
    countries: countryRows,
    currencies: currencyRows,
    coverage: { sector: coverage(sectorRows), country: coverage(countryRows), currency: coverage(currencyRows) },
    fundValue,
    charged,
    unrated: fundValue - charged,
    annualCost: rated > 0 ? annualCost : null,
    // A fund without saved contents can't show or rule out overlap.
    overlapCoverage: {
      funds: holdings.filter(h => isFund(h) && h.facts?.constituents?.length).length + lined,
      unchecked: holdings.filter(h => isFund(h) && !cashLike(h) && !h.facts?.constituents?.length && !linesOf(h))
        .length,
    },
    overlaps: [...underlying.values()].filter(r => new Set(r.originKeys).size > 1).sort((a, b) => b.value - a.value),
  };
}

/** Exact quantity sums for position evidence; unsupported precision remains unknown. */
export function quantitySum(values) {
  if (!values.length || values.some(v => typeof v !== 'string' || !/^-?\d{1,16}(\.\d{1,12})?$/.test(v))) return null;
  const units = values.reduce((sum, v) => {
    const [whole, frac = ''] = v.replace('-', '').split('.');
    return sum + (BigInt(whole) * 10n ** 12n + BigInt(frac.padEnd(12, '0'))) * (v.startsWith('-') ? -1n : 1n);
  }, 0n);
  return plainAmount(units, 12);
}

/** Gross cash at today's quantity, rounded once to currency precision. Eligibility is a separate condition. */
export function paymentAmount(perShare, quantity, precision = 2) {
  if (
    typeof quantity !== 'string' ||
    !/^\d{1,16}(\.\d{1,12})?$/.test(quantity) ||
    typeof perShare !== 'string' ||
    !/^\d{1,12}(\.\d{1,8})?$/.test(perShare)
  ) {
    return null;
  }
  const units = (s, scale) => {
    const [w, f = ''] = s.split('.');
    return BigInt(w) * 10n ** BigInt(scale) + BigInt(f.padEnd(scale, '0'));
  };
  const product = units(quantity, 12) * units(perShare, 8);
  const divisor = 10n ** BigInt(20 - precision);
  const rounded = (product + divisor / 2n) / divisor;
  return toAmount(rounded, precision);
}

/**
 * Upcoming announced payments, soonest first. An amount needs a future ex-date and a plain share quantity, else it
 * says why it's unknown. Kept apart from received income and estimates.
 */
export function announcedPayments(holdings, today, places) {
  return holdings
    .flatMap(h =>
      (h.facts?.payments ?? [])
        .filter(p => p.payDate >= today)
        .map(p => {
          const passed = p.exDate < today;
          const derivative = ['CFD', 'Option', 'Future'].includes(h.assetClass);
          const amount = passed || derivative ? null : paymentAmount(p.perShare, h.quantity, places[p.currency] ?? 2);
          const unknown = passed
            ? 'Ex-date has passed, so whether you qualify is unknown'
            : amount === null
              ? 'Quantity isn’t known'
              : null;
          return { ...p, holding: h, name: h.name, amount, unknown };
        }),
    )
    .sort((a, b) => a.payDate.localeCompare(b.payDate));
}

export function quantityAtShare(value, share = 100) {
  const normalized = quantitySum([value]);
  if (normalized === null || !Number.isFinite(share) || share <= 0 || share > 100) return null;
  const [w, f = ''] = normalized.replace('-', '').split('.');
  const scaled =
    ((BigInt(w) * 10n ** 12n + BigInt(f.padEnd(12, '0'))) * BigInt(Math.round(share * 1_000_000))) / 100_000_000n;
  return `${normalized.startsWith('-') && scaled ? '-' : ''}${plainAmount(scaled, 12)}`;
}
