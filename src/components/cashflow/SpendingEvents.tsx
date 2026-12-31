// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Spending events as named date ranges (plus anything tagged with the name), costed against an ordinary day.
// Events never change transactions.
import '../../i18n/text/events';

import { CalendarRange, Pencil } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import {
  getSpendingEvents,
  peek,
  type ReadFailure,
  readFailure,
  removeSpendingEvent,
  saveSpendingEvent,
  type SpendingEvent,
  type SpendingEventInput,
} from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { continued, shortDate } from '../../lib/model';
import { formatNumber } from '../../lib/numbers.mjs';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { Card, Dialog, ReadFailed } from '../ui/ui';

/** `onPeriod` runs once an event's days are the reporting period, so the page can bring its payments into view. */
export function SpendingEvents({ onPeriod }: { onPeriod?: () => void }) {
  const { t } = useTranslation('events');
  const { workspace, revision, setPeriod } = useData();
  const { currency, format } = usePreferences();
  // What was last read for this currency, so coming back shows it at once.
  const [read, setRead] = useState<{ currency: string; events: SpendingEvent[] } | null>(() => {
    const kept = peek<{ events: SpendingEvent[] }>('events', { currency });
    return kept ? { currency, events: kept.events } : null;
  });
  // Amounts read in another currency are never shown under this one.
  const events = read?.currency === currency ? read.events : null;
  const [error, setError] = useState<ReadFailure>('');
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<SpendingEventInput | null>(null);
  useEffect(() => {
    let live = true;
    getSpendingEvents(currency)
      .then(data => {
        if (!live) return;
        setRead({ currency, events: data.events });
        setError('');
      })
      .catch(reason => live && setError(readFailure(reason)));
    return () => {
      live = false;
    };
  }, [workspace, revision, currency, refresh]);
  const add = () => setEditing({ name: '', start: localDate(), end: localDate(), accountIds: [] });
  return (
    <>
      <Card
        title={t('title')}
        // Empty and loading share the short shape: most people have no events, so the card never opens tall.
        className={!events?.length && !error ? 'card-offer' : undefined}
        subtitle={!events?.length && !error ? undefined : t('subtitle')}
        notes={!events?.length && !error ? [t('subtitle'), t('emptyBody')] : undefined}
        bodyClass={!events?.length && !error ? '' : undefined}
        action={
          events?.length ? (
            <button className="text-button" onClick={add}>
              {t('add')}
            </button>
          ) : (
            // Adding one needs nothing read first, so the button is there from the start.
            <Button onClick={add}>{t('add')}</Button>
          )
        }
      >
        {error && <ReadFailed what={t('readWhat')} failed={error} onRetry={() => setRefresh(n => n + 1)} />}
        {!events ? null : events.length ? (
          <div className="budget-grid goal-grid">
            {events.map(event => (
              <div className="goal-row spending-event" key={event.id}>
                <div className="goal-head">
                  <strong>{event.name}</strong>
                  {event.status !== 'past' && (
                    <span className="chip">{event.status === 'running' ? t('running') : t('upcoming')}</span>
                  )}
                  <button
                    className="icon-btn"
                    aria-label={t('edit', { name: event.name })}
                    onClick={() => setEditing(event)}
                  >
                    <Pencil size={14} />
                  </button>
                </div>
                <small className="muted">
                  {t('range', { from: shortDate(event.start), to: shortDate(event.end) })},{' '}
                  {event.status === 'running'
                    ? t('daysSoFar', { count: event.days })
                    : t('days', { count: event.span })}
                </small>
                <span className="num">
                  <strong>{format(event.spent)}</strong>
                  {event.count > 0 && (
                    <small className="muted">, {continued(t('tagged', { count: event.count }))}</small>
                  )}
                </span>
                {event.perDay !== null && (
                  <small className="muted">
                    {t('perDay', { amount: format(event.perDay) })},{' '}
                    {event.ratio === null ? t('usualUnknown') : t('ratio', { ratio: formatNumber(event.ratio) })}
                  </small>
                )}
                {event.categories.length > 0 && (
                  <p className="plan-groups">
                    {event.categories.map(row => (
                      <span className="chip" key={row.category}>
                        {categoryName(row.category)}: {format(row.amount)}
                      </span>
                    ))}
                  </p>
                )}
                {event.unconverted > 0 && <small role="status">{t('unconverted', { count: event.unconverted })}</small>}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setPeriod({ start: event.start, end: event.end });
                    onPeriod?.();
                  }}
                >
                  <CalendarRange size={14} /> {t('seePeriod')}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </Card>
      {editing && (
        <EventDialog
          event={editing}
          onClose={changed => {
            setEditing(null);
            if (changed) setRefresh(n => n + 1);
          }}
        />
      )}
    </>
  );
}

function EventDialog({ event, onClose }: { event: SpendingEventInput; onClose: (changed: boolean) => void }) {
  const { t } = useTranslation('events');
  const { workspace } = useData();
  const [draft, setDraft] = useState(event);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      onClose(true);
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => saveSpendingEvent(draft));
  }
  // Spending happens on cash accounts and cards; investments and property have nothing to add.
  const accounts = (workspace?.accounts ?? []).filter(account => account.kind === 'Cash' || account.kind === 'Debt');
  return (
    <Dialog title={event.id ? t('dialog.edit') : t('dialog.add')} onClose={() => onClose(false)} guard>
      <form className="form" onSubmit={submit}>
        <label>
          {t('dialog.name')}
          <input
            required
            maxLength={60}
            value={draft.name}
            placeholder={t('dialog.namePlaceholder')}
            onChange={e => setDraft({ ...draft, name: e.target.value })}
            autoFocus
          />
        </label>
        <div className="form-row">
          <label>
            {t('dialog.from')}
            <input
              type="date"
              required
              value={draft.start}
              onChange={e => setDraft({ ...draft, start: e.target.value })}
            />
          </label>
          <label>
            {t('dialog.to')}
            <input
              type="date"
              required
              min={draft.start}
              value={draft.end}
              onChange={e => setDraft({ ...draft, end: e.target.value })}
            />
          </label>
        </div>
        {accounts.length > 1 && (
          <fieldset className="goal-accounts">
            <legend>{t('dialog.accounts')}</legend>
            {accounts.map(account => (
              <label className="check" key={account.id}>
                <input
                  type="checkbox"
                  checked={draft.accountIds.includes(account.id)}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      accountIds: e.target.checked
                        ? [...draft.accountIds, account.id]
                        : draft.accountIds.filter(id => id !== account.id),
                    })
                  }
                />
                {account.name}
              </label>
            ))}
            <small className="muted">{t('dialog.accountsHint')}</small>
          </fieldset>
        )}
        {draft.name.trim() && <small className="muted">{t('dialog.tagHint', { name: draft.name.trim() })}</small>}
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          {event.id && (
            <ConfirmStep
              note={t('dialog.removeConfirm')}
              action={t('dialog.confirmRemoval')}
              busy={busy}
              onConfirm={() => run(() => removeSpendingEvent(event.id!))}
              trigger={ask => (
                <button type="button" className="text-button" disabled={busy} onClick={ask}>
                  {t('dialog.remove')}
                </button>
              )}
            />
          )}
          <Button variant="secondary" type="button" disabled={busy} onClick={() => onClose(false)}>
            {t('dialog.cancel')}
          </Button>
          <Button variant="primary" disabled={busy}>
            {busy ? t('dialog.saving') : t('dialog.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
