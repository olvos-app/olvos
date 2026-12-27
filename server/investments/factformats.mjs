// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reads each provider's answer about an instrument into the one shape of facts: sectors, country, charge, payments.
import { countryCode } from '../../shared/core/countries.mjs';
import { currencies } from '../../shared/core/domain.mjs';
import { readText } from '../lib/http.mjs';
import { UA } from '../operations/useragent.mjs';

// Yahoo's sector-weighting keys, in the words its company profiles use, so funds and shares land in the same rows.
const YAHOO_SECTORS = {
  realestate: 'Real Estate',
  consumer_cyclical: 'Consumer Cyclical',
  basic_materials: 'Basic Materials',
  consumer_defensive: 'Consumer Defensive',
  technology: 'Technology',
  communication_services: 'Communication Services',
  financial_services: 'Financial Services',
  utilities: 'Utilities',
  industrials: 'Industrials',
  energy: 'Energy',
  healthcare: 'Healthcare',
};
// Alpha Vantage's sector names (fund profiles use GICS names, company overviews filing groups) in the same words.
const AV_SECTORS = {
  'REAL ESTATE': 'Real Estate',
  'CONSUMER DISCRETIONARY': 'Consumer Cyclical',
  'CONSUMER CYCLICAL': 'Consumer Cyclical',
  MATERIALS: 'Basic Materials',
  'BASIC MATERIALS': 'Basic Materials',
  'CONSUMER STAPLES': 'Consumer Defensive',
  'CONSUMER DEFENSIVE': 'Consumer Defensive',
  'INFORMATION TECHNOLOGY': 'Technology',
  TECHNOLOGY: 'Technology',
  'COMMUNICATION SERVICES': 'Communication Services',
  COMMUNICATION: 'Communication Services',
  FINANCIALS: 'Financial Services',
  'FINANCIAL SERVICES': 'Financial Services',
  UTILITIES: 'Utilities',
  INDUSTRIALS: 'Industrials',
  ENERGY: 'Energy',
  'HEALTH CARE': 'Healthcare',
  HEALTHCARE: 'Healthcare',
  'LIFE SCIENCES': 'Healthcare',
  FINANCE: 'Financial Services',
  // Broad filing groups such as MANUFACTURING or TRADE & SERVICES span several sectors: left unknown.
};
export const avSector = name =>
  AV_SECTORS[
    String(name ?? '')
      .trim()
      .toUpperCase()
  ] ?? null;

const percent = fraction => {
  const n = Number(fraction) * 100;
  return Number.isFinite(n) && n >= 0 && n <= 20 ? String(Number(n.toFixed(4))) : null;
};
export const weights = rows => {
  const list = rows
    .map(r => ({ name: r.name, weight: Number((Number(r.weight) * 100).toFixed(4)) }))
    .filter(r => r.name && Number.isFinite(r.weight) && r.weight > 0 && r.weight <= 100);
  const total = list.reduce((s, r) => s + r.weight, 0);
  return list.length && total <= 100.5 ? list : null;
};
const parseWeight = text => {
  const s = String(text ?? '').trim();
  const n = s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s);
  return Number.isFinite(n) ? n : NaN;
};
export const compact = facts =>
  Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== undefined));

/** Yahoo key facts (normalised by marketfacts.mjs) → provider facts. */
export function factsFromYahoo(data, fund) {
  if (!data) return null;
  if (fund) {
    return compact({
      annualCharge: data.metrics?.expenseRatio != null ? percent(data.metrics.expenseRatio) : null,
      sectorWeights: weights(
        (data.sectors ?? []).map(s => ({ name: YAHOO_SECTORS[s.name] ?? null, weight: s.weight })),
      ),
    });
  }
  return compact({ sector: data.sector || null, country: countryCode(data.country ?? '') || null });
}

/** Alpha Vantage OVERVIEW (shares) or ETF_PROFILE (funds) → provider facts. */
export function factsFromAlphaVantage(body, fund) {
  if (!body || typeof body !== 'object' || body.Note || body.Information || body['Error Message']) return null;
  if (fund) {
    const sectors = Array.isArray(body.sectors) ? body.sectors : [];
    return compact({
      annualCharge: body.net_expense_ratio != null ? percent(parseWeight(body.net_expense_ratio)) : null,
      sectorWeights: weights(sectors.map(s => ({ name: avSector(s?.sector), weight: parseWeight(s?.weight) }))),
    });
  }
  return compact({ sector: avSector(body.Sector), country: countryCode(body.Country ?? '') || null });
}

/** Alpha Vantage DIVIDENDS → payments still to come, in the facts' payment shape. */
export function paymentsFromAlphaVantage(body, currency, today) {
  if (!Object.hasOwn(currencies, currency) || !Array.isArray(body?.data)) return null;
  const date = d => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? d : null);
  const out = [];
  for (const row of body.data) {
    const exDate = date(row?.ex_dividend_date),
      payDate = date(row?.payment_date);
    const perShare = Number(row?.amount);
    if (!exDate || !payDate || payDate < today || !(perShare > 0) || perShare > 1e6) continue;
    out.push({ exDate, payDate, currency, perShare: String(Number(perShare.toPrecision(10))) });
  }
  return out.slice(0, 12);
}

/** Wikidata (CC0): the country of the company with this ISIN, as a two-letter code. */
export async function countryFromWikidata(isin, fetchImpl) {
  const query = `SELECT ?code WHERE { ?item wdt:P946 "${isin}". ?item wdt:P17 ?country. ?country wdt:P297 ?code. } LIMIT 3`;
  const r = await fetchImpl(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA },
  });
  if (!r.ok) throw Error(`Wikidata unavailable (${r.status}).`);
  const text = await readText(r, 100_000, 'Unexpected answer.');
  const codes = [
    ...new Set(
      (JSON.parse(text)?.results?.bindings ?? []).map(b => b?.code?.value).filter(c => /^[A-Z]{2}$/.test(c ?? '')),
    ),
  ];
  return codes.length === 1 ? codes[0] : null; // two countries is no answer
}
