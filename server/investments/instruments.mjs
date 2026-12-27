// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// User-supplied, dated security facts. They enrich views without modifying provider records or balances.
import { createHash } from 'node:crypto';

import { currencies, dateValid, minor } from '../../shared/core/domain.mjs';
import { isIsin } from '../../shared/core/identifiers.mjs';
import { ASSET_CLASSES } from '../../shared/investments/assets.mjs';
import { FUND_ROW_LIMIT } from '../../shared/investments/fundlists.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept } from '../lib/kept.mjs';
import { shortText } from '../lib/validate.mjs';

export const INSTRUMENT_KEY = kept('instrument-facts-v1', 'facts', v => isObject(v) && isObject(v.entries));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function validateFacts(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw fail('Enter valid instrument facts.');
  if (!dateValid(f.asOf) || !shortText(f.reference, 300) || !f.reference.trim()) {
    throw fail('Add a facts date and a reference, such as an issuer factsheet.');
  }
  for (const field of ['name', 'sector', 'country', 'isin', 'assetClass']) {
    if (f[field] != null && !shortText(f[field])) throw fail('Invalid instrument field.');
  }
  if (f.country && !/^[A-Z]{2}$/.test(f.country)) throw fail('Use a two-letter country code.');
  if (f.isin && !isIsin(f.isin)) throw fail('Enter a valid ISIN format.');
  if (f.assetClass && !Object.hasOwn(ASSET_CLASSES, f.assetClass)) throw fail('Choose an asset class.');
  if (
    f.annualCharge != null &&
    (typeof f.annualCharge !== 'string' || !/^\d{1,2}(\.\d{1,4})?$/.test(f.annualCharge) || Number(f.annualCharge) > 20)
  ) {
    throw fail('Annual charges must be between 0 and 20 percent.');
  }
  if (
    !Array.isArray(f.constituents) ||
    f.constituents.length > FUND_ROW_LIMIT ||
    !Array.isArray(f.payments) ||
    f.payments.length > 100
  ) {
    throw fail(`A fund keeps up to ${FUND_ROW_LIMIT.toLocaleString('en')} holdings and 100 payments.`);
  }
  let total = 0n;
  const ids = new Set();
  for (const c of f.constituents) {
    if (
      !shortText(c.name) ||
      !c.name.trim() ||
      !shortText(c.isin) ||
      (c.isin && !isIsin(c.isin)) ||
      !shortText(c.sector) ||
      !shortText(c.country, 2) ||
      (c.country && !/^[A-Z]{2}$/.test(c.country)) ||
      typeof c.weight !== 'string'
    ) {
      throw fail('Check each fund holding’s name, ISIN, country and weight.');
    }
    const weight = minor(c.weight, 4);
    if (weight <= 0n || weight > 1000000n) throw fail('Fund weights must be greater than zero and at most 100%.');
    const id = c.isin || c.name.toLowerCase();
    if (ids.has(id)) throw fail('Combine repeated fund holdings into one weight.');
    ids.add(id);
    total += weight;
  }
  if (total > 1000000n) {
    throw fail('Fund weights cannot exceed 100%. Leave unreported holdings out; they remain unknown.');
  }
  const dates = new Set();
  for (const p of f.payments) {
    if (
      !dateValid(p.payDate) ||
      !dateValid(p.exDate) ||
      p.exDate > p.payDate ||
      !Object.hasOwn(currencies, p.currency) ||
      typeof p.perShare !== 'string'
    ) {
      throw fail('Add an ex-dividend date, payment date, currency and amount per share.');
    }
    if (minor(p.perShare, 8) <= 0n) throw fail('Payment per share must be positive.');
    const id = JSON.stringify([p.exDate, p.payDate, p.currency]);
    if (dates.has(id)) throw fail('This payment is listed twice.');
    dates.add(id);
  }
  return f;
}
export function validateInstrumentStore(data) {
  if (
    !data ||
    data.version !== 1 ||
    !data.entries ||
    typeof data.entries !== 'object' ||
    Array.isArray(data.entries) ||
    Object.keys(data.entries).length > 5000
  ) {
    throw fail('Invalid instrument facts store.');
  }
  if (Buffer.byteLength(JSON.stringify(data)) > 8000000) {
    throw fail('Saved instrument facts exceed 8 MB. Remove unused detail before saving more.');
  }
  for (const [key, facts] of Object.entries(data.entries)) {
    if (key.length > 1200 || !key || ['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw fail('Invalid instrument identity.');
    }
    validateFacts(facts);
  }
  return data;
}
export function createInstruments(store) {
  const read = () => store.cache.get(INSTRUMENT_KEY) || { version: 1, entries: {} };
  const get = () => {
    const data = read();
    return { ...data, revision: digest(data) };
  };
  function save({ keys, facts, expectedRevision }) {
    const current = read();
    if (expectedRevision !== digest(current)) {
      throw fail('Instrument facts changed. Reload before saving.', 409);
    }
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      keys.length > 1000 ||
      keys.some(k => !shortText(k, 1200) || !k || ['__proto__', 'constructor', 'prototype'].includes(k))
    ) {
      throw fail('Choose valid instrument identities.');
    }
    if (facts !== null) validateFacts(facts);
    const entries = { ...current.entries };
    const previous = Object.fromEntries(keys.map(key => [key, Object.hasOwn(entries, key) ? entries[key] : null]));
    for (const key of keys) {
      if (facts === null) delete entries[key];
      else entries[key] = structuredClone(facts);
    }
    const next = validateInstrumentStore({ version: 1, entries });
    store.cache.put(INSTRUMENT_KEY, next);
    return { revision: digest(next), previous };
  }
  function undo({ previous, expectedRevision }) {
    if (!previous || typeof previous !== 'object' || Array.isArray(previous) || Object.keys(previous).length > 1000) {
      throw fail('Invalid undo.');
    }
    const current = read();
    if (expectedRevision !== digest(current)) {
      throw fail('Facts changed after this edit. Reload before undoing.', 409);
    }
    if (
      Object.keys(previous).some(
        key => !key || key.length > 1200 || ['__proto__', 'constructor', 'prototype'].includes(key),
      )
    ) {
      throw fail('Invalid undo identity.');
    }
    const entries = { ...current.entries };
    for (const [key, value] of Object.entries(previous)) {
      if (value === null) delete entries[key];
      else entries[key] = value;
    }
    const next = validateInstrumentStore({ version: 1, entries });
    store.cache.put(INSTRUMENT_KEY, next);
    return get();
  }
  return { get, save, undo };
}
