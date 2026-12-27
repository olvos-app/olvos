// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Offers a reload when a tab coming back into view finds the server serves a newer app file (checked every few
// minutes at most). Nothing reloads by itself, so nothing typed is lost.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../components/ui/primitives/button';
import { servedPage } from '../lib/api';
import { APP } from '../lib/server';

const EVERY = 5 * 60_000;

/** The app file a page loads: its module script under /assets/. */
export function entryOf(html: string): string | null {
  return html.match(/<script[^>]*type="module"[^>]*src="([^"]*\/assets\/[^"]+\.js)"/)?.[1] ?? null;
}

function running(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script ? new URL(script.src, location.href).pathname : null;
}

export function UpdateNotice() {
  const { t } = useTranslation('common');
  // The newer app file found, until reloaded or put off; one put off is not offered again.
  const [ready, setReady] = useState<string | null>(null);
  const last = useRef(0);
  const later = useRef<string | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD || APP) return;
    const current = running();
    if (!current) return;
    const check = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last.current < EVERY) return;
      last.current = Date.now();
      // Offline or the server restarting: no page, and the next look will tell.
      const page = await servedPage();
      const found = page && entryOf(page);
      const next = found && new URL(found, location.href).pathname;
      if (next && next !== current && next !== later.current) setReady(next);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, EVERY);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, []);

  if (!ready) return null;
  return (
    <div className="undo-toast update-toast" role="region" aria-label={t('update.region')} aria-live="polite">
      <span>{t('update.ready')}</span>
      <Button variant="secondary" onClick={() => location.reload()}>
        {t('update.reload')}
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          later.current = ready;
          setReady(null);
        }}
      >
        {t('update.later')}
      </Button>
    </div>
  );
}
