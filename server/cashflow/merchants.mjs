// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Groups transactions by merchant, so one choice can categorise them all: generic bank prefixes (listed, and learnt
// per account) and codes are skipped, leaving the merchant's name as the text a rule matches.
import { normaliseText } from '../../shared/cashflow/categories.mjs';
import { unnamed } from '../sources/cardrows.mjs';

// Words that never name a merchant (normalised: lower case, no accents, Greek final sigma as σ).
const GENERIC = new Set(
  [
    'com',
    'poi',
    'poo',
    'pos',
    'iris',
    'ecom',
    'card',
    'debit',
    'credit',
    'purchase',
    'payment',
    'pmt',
    'contactless',
    'visa',
    'mastercard',
    'maestro',
    // Card-payment processors that prefix the shop's name ("SQ *SHOP", "IZI*SHOP", "SP * SHOP").
    'sq',
    'sp',
    'izi',
    'zettle',
    'izettle',
    'sumup',
    'paypal',
    'web',
    'online',
    'www',
    'to',
    'from',
    'at',
    'the',
    'αγορα',
    'πληρωμη',
    'καρτασ',
    'καρτα',
    'πλ',
  ].map(w => normaliseText(w).trim()),
);
const PREFIX_SHARE = 0.15; // a learnt prefix starts at least this share of an account's descriptions…
const PREFIX_FOLLOWERS = 8; // …and is followed by at least this many different words
const MAX_WORDS = 3;

const words = text => normaliseText(text).trim().split(' ').filter(Boolean);
// Any digit, whatever the script (full-width ones too): a word with one is a code, never part of a name.
const isCode = w => /\p{Nd}/u.test(w) || w.length < 2;
export const textOf = t => t.counterparty || t.description || '';

/** An account's own generic leading words, learnt from its descriptions. */
export function learnPrefixes(texts) {
  const distinct = [...new Set(texts.map(t => normaliseText(t).trim()))].filter(Boolean);
  const learnt = new Set();
  if (distinct.length < 20) return learnt; // too little data to tell a prefix from a favourite shop
  const starts = new Map(); // word → { texts, followers }
  for (const text of distinct) {
    const ws = words(text).filter(w => !isCode(w));
    // Leading words only: the first three, where bank prefixes sit.
    for (let i = 0; i < Math.min(3, ws.length - 1); i++) {
      const entry = starts.get(ws[i]) || { texts: 0, followers: new Set() };
      entry.texts += 1;
      entry.followers.add(ws[i + 1]);
      starts.set(ws[i], entry);
    }
  }
  for (const [word, entry] of starts) {
    if (entry.texts >= distinct.length * PREFIX_SHARE && entry.followers.size >= PREFIX_FOLLOWERS) learnt.add(word);
  }
  return learnt;
}

/** The merchant words of one description: after generic prefixes and codes, up to the next code. */
export function merchantWords(text, prefixes = new Set()) {
  const ws = words(text);
  let i = 0;
  while (i < ws.length && (isCode(ws[i]) || GENERIC.has(ws[i]) || prefixes.has(ws[i]))) i++;
  const run = [];
  for (; i < ws.length && run.length < MAX_WORDS; i++) {
    if (isCode(ws[i]) || GENERIC.has(ws[i]) || prefixes.has(ws[i])) break;
    run.push(ws[i]);
  }
  return run;
}

/** Rule text that matches this transaction and others from the same merchant (never shorter than 3 characters). */
export function matchText(t, prefixes) {
  // A name that only says the bank sent none ("Card repayment") is no merchant to match or group by.
  if (!t.counterparty && unnamed(t.description)) return null;
  const run = merchantWords(textOf(t), prefixes);
  const first = run[0] ?? '';
  const text = (first.length >= 4 ? run.slice(0, 2) : run.slice(0, 3)).join(' ');
  return text.length >= 3 ? text : null;
}

/** Learnt prefixes per account, for a list of transactions. */
export function prefixesByAccount(transactions) {
  const texts = new Map();
  for (const t of transactions) {
    if (!texts.has(t.accountId)) texts.set(t.accountId, []);
    texts.get(t.accountId).push(textOf(t));
  }
  return new Map([...texts].map(([id, list]) => [id, learnPrefixes(list)]));
}

/**
 * Transactions grouped by merchant: { match, items }. Groups key on the first merchant word (or two, when
 * it is short) and use the words every member shares as the match, e.g. "olive market" for all branches.
 */
export function groupByMerchant(transactions, prefixes = prefixesByAccount(transactions)) {
  const groups = new Map();
  for (const t of transactions) {
    const run = merchantWords(textOf(t), prefixes.get(t.accountId));
    if (!run.length) continue;
    const key = run[0].length >= 4 ? run[0] : run.slice(0, 2).join(' ');
    const group = groups.get(key) || { runs: [], items: [] };
    group.runs.push(run);
    group.items.push(t);
    groups.set(key, group);
  }
  const result = [];
  for (const group of groups.values()) {
    // The longest run of words every member starts with.
    const shared = [];
    for (let i = 0; i < MAX_WORDS; i++) {
      const w = group.runs[0][i];
      if (!w || !group.runs.every(r => r[i] === w)) break;
      shared.push(w);
    }
    const match = shared.join(' ');
    // `whole`: the shared words are every member's whole run of name words, not only how each starts. `runs`: each
    // member's own run, in the order of `items`.
    if (match.length >= 3) {
      result.push({
        match,
        items: group.items,
        runs: group.runs,
        whole: group.runs.every(r => r.length === shared.length),
      });
    }
  }
  return result;
}

const MAX_NAME_WORDS = 4;
const LETTERS = /\p{L}/u;
/** "OLIVE" → "Olive"; short all-caps words ("QX", "Q&X") and mixed case ("oLive") stay as written. */
function readableWord(word) {
  const letters = [...word].filter(c => LETTERS.test(c));
  const shouting =
    letters.length >= 4 && letters.every(c => c === c.toLocaleUpperCase() && c !== c.toLocaleLowerCase());
  if (!shouting) return word;
  const lower = word.toLocaleLowerCase();
  return lower.charAt(0).toLocaleUpperCase() + lower.slice(1);
}

/**
 * A readable merchant name ("COM POI OLIVE MARKET 1234 SEATOWN" → "Olive Market"), or null when nothing readable is left
 * so the caller shows the original.
 */
export function readableName(t, prefixes = new Set()) {
  if (t.counterparty) return t.counterparty.split(/\s+/).map(readableWord).join(' ');
  // The bank sent no name: the row's own ("Card purchase") is shown as it is.
  if (unnamed(t.description)) return null;
  // Written words, without the punctuation that processors stick to them ("*BLUE", "ABC/").
  const tokens = String(t.description ?? '')
    .split(/[\s*]+/) // a processor's star joins its name to the shop's: "IZI*OLIVE CAFE"
    .map(token => (/[\p{L}\p{N}]/u.test(token) ? token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}&]+$/gu, '') : token))
    .filter(Boolean);
  // Each written word with its normalised parts, which decide whether it is a merchant word.
  const kind = token => {
    if (!/[\p{L}\p{N}]/u.test(token)) return 'joiner'; // "&", "-", "*"
    const parts = words(token);
    if (!parts.length) return 'joiner';
    if (parts.some(p => isCode(p))) return 'code';
    if (parts.every(p => GENERIC.has(p) || prefixes.has(p))) return 'generic';
    return 'word';
  };
  let i = 0;
  while (i < tokens.length && kind(tokens[i]) !== 'word') i++;
  const run = [];
  for (; i < tokens.length && run.filter(t => kind(t) === 'word').length < MAX_NAME_WORDS; i++) {
    const k = kind(tokens[i]);
    if (k === 'word') run.push(tokens[i]);
    else if (k === 'joiner' && i + 1 < tokens.length && kind(tokens[i + 1]) === 'word') run.push(tokens[i]);
    else break;
  }
  const name = run
    .map(readableWord)
    .join(' ')
    .replace(/[*/\\|:;,.-]+$/u, '')
    .trim();
  return name.replace(/\P{L}/gu, '').length >= 3 ? name : null;
}
