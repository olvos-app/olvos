// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How syncing every source went, source by source: what came in, and for each one that didn't finish, its own way on
// (review what it found, try it again, or go to its card to sign in again). Sources updated only by importing
// statements aren't listed.
import '../../i18n/text/sources';

import { AlertCircle, Check, CircleDot, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '../../components/ui/primitives/button';
import { factsText } from '../../lib/listText';

export type SyncResult = { id: string; label: string; status: string; added?: number; message?: string };

export function SyncOutcome({
  results,
  busy,
  onSync,
  onShow,
  onClose,
}: {
  results: SyncResult[];
  busy: string;
  /** Sync the one source again: its review opens when it has something to confirm. */
  onSync: (id: string) => void;
  /** Bring the source's card into view: one waiting to be signed in again or set up is finished there. */
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('sources');
  const done = results.filter(r => r.status === 'synced');
  const added = done.reduce((sum, r) => sum + (r.added ?? 0), 0);
  const open = results.length - done.length;
  const quiet = done.filter(r => !r.added);
  return (
    <section className="card sync-outcome" aria-labelledby="sync-outcome-title">
      <div className="sync-outcome-head">
        <h2 id="sync-outcome-title">{t('outcome.title')}</h2>
        <Button variant="ghost" size="icon" aria-label={t('outcome.close')} onClick={onClose}>
          <X size={16} aria-hidden />
        </Button>
      </div>
      <p className="muted" role="status">
        {factsText([
          t('allUpToDate', { count: done.length }),
          added && t('newTransactions', { count: added }),
          open && t('outcome.open', { count: open }),
        ])}
        .
      </p>
      {/* Only what came in or needs something gets a row; the sources with nothing new share one line. */}
      <ul className="sync-outcome-list">
        {results
          .filter(r => r.status !== 'synced' || r.added)
          .map(r => {
            const ok = r.status === 'synced';
            const failed = r.status === 'error';
            const elsewhere = !ok && !failed && r.status !== 'review';
            const state = ok
              ? t('outcome.new', { count: r.added ?? 0 })
              : failed
                ? r.message || t('outcome.failed')
                : r.status === 'review'
                  ? t('outcome.review')
                  : t('outcome.attention');
            return (
              <li key={r.id} className={ok ? 'ok' : failed ? 'failed' : 'open'}>
                {ok ? (
                  <Check size={16} aria-hidden />
                ) : failed ? (
                  <AlertCircle size={16} aria-hidden />
                ) : (
                  <CircleDot size={16} aria-hidden />
                )}
                <span className="sync-outcome-name">{r.label}</span>
                <span className="sync-outcome-state">{state}</span>
                {elsewhere ? (
                  <Button
                    size="sm"
                    aria-label={t('outcome.showNamed', { label: r.label })}
                    onClick={() => onShow(r.id)}
                  >
                    {t('outcome.show')}
                  </Button>
                ) : (
                  !ok && (
                    <Button
                      size="sm"
                      disabled={!!busy}
                      aria-label={t(failed ? 'outcome.retryNamed' : 'outcome.reviewNamed', { label: r.label })}
                      onClick={() => onSync(r.id)}
                    >
                      {t(failed ? 'outcome.retry' : 'outcome.reviewAction')}
                    </Button>
                  )
                )}
              </li>
            );
          })}
      </ul>
      {quiet.length > 0 && (
        <p className="sync-outcome-rest">{t('outcome.quiet', { names: quiet.map(r => r.label).join(', ') })}</p>
      )}
    </section>
  );
}
