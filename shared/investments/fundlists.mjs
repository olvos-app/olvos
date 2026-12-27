// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A fund's list of holdings, read from an issuer's CSV: its columns, its rows, and what to keep of them.
import { countryCode } from '../core/countries.mjs';
import { minor } from '../core/domain.mjs';
import { isIsin } from '../core/identifiers.mjs';

/**
 * Holdings kept per fund: covers broad index funds (1,500 to 4,500 names) at about 600 KB, well inside the 4 MB save
 * request and 8 MB facts store. Bigger funds keep their largest; the rest stays unknown.
 */
export const FUND_ROW_LIMIT = 5000;
export const FUND_FIELDS = ['name', 'weight', 'isin', 'sector', 'country'];

// Headings issuers use for each field, compared without case, spaces or symbols ("% of Net Assets" is "ofnetassets").
const HEADINGS = {
  name: [
    'name',
    'holding',
    'holdings',
    'holdingname',
    'securityname',
    'security',
    'securitydescription',
    'description',
    'issuer',
    'issuername',
    'company',
    'companyname',
    'constituent',
    'constituentname',
    'instrument',
    'instrumentname',
    'assetname',
    'stock',
  ],
  weight: [
    'weight',
    'weighting',
    'weights',
    'portfolioweight',
    'fundweight',
    'holdingweight',
    'indexweight',
    'marketvalueweight',
    'mktvalweight',
    'notionalweight',
    'weightpct',
    'weightpercent',
    'ofnetassets',
    'pctofnetassets',
    'percentofnetassets',
    'ofnav',
    'percentofnav',
    'offund',
    'offunds',
    'percentoffund',
    'ofportfolio',
    'percentofportfolio',
    'ofassets',
    'allocation',
    'percent',
    'percentage',
    'pct',
  ],
  isin: ['isin', 'isincode', 'isinnumber', 'securityisin'],
  sector: ['sector', 'gicssector', 'sectorname', 'industrysector', 'economicsector', 'industry', 'gicsindustry'],
  country: [
    'country',
    'countrycode',
    'location',
    'countryofrisk',
    'locationofrisk',
    'riskcountry',
    'countryofdomicile',
    'domicile',
    'issuercountry',
    'countryofincorporation',
    'countryname',
  ],
};
// When no exact heading matches, a heading containing one of these is the next best guess.
const PARTS = {
  name: /name|holding|description/,
  weight: /weight|ofnet|percent|pct/,
  isin: /isin/,
  sector: /sector|industry/,
  country: /country|location|domicile/,
};
const headingKey = s =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** The best guess at which column holds each field: exact headings first, then near ones; a column is used once. */
export function guessColumns(heading) {
  const keys = heading.map(headingKey);
  const mapping = Object.fromEntries(FUND_FIELDS.map(f => [f, -1]));
  const used = new Set();
  const pick = (field, match) => {
    if (mapping[field] >= 0) return;
    const at = keys.findIndex((k, i) => k && !used.has(i) && match(k));
    if (at >= 0) {
      mapping[field] = at;
      used.add(at);
    }
  };
  // In the order of each list, so "Sector" beats "Industry" wherever they sit in the file.
  for (const field of FUND_FIELDS) for (const name of HEADINGS[field]) pick(field, k => k === name);
  for (const field of FUND_FIELDS) pick(field, k => PARTS[field].test(k));
  return mapping;
}

/**
 * Finds the heading row (the first naming a holding and a weight, past any preamble) and guesses each field's column.
 * @param {string[][]} rows
 * @returns {{ header: number, columns: string[], mapping: Record<string, number> }}
 */
export function fundColumns(rows) {
  if (!Array.isArray(rows) || rows.length < 2) throw Error('Choose a CSV with a heading and at least one holding.');
  const scan = rows.slice(0, 30);
  let header = scan.findIndex(row => {
    const m = guessColumns(row);
    return m.name >= 0 && m.weight >= 0;
  });
  if (header < 0) {
    const widths = new Map();
    for (const row of rows) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
    const usual = [...widths].sort((a, b) => b[1] - a[1])[0][0];
    header = Math.max(
      0,
      scan.findIndex(row => row.length === usual && row.filter(cell => String(cell).trim()).length >= 2),
    );
  }
  const columns = rows[header].map((cell, i) => String(cell).trim() || `Column ${i + 1}`);
  return { header, columns, mapping: guessColumns(rows[header]) };
}

/** Issuer weights may carry a percent sign or decimal comma; extra places are cut, not rounded up. */
function weightText(value) {
  const text = String(value ?? '')
    .trim()
    .replace(/\s|%$/g, '')
    .replace(',', '.');
  const exact = /^(\d+)\.(\d{4})\d+$/.exec(text);
  return exact ? `${exact[1]}.${exact[2]}` : text;
}

/**
 * Issuer CSV import is a draft only; missing constituents stay missing and nothing is downloaded. `columns` defaults
 * to the `fundColumns` guess.
 */
export function constituentsFromCSV(rows, columns = fundColumns(rows)) {
  const { header, mapping } = columns;
  if (mapping.name < 0 || mapping.weight < 0) throw Error('Choose the columns holding each name and weight.');
  const cell = (row, field) => (mapping[field] >= 0 ? String(row[mapping[field]] ?? '').trim() : '');
  return rows.slice(header + 1).map(row => ({
    name: cell(row, 'name'),
    weight: weightText(cell(row, 'weight')),
    isin: cell(row, 'isin').toUpperCase(),
    sector: cell(row, 'sector'),
    country: cell(row, 'country'),
  }));
}

// What files put where they have no country, such as for cash: these are left unknown without a note.
const NO_COUNTRY = new Set(['', '-', '--', '—', 'n/a', 'na', 'none', 'other', 'cash']);
const weightOf = rows => rows.reduce((sum, row) => sum + minor(row.weight, 4), 0n);
function totals(accepted) {
  const total = weightOf(accepted);
  const weight = Number(total) / 10000;
  return { accepted, weight, unreported: Math.max(0, 100 - weight), overweight: total > 1000000n };
}

/**
 * Sorts imported rows into usable and rejected (with reason and file line); nothing is dropped silently. Unrecognised
 * country names stay unknown and are listed.
 * @param {{ name: string, weight: string, isin: string, sector: string, country: string }[]} rows
 * @param {number[]} [lines]
 */
export function reviewConstituents(rows, lines = rows.map((_, i) => i + 2)) {
  const accepted = [];
  const rejected = [];
  const unplaced = [];
  const seen = new Set();
  rows.forEach((row, index) => {
    if (!row.name && !row.weight && !row.isin) return;
    const line = lines[index] ?? index + 2;
    const id = row.isin || row.name.toLowerCase();
    const reason = () => {
      if (!row.name) return 'No name';
      if (!/^\d{1,3}(\.\d{1,4})?$/.test(row.weight)) return row.weight ? 'Weight isn’t a number' : 'No weight';
      const weight = minor(row.weight, 4);
      if (weight <= 0n || weight > 1000000n) return 'Weight must be above 0 and at most 100';
      if (row.isin && !isIsin(row.isin)) return 'ISIN isn’t valid';
      if (row.name.length > 200 || row.sector.length > 200) return 'Name or sector is over 200 characters';
      if (seen.has(id)) return 'Listed twice';
      return null;
    };
    const problem = reason();
    if (problem) {
      rejected.push({ line, name: row.name || '(no name)', reason: problem });
      return;
    }
    seen.add(id);
    const given = row.country.trim();
    const country = NO_COUNTRY.has(given.toLowerCase()) ? '' : countryCode(given);
    if (country === null) unplaced.push({ line, name: row.name, country: given });
    accepted.push({ ...row, country: country ?? '' });
  });
  return { ...totals(accepted), rejected, unplaced, limit: FUND_ROW_LIMIT };
}

/** Over the limit a fund keeps its largest holdings, in file order; the rest is counted, its weight unknown. */
export function keepLargest(review, limit = FUND_ROW_LIMIT) {
  if (review.accepted.length <= limit) return { ...review, left: null };
  const order = review.accepted
    .map((row, i) => ({ i, weight: minor(row.weight, 4) }))
    .sort((a, b) => (a.weight === b.weight ? a.i - b.i : a.weight > b.weight ? -1 : 1));
  const kept = new Set(order.slice(0, limit).map(o => o.i));
  const accepted = review.accepted.filter((_, i) => kept.has(i));
  const leftRows = review.accepted.filter((_, i) => !kept.has(i));
  return {
    ...review,
    ...totals(accepted),
    left: { count: leftRows.length, weight: Number(weightOf(leftRows)) / 10000 },
  };
}
