// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reading a receipt: a photo goes to the AI provider the household set up, only after this person said yes for that
// provider, address and model, and comes back as a draft (who, when, how much) for them to check before anything is
// saved. Olvos keeps no copy of the photo: it is held in memory for the one request and never written or logged.
import { createHash } from 'node:crypto';

import { currencies, dateValid, minor, toAmount } from '../../shared/core/domain.mjs';
import { addDays, localDate } from '../../shared/core/period.mjs';
import { fail } from '../lib/errors.mjs';
import { isObject, kept } from '../lib/kept.mjs';

export const RECEIPTS_KEY = kept('receipts-v1', 'assistant', isObject);
const MAX_BYTES = 5 * 1024 * 1024;
const PER_DAY = 40;
const OLDEST_YEARS = 10;
// The image types every provider reads, by their first bytes: what the file is, not what it says it is.
const SIGNATURES = [
  { type: 'image/jpeg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/png', test: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  {
    type: 'image/webp',
    test: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

const SYSTEM = [
  'You read photos of shop receipts and invoices.',
  'Answer with one JSON object and nothing else:',
  '{"merchant": string or null, "date": "YYYY-MM-DD" or null, "total": "decimal number as a string" or null,',
  '"currency": "ISO 4217 code" or null}.',
  'total is the final amount paid, tax included. Use null for anything you cannot read clearly. Never guess.',
].join(' ');

/** The photo, checked: base64 of a JPEG, PNG or WebP image of at most 5 MB. */
export function readImage(input) {
  const data = typeof input?.image === 'string' ? input.image : '';
  if (!data || data.length > Math.ceil((MAX_BYTES * 4) / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw fail('Choose a photo of up to 5 MB.');
  }
  const bytes = Buffer.from(data, 'base64');
  const found = SIGNATURES.find(s => bytes.length > 12 && s.test(bytes));
  if (!found || bytes.length > MAX_BYTES) throw fail('Choose a photo (JPEG, PNG or WebP) of up to 5 MB.');
  return { data, mediaType: found.type };
}

/** The model's answer as a draft: only what reads cleanly; anything else stays empty for the person to fill in. */
export function parseReceipt(text, today = localDate()) {
  const start = String(text ?? '').indexOf('{');
  const end = String(text ?? '').lastIndexOf('}');
  let value = {};
  if (start >= 0 && end > start) {
    try {
      value = JSON.parse(String(text).slice(start, end + 1)) ?? {};
    } catch {
      value = {};
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) value = {};
  const merchant =
    typeof value.merchant === 'string'
      ? value.merchant
          .replace(/\p{Cc}/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120) || null
      : null;
  const oldest = `${Number(today.slice(0, 4)) - OLDEST_YEARS}${today.slice(4)}`;
  const date =
    typeof value.date === 'string' && dateValid(value.date) && value.date <= addDays(today, 1) && value.date >= oldest
      ? value.date
      : null;
  const currency =
    typeof value.currency === 'string' && Object.hasOwn(currencies, value.currency.trim().toUpperCase())
      ? value.currency.trim().toUpperCase()
      : null;
  let total = null;
  const raw =
    typeof value.total === 'number' ? String(value.total) : typeof value.total === 'string' ? value.total : '';
  const plain = raw.trim().replace(/\s/g, '');
  // One decimal mark, never thousands: "12.50" or "12,50". Anything else is left for the person.
  if (/^\d{1,9}([.,]\d{1,3})?$/.test(plain)) {
    const places = currencies[currency ?? 'EUR'];
    try {
      // More decimals than the currency has is no clean reading, so it is left empty.
      const amount = toAmount(minor(plain.replace(',', '.'), places), places);
      if (Number(amount) > 0) total = amount;
    } catch {
      total = null;
    }
  }
  return { merchant, date, total, currency };
}

/** Where a photo would go, as one value: the provider, its address and its model. A change of any needs a new yes. */
const destinationKey = to =>
  createHash('sha256')
    .update(JSON.stringify([to.id, to.base ?? null, to.model ?? null]))
    .digest('base64url');
/** Whether a saved yes is for this destination; an earlier version saved it unhashed. */
const allows = (saved, to) =>
  saved === to.key || createHash('sha256').update(String(saved)).digest('base64url') === to.key;

export function createReceipts(store, { assistant, logger = null, today = () => localDate() }) {
  // Each person's own: their yes, and how many photos they sent today.
  const read = () => ({ allowedFor: null, day: null, count: 0, ...(store.cache.get(RECEIPTS_KEY) ?? {}) });
  const destination = () => {
    const to = assistant.destination();
    return to ? { id: to.id, name: to.name, key: destinationKey(to), host: to.host, local: to.local } : null;
  };
  const allowed = () => {
    const state = read();
    const to = destination();
    return Boolean(to && state.allowedFor && allows(state.allowedFor, to));
  };
  // A restored backup brings back whatever yes it held: it starts off again.
  store.onRestore?.(() => store.cache.removeForEveryone(RECEIPTS_KEY));
  const status = () => {
    const state = read();
    return {
      enabled: allowed(),
      available: Boolean(destination()),
      provider: destination(),
      left: Math.max(0, PER_DAY - (state.day === today() ? state.count : 0)),
    };
  };
  return {
    status,
    /** Yes holds for the destination the person saw (`shown`); no withdraws it. */
    setEnabled(enabled, shown) {
      if (enabled) {
        const to = destination();
        if (!to) throw fail('Set up an AI provider first.', 409);
        if (shown !== to.key) throw fail('The provider changed. Check it, then switch this on again.', 409);
        store.cache.put(RECEIPTS_KEY, { ...read(), allowedFor: to.key });
      } else {
        store.cache.put(RECEIPTS_KEY, { ...read(), allowedFor: null });
      }
      return status();
    },
    /** Reads one photo into a draft; nothing is saved but the count. */
    async read(input) {
      if (!allowed()) throw fail('Allow reading receipts with your AI provider first.', 409);
      const image = readImage(input);
      const state = read();
      const count = state.day === today() ? state.count : 0;
      if (count >= PER_DAY) throw fail(`At most ${PER_DAY} receipts a day; try again tomorrow.`, 429);
      store.cache.put(RECEIPTS_KEY, { ...state, day: today(), count: count + 1 });
      const answer = await assistant.complete({
        system: SYSTEM,
        user: 'Read this receipt.',
        image,
        maxTokens: 300,
        timeout: 60_000,
        allowed,
      });
      if (answer === null) throw fail('Allow reading receipts with your AI provider first.', 409);
      logger?.info('receipt_read', {});
      return parseReceipt(answer, today());
    },
  };
}
