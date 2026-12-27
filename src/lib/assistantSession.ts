// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The assistant panel's state in this tab: open conversation, open panel, a question waiting to be asked. Memory only,
// except the button and panel width per device; a question never goes in the address.
import { useSyncExternalStore } from 'react';

import { pageKey } from '../../shared/app/pages.mjs';
import { keptValue } from './keptfor.mjs';
import { currentOpener } from './opener';

type Session = {
  threadId: string | null;
  /** Counts the conversations opened or begun, so an answer still being written goes only to its own. */
  visit: number;
  open: boolean;
  /** A question waiting to be asked; `id` lets the same words be asked twice, `focus` names a card it is about. */
  pending: { question: string; id: number; focus: string | null } | null;
  /** Counts changes to the list of conversations (asked, renamed, deleted), so lists can refresh. */
  threadsVersion: number;
  /** The floating button beside every page; a per-device choice (Settings → AI assistant). */
  button: boolean;
  /** How wide the panel is on a wide screen, in pixels: dragged at its edge, kept for this device. */
  width: number;
};

/** The panel's width limits on a wide screen. */
export const PANEL_WIDTH = { min: 360, normal: 440, wide: 760, max: 960 } as const;
const WIDTH_KEY = 'olvos-assistant-width';
function readWidth() {
  try {
    const saved = Number(localStorage.getItem(WIDTH_KEY)); // convention: allow storage
    return saved >= PANEL_WIDTH.min && saved <= PANEL_WIDTH.max ? saved : PANEL_WIDTH.normal;
  } catch {
    return PANEL_WIDTH.normal;
  }
}

const BUTTON_KEY = 'olvos-assistant-button';
function readButton() {
  try {
    const choice = localStorage.getItem(BUTTON_KEY); // convention: allow storage
    if (choice) return choice !== 'off';
    // Hiding the assistant's page hides its button too. Read only for the person it was kept for, so not before it is
    // known who that is.
    return !(keptValue(localStorage, 'olvos-hidden-pages') ?? '').split('|').map(pageKey).includes('assistant'); // convention: allow storage
  } catch {
    return true;
  }
}
// The button's choice is read when first asked for, once the person signed in is known.
let button: boolean | undefined;
let session: Session = {
  threadId: null,
  visit: 0,
  open: false,
  pending: null,
  threadsVersion: 0,
  get button() {
    return (button ??= readButton());
  },
  width: readWidth(),
};
/** What had the focus when the panel was asked to open, so closing can give it back. */
let opener: HTMLElement | null = null;
const listeners = new Set<() => void>();
const set = (next: Partial<Session>) => {
  session = { ...session, ...next };
  listeners.forEach(listener => listener());
};

export const assistantSession = {
  get: () => session,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Open a conversation, or begin a new one (null). */
  setThread: (threadId: string | null) => set({ threadId, visit: session.visit + 1 }),
  /** The conversation shown has this id from now on (its first answer gave it one). */
  nameThread: (threadId: string | null) => set({ threadId }),
  /** A question is asked in the conversation shown: gives the visit its answer belongs to. */
  startVisit: () => {
    set({ visit: session.visit + 1 });
    return session.visit;
  },
  setOpen(open: boolean) {
    // Noted now, not once the panel shows: by then its question box has taken the focus.
    if (open && !session.open) opener = currentOpener();
    set({ open });
  },
  /** What opened the panel, while it is still on the page. */
  opener: () => (opener?.isConnected ? opener : null),
  /** A new panel width, kept within its limits and remembered for this device. */
  setWidth(width: number) {
    const next = Math.round(Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, width)));
    try {
      localStorage.setItem(WIDTH_KEY, String(next)); // convention: allow storage
    } catch {
      // private window: the width lasts for this visit
    }
    set({ width: next });
  },
  /** Ask `question` in the panel when it next shows; `focus` names what on the page it is about. */
  ask: (question: string, focus: string | null = null) => {
    const q = question.trim();
    if (q) set({ pending: { question: q, id: (session.pending?.id ?? 0) + 1, focus } });
  },
  /** The question waiting, once; null when there is none. */
  take: () => {
    const pending = session.pending;
    if (pending) set({ pending: null });
    return pending ? { question: pending.question, focus: pending.focus } : null;
  },
  threadsChanged: () => set({ threadsVersion: session.threadsVersion + 1 }),
  setButton: (button: boolean) => {
    try {
      localStorage.setItem(BUTTON_KEY, button ? 'on' : 'off'); // convention: allow storage
    } catch {
      // Blocked storage: the choice holds for this visit.
    }
    set({ button, ...(button ? {} : { open: false }) });
  },
};

export function useAssistantSession() {
  return useSyncExternalStore(assistantSession.subscribe, assistantSession.get, assistantSession.get);
}
