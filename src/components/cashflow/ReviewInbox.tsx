// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Everything waiting for a person: decisions that change the numbers first, then new transactions to confirm.
import '../../i18n/text/review';

import { ChevronRight, Undo2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useKeptFocus } from '../../app/useKeptFocus';
import {
  confirmAllReview,
  confirmReview,
  getReview,
  restoreReview,
  type ReviewInbox as Inbox,
  type ReviewItem,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Dialog, Empty, ReadFailed } from '../ui/ui';
import { CategoryEditor } from './CategoryEditor';

type Other = 'oneoffs' | 'matches' | 'sort';

export function ReviewInbox({
  onOpen,
  onClose,
}: {
  onOpen: (dialog: Other) => void;
  onClose: (changed: boolean) => void;
}) {
  const { t } = useTranslation('review');
  const { format, currency } = usePreferences();
  const { workspace } = useData();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [rows, setRows] = useState<ReviewItem[]>([]);
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [before, setBefore] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(false);
    getReview(currency)
      .then(data => {
        if (!live) return;
        setInbox(data);
        // Confirmed rows stay on screen, so they can be undone.
        setRows(list => {
          const kept = list.filter(r => confirmed[r.id] && !data.items.some(i => i.id === r.id));
          return [...data.items, ...kept].sort((a, b) => b.date.localeCompare(a.date));
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `confirmed` only says which rows to keep; it asks nothing
  }, [currency, workspace, before, attempt]);

  async function run(action: () => Promise<unknown>) {
    setError('');
    try {
      await action();
      setChanged(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const confirm = (row: ReviewItem, undo = false) =>
    run(async () => {
      await confirmReview(row.id, undo);
      setConfirmed(c => ({ ...c, [row.id]: !undo }));
    });
  const confirmAll = () =>
    run(async () => {
      const result = await confirmAllReview(rows.reduce((at, r) => (r.addedAt > at ? r.addedAt : at), ''));
      setConfirmed(c => ({ ...c, ...Object.fromEntries(rows.map(r => [r.id, true])) }));
      setBefore(result.before);
    });
  const undoAll = () =>
    run(async () => {
      await restoreReview(before!);
      setConfirmed({});
      setBefore(null);
    });

  const open = rows.filter(r => !confirmed[r.id]);
  // One key: C confirms the top one, while the focus is on the list, so speech or a stray key elsewhere never does.
  function key(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key.toLowerCase() !== 'c' || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if ((event.target as HTMLElement).closest('input,textarea,[role=listbox]')) return;
    if (open[0]) void confirm(open[0]);
  }
  // The button pressed goes with its row's answer: the next one takes the focus, or Done after the last.
  useKeptFocus(confirmed, '.match-list [data-confirm], [data-done]');

  const others: { id: Other; count: number }[] = inbox
    ? [
        { id: 'oneoffs', count: inbox.oneOffs },
        { id: 'matches', count: inbox.matches },
        { id: 'sort', count: inbox.uncategorized },
      ]
    : [];
  const waiting = others.filter(o => o.count > 0);
  return (
    <Dialog title={t('title')} wide onClose={() => onClose(changed)}>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {failed && <ReadFailed what={t('readWhat')} onRetry={() => setAttempt(n => n + 1)} />}
      {!inbox ? (
        !failed && <LoadState label={t('loading')} rows={4} />
      ) : !waiting.length && !rows.length ? (
        <Empty title={t('caughtUp')}>{t('caughtUpBody')}</Empty>
      ) : (
        <>
          {waiting.length > 0 && (
            <div className="review-links">
              {waiting.map(o => (
                <button key={o.id} onClick={() => onOpen(o.id)}>
                  <span>{t(`others.${o.id}`, { count: o.count })}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          )}
          {rows.length > 0 && (
            <>
              <p className="muted">{open.length ? t('fresh', { count: inbox.fresh }) : t('allConfirmed')}</p>
              <ul className="match-list" onKeyDown={key}>
                {rows.map(row => (
                  <li key={row.id} className={confirmed[row.id] ? 'done' : ''}>
                    <div>
                      <strong>
                        {row.kind === 'Income' ? '+' : '−'}
                        {format(Number(row.amount), row.currency)}
                      </strong>
                      <small>
                        {row.description}, {row.account}, {shortDate(row.date)}
                      </small>
                    </div>
                    <div className="match-actions">
                      {confirmed[row.id] ? (
                        before === null && (
                          <button className="text-button" onClick={() => void confirm(row, true)}>
                            <Undo2 size={13} /> {t('undo')}
                          </button>
                        )
                      ) : (
                        <>
                          <CategoryEditor transaction={row} />
                          <Button
                            variant="secondary"
                            data-confirm
                            aria-label={t('confirmLabel', { description: row.description })}
                            onClick={() => void confirm(row)}
                          >
                            {t('looksRight')}
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <div className="form-actions">
        {before !== null && (
          <Button variant="secondary" onClick={() => void undoAll()}>
            <Undo2 size={13} /> {t('undo')}
          </Button>
        )}
        {open.length > 1 && (
          <Button variant="secondary" onClick={() => void confirmAll()}>
            {t('allLookRight')}
          </Button>
        )}
        <Button data-done variant="primary" onClick={() => onClose(changed)}>
          {t('done')}
        </Button>
      </div>
    </Dialog>
  );
}
