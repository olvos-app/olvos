// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Life events for the retirement plan (a one-off cost, extra monthly spending, a pause in saving), kept by calendar
// year so the age they fall at stays right, in the currency they were entered in.
import { randomUUID } from 'node:crypto';

import { currencies } from '../../shared/core/domain.mjs';
import { fail } from '../lib/errors.mjs';
import { holds, kept } from '../lib/kept.mjs';

export const LIFE_EVENTS_KEY = kept('planning-life-events-v1', 'lifeEvents', holds('events'));
export const LIFE_EVENT_KINDS = ['once', 'monthly', 'pause'];
const MAX_EVENTS = 40;

/** One event is well-formed: a name, a kind, a year, how many years, and an amount where the kind has one. */
export function validateLifeEvent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Send the life event.');
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name || name.length > 80) throw fail('Give the event a name of up to 80 characters.');
  if (!LIFE_EVENT_KINDS.includes(value.kind)) throw fail('Choose what kind of event it is.');
  if (!Number.isInteger(value.year) || value.year < 1900 || value.year > 2200) throw fail('Enter the year it starts.');
  const years = value.kind === 'once' ? 1 : value.years;
  if (!Number.isInteger(years) || years < 1 || years > 60) throw fail('Enter how many years it lasts, from 1 to 60.');
  const amount = value.kind === 'pause' ? 0 : value.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1e12) {
    throw fail('Enter an amount.');
  }
  if (value.kind !== 'pause' && (typeof value.currency !== 'string' || !Object.hasOwn(currencies, value.currency))) {
    throw fail('Choose a known currency.');
  }
  if (value.id !== undefined && (typeof value.id !== 'string' || !value.id || value.id.length > 64)) {
    throw fail('Invalid event.');
  }
  return {
    ...(value.id ? { id: value.id } : {}),
    name,
    kind: value.kind,
    year: value.year,
    years,
    amount,
    ...(value.kind === 'pause' ? {} : { currency: value.currency }),
  };
}

/** The stored list is well-formed (used by backups too). */
export function validateLifeEvents(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.events)) throw fail('Invalid life events.');
  if (value.events.length > MAX_EVENTS) throw fail(`Keep at most ${MAX_EVENTS} life events.`);
  const ids = new Set();
  for (const event of value.events) {
    const clean = validateLifeEvent(event);
    if (!clean.id || ids.has(clean.id)) throw fail('Invalid life events.');
    ids.add(clean.id);
  }
  return value;
}

export function createLifeEvents(store) {
  const list = () => store.cache.get(LIFE_EVENTS_KEY)?.events ?? [];
  const write = events => store.cache.put(LIFE_EVENTS_KEY, { events });
  return {
    get: () => ({ events: list() }),
    /** Add an event, or replace the one with the same id. */
    save(input) {
      const clean = validateLifeEvent(input);
      const events = list();
      if (clean.id && !events.some(e => e.id === clean.id)) {
        throw fail('That event no longer exists.', 404);
      }
      if (!clean.id && events.length >= MAX_EVENTS) throw fail(`Keep at most ${MAX_EVENTS} life events.`);
      const event = { ...clean, id: clean.id ?? randomUUID() };
      const next = clean.id ? events.map(e => (e.id === event.id ? event : e)) : [...events, event];
      next.sort((a, b) => a.year - b.year || a.name.localeCompare(b.name));
      write(next);
      return { event, events: next };
    },
    remove({ id } = {}) {
      const events = list();
      if (!events.some(e => e.id === id)) {
        throw fail('That event no longer exists.', 404);
      }
      const next = events.filter(e => e.id !== id);
      write(next);
      return { events: next };
    },
  };
}
