// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone app's lock screen: asks for the device unlock on opening and after a while away (shared/app/applock.mjs);
// in the background the content is covered, so the app switcher shows no figures.
import { Lock } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { shouldLock } from '../../shared/app/applock.mjs';
import { Logo } from '../components/identity/Logo';
import { Button } from '../components/ui/primitives/button';
import { askUnlock, lockKind, tellShell, useAppLock } from '../lib/applock';

/** An ask that never came back (the phone dropped its sheet) stops counting as one after this long. */
const STALE_MS = 60_000;

export function AppLock() {
  const { t } = useTranslation('common');
  const enabled = useAppLock();
  const [locked, setLocked] = useState(enabled);
  const [covered, setCovered] = useState(false);
  const hiddenAt = useRef<number | null>(null);
  // When the phone's sheet was asked for, while it is up: its own comings and goings are no trip out.
  const askedAt = useRef<number | null>(null);
  const asking = () => askedAt.current !== null && Date.now() - askedAt.current < STALE_MS;
  const unlockButton = useRef<HTMLButtonElement>(null);

  const unlock = useCallback(async () => {
    if (asking()) return;
    askedAt.current = Date.now();
    try {
      // A phone whose own lock was removed has nothing left to check against: the app opens rather than stay shut.
      const ok = (await lockKind()) === 'none' || (await askUnlock(t('appLock.reason'), t('appLock.cancel')));
      if (ok) setLocked(false);
    } finally {
      askedAt.current = null;
    }
  }, [t]);

  // The shell's cover in the app switcher follows the lock, from the first start on.
  useEffect(() => tellShell(enabled), [enabled]);

  useEffect(() => {
    if (shouldLock({ enabled, opening: true })) void unlock();
    // Only at the start: turning the lock on later doesn't lock the app there and then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const change = () => {
      if (asking()) return;
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now();
        if (enabled) setCovered(true);
        return;
      }
      if (shouldLock({ enabled, hiddenAt: hiddenAt.current })) {
        setLocked(true);
        void unlock();
      }
      hiddenAt.current = null;
      setCovered(false);
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, [enabled, unlock]);

  const shown = enabled && (locked || covered);
  // While it is shown, the app behind it can't be reached: no focus, no keys, nothing for a screen reader.
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    root.inert = shown;
    if (shown && locked) unlockButton.current?.focus();
    return () => {
      root.inert = false;
    };
  }, [shown, locked]);

  if (!shown) return null;
  // Outside the app's own tree (the end of the page), so making the app inert leaves this reachable.
  return createPortal(
    <div
      className="app-lock"
      role={locked ? 'dialog' : undefined}
      aria-modal={locked || undefined}
      aria-label={t('appLock.title')}
    >
      <Logo size={40} />
      {locked && (
        <>
          <p>{t('appLock.title')}</p>
          <Button ref={unlockButton} variant="primary" onClick={() => void unlock()}>
            <Lock size={15} />
            {t('appLock.unlock')}
          </Button>
        </>
      )}
    </div>,
    document.body,
  );
}
