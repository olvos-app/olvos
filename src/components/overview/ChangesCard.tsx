// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Since your last visit: what syncs, imports and edits changed, with net worth's move split into the money changing and
// Olvos learning more, and the full list behind it.
import '../../i18n/text/changes';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { moveOf, summarize } from '../../../shared/app/changes.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type ChangeRecord, type Changes, getChanges, markChangesSeen, peek } from '../../lib/api';
import { listText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { Card, Dialog, Empty, InfoTip } from '../ui/ui';

type Counts = ReturnType<typeof summarize>['counts'];
const ORDER: (keyof Counts)[] = ['recent', 'history', 'removedRows', 'added', 'removed', 'updated', 'corrected'];

export function ChangesCard() {
  const { t } = useTranslation('changes');
  const { workspace, revision } = useData();
  const { value, format } = usePreferences();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const read = useRead<Changes | null>(
    () => (workspace ? getChanges() : Promise.resolve(null)),
    [Boolean(workspace)],
    () => peek<Changes>('changes', { limit: 500 }) ?? null,
    [revision],
  );
  const data = read.data;
  if (!data || data.unseen === 0) return null;
  const unseen = data.changes.filter(c => data.seen === null || c.at > data.seen);
  const { counts, money, learned } = summarize(unseen, value);
  const parts = ORDER.filter(key => counts[key] > 0).map(key => t(`counts.${key}`, { count: counts[key] }));
  const amount = (n: number | null) => (n === null ? t('unknownMove') : format(n, undefined, { sign: n !== 0 }));
  async function seen() {
    setBusy(true);
    setError('');
    try {
      await markChangesSeen();
      read.retry();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title={t('title')}
      surface="insight"
      className="changes-card"
      footer={
        <div className="changes-actions">
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            {t('see')}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void seen()}>
            {t('seen')}
          </Button>
        </div>
      }
    >
      <p className="changes-counts">{listText(parts)}</p>
      <dl className="changes-split">
        <div>
          <dt>
            {t('money')} <InfoTip label={t('money')}>{t('moneyInfo')}</InfoTip>
          </dt>
          <dd className={money !== null && money < 0 ? 'negative' : ''}>{amount(money)}</dd>
        </div>
        <div>
          <dt>
            {t('learned')} <InfoTip label={t('learned')}>{t('learnedInfo')}</InfoTip>
          </dt>
          <dd className="muted">{amount(learned)}</dd>
        </div>
      </dl>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {open && <ChangesList changes={data.changes} onClose={() => setOpen(false)} />}
    </Card>
  );
}

/** Every recorded change the viewer can see, newest first, each account with its value before and after. */
export function ChangesList({ changes, onClose }: { changes: ChangeRecord[]; onClose: () => void }) {
  const { t } = useTranslation('changes');
  const { value, format } = usePreferences();
  const native = (amount: string | null, currency: string) =>
    amount === null ? t('unknownMove') : format(Number(amount), currency);
  return (
    <Dialog title={t('all')} onClose={onClose}>
      {changes.length === 0 ? (
        <Empty title={t('empty')}>{t('emptyHint')}</Empty>
      ) : (
        <ol className="changes-list">
          {changes.map(change => (
            <li key={change.id}>
              <h3 className="changes-when">
                {t(`causes.${change.cause.kind}` as const)}, {shortDate(change.at)}{' '}
                {new Date(change.at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })}
              </h3>
              <ul>
                {change.accounts.map(entry => {
                  const move = moveOf(entry, value);
                  const rows = entry.rows.recent + entry.rows.history + entry.rows.removed;
                  return (
                    <li key={entry.id} className="changes-entry" data-kind={entry.kind}>
                      <span className="changes-name">
                        <strong>{entry.name}</strong>
                        <small className="muted">
                          {t(`kinds.${entry.kind}` as const)}
                          {rows > 0 && entry.kind !== 'rows' ? ', ' : ''}
                          {rows > 0 && t('rows', entry.rows)}
                        </small>
                      </span>
                      {entry.kind !== 'rows' && (
                        <span className="changes-values">
                          {entry.before && (
                            <s className="muted">{native(entry.before.amount, entry.before.currency)}</s>
                          )}
                          {entry.after && <span>{native(entry.after.amount, entry.after.currency)}</span>}
                          {move !== null && move !== 0 && (
                            <small className={move < 0 ? 'negative' : 'positive'}>
                              {format(move, undefined, { sign: true })}
                            </small>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
