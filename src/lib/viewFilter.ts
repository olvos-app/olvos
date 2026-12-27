// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A search typed on a page, for the assistant's "this": "these transactions" then means the ones the search shows.
// Held in memory only, for the page that set it, and gone when that page closes.
import { useEffect, useSyncExternalStore } from 'react';

const MAX = 60;
let current: { holder: symbol; text: string } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

/** Shares the page's search (or nothing) while the page is open. */
export function useShareFilter(text: string | null) {
  const value = text?.replace(/\s+/g, ' ').trim().slice(0, MAX) || null;
  useEffect(() => {
    if (!value) return;
    const holder = Symbol('filter');
    current = { holder, text: value };
    notify();
    return () => {
      if (current?.holder !== holder) return;
      current = null;
      notify();
    };
  }, [value]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => current?.text ?? null;

/** The search on the open page, if any. */
export function useSharedFilter(): string | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
