// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Review suggested transfers and refunds. Confirmations stay undoable while open: a wrong match would hide real money.
import '../../i18n/text/review';

import { Check, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { decideMatch, getMatches, type Match } from '../../lib/api';
import { useLateChanges } from '../../lib/latechanges';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Dialog, Empty, ReadFailed } from '../ui/ui';

export function ReviewMatches({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('review');
  const { format } = usePreferences();
  const [items, setItems] = useState<Match[] | null>(null);
  const [done, setDone] = useState<Record<string, 'confirmed' | 'dismissed'>>({});
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    getMatches()
      .then(data => live && setItems(data.items))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [attempt]);
  const key = (m: Match) => `${m.type}:${m.outId}:${m.inId}`;
  const { wrote, close } = useLateChanges(onClose, onChanged);
  async function act(match: Match, action: 'confirm' | 'undo' | 'dismiss') {
    setError('');
    try {
      await decideMatch(action, match);
      // One turned down counts nothing differently.
      if (action !== 'dismiss') wrote();
      setDone(({ [key(match)]: _old, ...rest }) =>
        action === 'undo' ? rest : { ...rest, [key(match)]: action === 'confirm' ? 'confirmed' : 'dismissed' },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title={t('matches.title')} wide onClose={close}>
      <p className="muted">{t('matches.intro')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {failed ? (
        <ReadFailed what={t('matches.readWhat')} onRetry={() => setAttempt(n => n + 1)} />
      ) : !items ? (
        <LoadState label={t('matches.title')} />
      ) : (
        !items.length && <Empty title={t('matches.none')} />
      )}
      <ul className="match-list">
        {items?.map(m => {
          const state = done[key(m)];
          return (
            <li key={key(m)} className={state ? 'done' : ''}>
              <div>
                <strong>
                  {t(`matches.${m.type}.title`)}, {format(Number(m.amount), m.currency)}
                </strong>
                <small>
                  {t('matches.out', {
                    description: m.out.description,
                    account: m.out.account,
                    date: shortDate(m.out.date),
                  })}
                </small>
                <small>
                  {t('matches.in', {
                    description: m.in.description,
                    account: m.in.account,
                    date: shortDate(m.in.date),
                  })}
                </small>
                <small>{t(`matches.${m.type}.effect`)}</small>
              </div>
              <div className="match-actions">
                {state === 'confirmed' ? (
                  <>
                    <span className="sort-done">
                      <Check size={14} /> {t('matches.confirmed')}
                    </span>
                    <button className="text-button" onClick={() => void act(m, 'undo')}>
                      <Undo2 size={13} /> {t('matches.undo')}
                    </button>
                  </>
                ) : state === 'dismissed' ? (
                  <span className="muted">{t('matches.notMatch')}</span>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => void act(m, 'dismiss')}>
                      {t('matches.notMatch')}
                    </Button>
                    <Button variant="primary" onClick={() => void act(m, 'confirm')}>
                      {t('matches.confirm')}
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="form-actions">
        <Button variant="primary" onClick={close}>
          {t('matches.done')}
        </Button>
      </div>
    </Dialog>
  );
}
