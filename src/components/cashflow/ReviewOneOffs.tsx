// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Large payments that could distort everything else, each with one question; nothing changes until answered.
import '../../i18n/text/review';

import { Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { decideOneOff, getOneOffs, type OneOff, type OneOffDecision } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { useLateChanges } from '../../lib/latechanges';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Dialog, Empty, ReadFailed } from '../ui/ui';

export function ReviewOneOffs({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('review');
  const { format, currency } = usePreferences();
  const [rows, setRows] = useState<OneOff[] | null>(null);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    getOneOffs(currency)
      .then(data => live && setRows([...data.items, ...data.decided].sort((a, b) => b.value - a.value)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [currency, attempt]);
  const { wrote, close } = useLateChanges(onClose, onChanged);
  async function decide(row: OneOff, decision: OneOffDecision | null) {
    setError('');
    try {
      await decideOneOff(row.id, decision);
      wrote();
      setRows(list => list?.map(r => (r.id === row.id ? { ...r, decision } : r)) ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title={t('oneoffs.title')} wide onClose={close}>
      <p className="muted">{t('oneoffs.intro')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {failed ? (
        <ReadFailed what={t('oneoffs.readWhat')} onRetry={() => setAttempt(n => n + 1)} />
      ) : !rows ? (
        <LoadState label={t('oneoffs.title')} />
      ) : (
        !rows.length && <Empty title={t('oneoffs.none')} />
      )}
      <ul className="match-list">
        {rows?.map(row => (
          <li key={row.id} className={row.decision ? 'done' : ''}>
            <div>
              <strong>
                {row.kind === 'Income' ? t('oneoffs.in') : t('oneoffs.out')}: {format(row.value)}
              </strong>
              <small>
                {t('oneoffs.where', { description: row.description, account: row.account, date: shortDate(row.date) })}
              </small>
              <small>{t('oneoffs.countedAs', { category: categoryName(row.category) })}</small>
            </div>
            <div className="match-actions">
              {row.decision ? (
                <>
                  <small>{t(`oneoffs.decided.${row.decision}`)}</small>
                  <button className="text-button" onClick={() => void decide(row, null)}>
                    <Undo2 size={13} /> {t('oneoffs.undo')}
                  </button>
                </>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => void decide(row, 'normal')}>
                    {t('oneoffs.normal')}
                  </Button>
                  <Button variant="secondary" onClick={() => void decide(row, 'oneoff')}>
                    {t('oneoffs.oneoff')}
                  </Button>
                  <Button variant="primary" onClick={() => void decide(row, 'moved')}>
                    {t('oneoffs.moved')}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <Button variant="primary" onClick={close}>
          {t('oneoffs.done')}
        </Button>
      </div>
    </Dialog>
  );
}
