// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What people saved, by its key in the store: the kind of thing it is and the shape its reader needs. A value in
// another shape (damaged, or saved by another version) is unreadable: the store reads it as nothing and refuses to
// save over it, so it is still there for a backup or a version that can read it (docs/operations.md).
import { refuse } from './errors.mjs';

const registry = new Map();

/**
 * Names a saved value: `kind` is a word for the log and src/i18n's backup.kinds; `readable` returns false or throws for
 * a value its reader can't use. It asks for what the reader needs and no more, so older data stays readable.
 * `prefix`: the key starts a family (key + id). `apart`: kept with sign-in, so in no backup. Returns the key.
 */
export function kept(key, kind, readable, { prefix = false, apart = false } = {}) {
  registry.set(key, { kind, readable, prefix, apart });
  return key;
}

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A list of records, each with the text `fields` its reader relies on. */
export const isRecords = (value, ...fields) =>
  Array.isArray(value) && value.every(row => isObject(row) && fields.every(field => typeof row[field] === 'string'));
/** An object holding a list of records under `field`. */
export const holds =
  (field, ...fields) =>
  value =>
    isObject(value) && isRecords(value[field], ...fields);
/** `readable`, or not there at all. */
export const orNone = (value, readable) => value === undefined || value === null || readable(value);

/** What is known about a key; a member's own copy (key@person) is the same kind of thing. */
export function keptAs(id) {
  const [key] = id.split('@');
  return (
    registry.get(key) ?? [...registry].find(([start, entry]) => entry.prefix && key.startsWith(start))?.[1] ?? null
  );
}
/** Every named key, for tests over all of them. */
export const keptKeys = () => [...registry.keys()];

export function isReadable(id, value) {
  const entry = keptAs(id);
  if (!entry) return true;
  try {
    return entry.readable(value) !== false;
  } catch {
    return false;
  }
}

/** The refusal a save or a page gets for a value that can't be read. */
const unreadable = entry =>
  entry.apart
    ? refuse(
        'What is saved here couldn’t be read. It is kept as it is and nothing was changed. Whoever runs the server can recover it: see “Saved data that can’t be read” in the operations guide.',
        'unreadable-apart',
      )
    : refuse(
        'What is saved here couldn’t be read. It is kept as it is and nothing was changed. To get it back, restore a backup from before (Settings → Data & backups).',
        'unreadable',
      );

/**
 * Reads the payloads of one table: `parse(id, payload)` gives `{ ok, value }`, the value null when unreadable, and
 * `check(id, payload)` throws the refusal instead. `log` is told once for each unreadable value, by its kind alone.
 */
export function keptReader(log = () => {}) {
  // The last payload checked for each key: the same text isn't checked again on every read.
  const checked = new Map();
  const parse = (id, payload) => {
    const entry = keptAs(id);
    if (!entry) return { ok: true, value: JSON.parse(payload) };
    const last = checked.get(id);
    if (last?.payload === payload && !last.ok) return { ok: false, value: null };
    let value;
    let ok = true;
    try {
      value = JSON.parse(payload);
    } catch {
      ok = false;
    }
    if (last?.payload !== payload) {
      ok &&= isReadable(id, value);
      checked.set(id, { payload, ok });
      if (!ok) log('stored_value_unreadable', { kind: entry.kind });
    }
    return { ok, value: ok ? value : null };
  };
  return {
    parse,
    check(id, payload) {
      if (payload === undefined || parse(id, payload).ok) return;
      const entry = keptAs(id);
      log('stored_value_refused', { kind: entry.kind });
      throw unreadable(entry);
    },
  };
}
/** Saves something worked out in the background, or leaves what is kept alone when it can't be read. */
export function putQuietly(store, id, value) {
  if (!store.cache.unreadable?.(id)) store.cache.put(id, value);
}
