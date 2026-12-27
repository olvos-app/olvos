// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A person's notes and tags on holdings ("why I own it") and closed positions ("why I sold"). Never judges or advises.

export const HOLDING_NOTES_KEY = 'holding-notes-v1';
export const NOTE_MAX = 2000;
export const TAG_MAX = 30;
export const TAGS_MAX = 10;
export const ENTRIES_MAX = 2000;

const fail = message => Object.assign(new Error(message), { status: 400 });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Tags as a person typed them (a list, or one text separated by commas): trimmed, once each whatever the capitals. */
export function cleanTags(input) {
  const list = typeof input === 'string' ? input.split(',') : Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') throw fail('A tag is a word or a few.');
    const tag = raw.trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    if (tag.length > TAG_MAX) throw fail(`A tag has at most ${TAG_MAX} characters.`);
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  if (out.length > TAGS_MAX) throw fail(`Use at most ${TAGS_MAX} tags.`);
  return out;
}

/** The key of a closed position's note: the account it was in and the source's own id for it. */
export const tradeNoteKey = (accountId, externalId) => `${accountId}:${externalId}`;

const emptyNotes = () => ({ holdings: {}, trades: {} });

function validEntry(entry, extra) {
  if (!object(entry)) return false;
  if (Object.keys(entry).some(key => !['note', 'tags', 'updatedOn', ...extra].includes(key))) return false;
  if (typeof entry.note !== 'string' || entry.note.length > NOTE_MAX) return false;
  if (!Array.isArray(entry.tags) || entry.tags.length > TAGS_MAX) return false;
  if (entry.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > TAG_MAX)) return false;
  if (!DAY.test(entry.updatedOn)) return false;
  return extra.every(key => entry[key] == null || (typeof entry[key] === 'string' && entry[key].length <= 200));
}

/** The saved notes, or an error when they aren't in the shape this file writes (a restored backup is checked here). */
export function validateHoldingNotes(value) {
  if (!object(value) || !object(value.holdings) || !object(value.trades)) throw fail('Invalid holding notes.');
  if (Object.keys(value).some(key => !['holdings', 'trades'].includes(key))) throw fail('Invalid holding notes.');
  const keys = [...Object.keys(value.holdings), ...Object.keys(value.trades)];
  if (keys.length > ENTRIES_MAX || keys.some(key => !key || key.length > 400)) throw fail('Invalid holding notes.');
  if (!Object.values(value.holdings).every(entry => validEntry(entry, ['symbol', 'name']))) {
    throw fail('Invalid holding notes.');
  }
  if (!Object.values(value.trades).every(entry => validEntry(entry, ['symbol', 'name']))) {
    throw fail('Invalid holding notes.');
  }
  return value;
}

/** The notes with one entry written, or removed when empty; `symbol` and `name` outlive the holding. */
export function withNote(notes, { kind, key, note = '', tags = [], symbol = null, name = null }, today) {
  if (kind !== 'holding' && kind !== 'trade') throw fail('Choose a holding or a closed position.');
  if (typeof key !== 'string' || !key || key.length > 400) throw fail('Choose a holding or a closed position.');
  if (typeof note !== 'string') throw fail('A note is text.');
  const words = note.trim();
  if (words.length > NOTE_MAX) throw fail(`A note has at most ${NOTE_MAX} characters.`);
  const list = cleanTags(tags);
  const group = kind === 'holding' ? 'holdings' : 'trades';
  const next = { holdings: { ...notes.holdings }, trades: { ...notes.trades } };
  if (!words && !list.length) {
    delete next[group][key];
    return next;
  }
  if (!(key in next[group]) && Object.keys(next.holdings).length + Object.keys(next.trades).length >= ENTRIES_MAX) {
    throw fail(`Notes are kept for up to ${ENTRIES_MAX} holdings and closed positions. Clear one first.`);
  }
  const short = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null);
  next[group][key] = {
    note: words,
    tags: list,
    symbol: short(symbol)?.toUpperCase() ?? null,
    name: short(name),
    updatedOn: today,
  };
  return next;
}

/**
 * Whether a holding key names a security outright (ISIN or listing). A source-scoped key is unresolved or a
 * derivative, never "the holding with this symbol".
 */
function namesASecurity(key) {
  try {
    const kind = JSON.parse(key)[0];
    return kind === 'isin' || kind === 'listing';
  } catch {
    return false;
  }
}

/** Tags once each whatever the capitals, as first written. Several notes together may hold more than one may. */
function merged(lists) {
  const seen = new Set();
  const out = [];
  for (const tag of lists.flat()) {
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/**
 * A closed position's tags: its own first, then its holding's (same `holdingKey`, or else the only noted holding with
 * the symbol that is plainly the security, never a CFD or leveraged position). Anything less certain stays untagged.
 */
export function tagsForTrade(notes, { accountId, externalId, holdingKey = null, symbol = null, derivative = false }) {
  const own = externalId == null ? [] : (notes?.trades?.[tradeNoteKey(accountId, externalId)]?.tags ?? []);
  const holdings = notes?.holdings ?? {};
  let held = (holdingKey && holdings[holdingKey]?.tags) || null;
  // A position the source did identify, as some other security, is that other security whatever its symbol.
  if (!held && !derivative && !namesASecurity(holdingKey) && typeof symbol === 'string' && symbol.trim()) {
    const wanted = symbol.trim().toUpperCase();
    const same = Object.entries(holdings).filter(([, entry]) => entry.symbol === wanted);
    if (same.length === 1 && namesASecurity(same[0][0])) held = same[0][1].tags;
  }
  return merged([own, held ?? []]);
}

/**
 * Holdings now under each tag, largest value first. `holdings`: `{ key, value, pnl, positions }` in one currency; a
 * null `pnl` is counted and valued, and `unknown` says how many are missing from `gain`.
 */
export function heldByTag(holdings, notes) {
  const groups = new Map();
  for (const holding of holdings) {
    // Held now: open positions reported, or a value (hand-added holdings report no positions).
    if (!holding.positions && !(holding.value > 0)) continue;
    for (const tag of merged([notes?.holdings?.[holding.key]?.tags ?? []])) {
      const key = tag.toLocaleLowerCase();
      const group = groups.get(key) ?? { name: tag, count: 0, value: 0, gain: 0, unknown: 0 };
      group.count += 1;
      group.value += holding.value;
      if (holding.pnl === null || holding.pnl === undefined) group.unknown += 1;
      else group.gain += holding.pnl;
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

export { emptyNotes };
