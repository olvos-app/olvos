// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// On every page, for whoever named them: someone used a release code (docs/beneficiaries.md), so Stop is one press away while
// the wait runs. Asked when the app opens, when the tab comes back into view, and every few minutes.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../components/ui/primitives/button';
import { getWaitingReleases, stopRelease } from '../lib/api';
import { shortDate } from '../lib/model';
import { useAuth } from './auth';

const EVERY = 10 * 60_000;
type Waiting = Awaited<ReturnType<typeof getWaitingReleases>>['waiting'];

export function ReleaseNotice() {
  const { t } = useTranslation('common');
  const { status } = useAuth();
  const signedIn = status.enabled && status.signedIn;
  const [waiting, setWaiting] = useState<Waiting>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Put aside until the page is opened again; the notices on every channel and in Settings still stand.
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const ask = () =>
      void getWaitingReleases()
        .then(found => live && setWaiting(found.waiting))
        .catch(() => {});
    ask();
    const seen = () => document.visibilityState === 'visible' && ask();
    document.addEventListener('visibilitychange', seen);
    const timer = window.setInterval(ask, EVERY);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', seen);
      window.clearInterval(timer);
    };
  }, [signedIn]);
  if (!signedIn || !waiting.length || hidden) return null;
  const first = waiting[0]!;
  const date = shortDate(first.opensAt.slice(0, 10));
  return (
    <div className="release-notice" role="region" aria-label={t('release.region')}>
      <p role="status">
        {first.stage === 'open'
          ? t('release.open', { name: first.name, count: waiting.length, more: waiting.length - 1 })
          : t('release.waiting', { name: first.name, date, count: waiting.length, more: waiting.length - 1 })}
      </p>
      {error && <p className="alert error">{error}</p>}
      <Button
        variant="danger"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError('');
          stopRelease()
            .then(() => setWaiting([]))
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        {t('release.stop')}
      </Button>
      <Button variant="ghost" onClick={() => setHidden(true)}>
        {t('release.hide')}
      </Button>
    </div>
  );
}
