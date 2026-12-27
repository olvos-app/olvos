// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What waits for a look (inbox questions, alerts), told to the shell, so a phone can list them in More and mark the
// More tab, and a request to open one of them from there.

import { useSyncExternalStore } from 'react';

import type { Inbox } from './api';

type Kind = 'inbox' | 'alerts';
const counts: Record<Kind, number> = { inbox: 0, alerts: 0 };
const listeners = new Set<() => void>();
let snapshot = { ...counts };

/** Kept by the inbox and the alerts as their counts change. */
export function setAttention(kind: Kind, count: number) {
  if (counts[kind] === count) return;
  counts[kind] = count;
  snapshot = { ...counts };
  for (const listener of listeners) listener();
}

/** How many inbox questions and alerts wait now. */
export const useAttention = () =>
  useSyncExternalStore(
    change => {
      listeners.add(change);
      return () => listeners.delete(change);
    },
    () => snapshot,
  );

/** The inbox as the shell last read it, so a page can say what is next without asking again. */
type InboxState = { data: Inbox | null; failed: boolean; retry: () => void };
let inbox: InboxState = { data: null, failed: false, retry: () => {} };
const inboxListeners = new Set<() => void>();

/** Kept by the inbox: its latest answer, or that it couldn't be read. */
export function setInbox(next: InboxState) {
  if (next.data === inbox.data && next.failed === inbox.failed && next.retry === inbox.retry) return;
  inbox = next;
  setAttention('inbox', next.data?.count ?? 0);
  for (const listener of inboxListeners) listener();
}

export const useInbox = () =>
  useSyncExternalStore(
    change => {
      inboxListeners.add(change);
      return () => inboxListeners.delete(change);
    },
    () => inbox,
  );

const OPEN = 'olvos:open-attention';
/** Opens the inbox or the alerts as if their own button was pressed; on closing, focus goes to `back`. */
export function openAttention(kind: Kind, back: HTMLElement | null) {
  window.dispatchEvent(new CustomEvent(OPEN, { detail: { kind, back } }));
}
/** Called by the inbox or the alerts when asked to open from elsewhere, with where focus goes on closing. */
export function onOpenAttention(kind: Kind, open: (back: HTMLElement | null) => void) {
  const listener = (event: Event) => {
    const { detail } = event as CustomEvent<{ kind: Kind; back: HTMLElement | null }>;
    if (detail.kind === kind) open(detail.back);
  };
  window.addEventListener(OPEN, listener);
  return () => window.removeEventListener(OPEN, listener);
}
