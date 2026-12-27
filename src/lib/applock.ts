// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone app's lock, kept on this phone only (another may have no Face ID); native side in LockPlugin.swift and
// LockPlugin.java under mobile/. A browser has no lock.
import { useSyncExternalStore } from 'react';

import { native } from './native';
import { APP } from './server';

/** What unlocks this phone: Face ID, a fingerprint, Optic ID, another biometric, only its passcode, or nothing. */
export type LockKind = 'face' | 'fingerprint' | 'optic' | 'biometric' | 'passcode' | 'none';

export async function lockKind(): Promise<LockKind> {
  const call = native();
  if (!call) return 'none';
  try {
    const answer = await call('Lock', 'kind');
    const kind = answer.kind;
    return kind === 'face' || kind === 'fingerprint' || kind === 'optic' || kind === 'biometric' || kind === 'passcode'
      ? kind
      : 'none';
  } catch {
    return 'none';
  }
}

/** Asks the phone to confirm it is its usual person; true when unlocked, false when cancelled or failed. */
export async function askUnlock(reason: string, cancel: string): Promise<boolean> {
  const call = native();
  if (!call) return true;
  try {
    const answer = await call('Lock', 'unlock', { reason, cancel });
    return answer.unlocked === true;
  } catch {
    return false;
  }
}

const KEY = 'olvos-app-lock';
const listeners = new Set<() => void>();
function read(): boolean {
  if (!APP) return false;
  try {
    return localStorage.getItem(KEY) === 'on'; // convention: allow storage
  } catch {
    return false;
  }
}
/** Turns the lock on or off on this phone. */
export function setAppLock(on: boolean) {
  try {
    if (on) {
      localStorage.setItem(KEY, 'on'); // convention: allow storage
    } else {
      localStorage.removeItem(KEY); // convention: allow storage
    }
  } catch {
    // Storage refused: the lock stays as it was.
  }
  listeners.forEach(listener => listener());
  tellShell(on);
}
/** The shell covers the app in the phone's app switcher while the lock is on (LockPlugin); told on every start too. */
export function tellShell(on: boolean) {
  void native()?.('Lock', 'setOn', { on }).catch(() => {});
}
/** Whether the lock is on on this phone, kept current when it is turned on or off. */
export function useAppLock(): boolean {
  return useSyncExternalStore(
    change => {
      listeners.add(change);
      return () => listeners.delete(change);
    },
    read,
    () => false,
  );
}
