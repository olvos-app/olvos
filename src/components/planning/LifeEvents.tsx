// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Life events in the retirement plan (one-off costs, extra monthly spending, years without saving), counted at the
// ages they fall (shared/planning/lifeevents.mjs).
import '../../i18n/text/planning';

import { Pencil, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  getLifeEvents,
  type LifeEvent,
  type LifeEventInput,
  peek,
  removeLifeEvent,
  saveLifeEvent,
} from '../../lib/api';
import { NumberInput } from '../ui/NumberInput';
import { Button } from '../ui/primitives/button';
import { Card, Dialog, Segmented } from '../ui/ui';

/** The saved life events; null until they load, and while a failed read is retried. */
export function useLifeEvents() {
  const read = useRead(
    () => getLifeEvents().then(result => result.events),
    [],
    () => peek<{ events: LifeEvent[] }>('planning/events')?.events ?? null,
  );
  // A change shows at once; the next read of the saved events replaces it.
  const [edited, setEdited] = useState<{ base: LifeEvent[] | null; events: LifeEvent[] } | null>(null);
  const events = edited && edited.base === read.data ? edited.events : read.data;
  const setEvents = (next: LifeEvent[]) => setEdited({ base: read.data, events: next });
  return { events, setEvents, failed: !events && read.failed, retry: read.retry };
}

export function LifeEvents({
  events: read,
  age,
  onChange,
}: {
  /** Null while they are read: the card stands as it does with none, with nothing to press yet. */
  events: LifeEvent[] | null;
  age: number;
  onChange: (events: LifeEvent[]) => void;
}) {
  const { t } = useTranslation('planning');
  const events = read ?? [];
  const { format, currency } = usePreferences();
  const [editing, setEditing] = useState<LifeEventInput | null>(null);
  const thisYear = new Date().getFullYear();
  const ageIn = (year: number) => Math.round(age) + (year - thisYear);
  const add = () => setEditing({ name: '', kind: 'once', year: thisYear + 1, years: 1, amount: 0, currency });
  function describe(e: LifeEvent) {
    const amount = e.currency ? format(e.amount, e.currency, { compact: true }) : '';
    const last = e.year + e.years - 1;
    const ages =
      e.years > 1 ? t('life.ages', { from: ageIn(e.year), to: ageIn(last) }) : t('life.age', { age: ageIn(e.year) });
    if (e.kind === 'once') return t('life.onceText', { amount, year: e.year, ages });
    if (e.kind === 'monthly') return t('life.monthlyText', { amount, year: e.year, count: e.years, ages });
    return t('life.pauseText', { year: e.year, count: e.years, ages });
  }
  return (
    <>
      <Card
        title={t('life.title')}
        // The explanation shows inline while empty, behind the info icon once events exist.
        subtitle={events.length ? undefined : t('life.subtitle')}
        notes={events.length ? [t('life.subtitle')] : undefined}
        bodyClass={events.length ? undefined : ''}
        action={
          events.length ? (
            <button className="text-button" onClick={add}>
              <Plus size={13} /> {t('life.add')}
            </button>
          ) : (
            <Button onClick={add} disabled={!read}>
              {t('life.add')}
            </Button>
          )
        }
      >
        {events.length ? (
          <ul className="life-events">
            {events.map(e => (
              <li key={e.id} className={e.year + e.years - 1 < thisYear ? 'muted' : undefined}>
                <div>
                  <strong>{e.name}</strong>
                  <small className="muted">{describe(e)}</small>
                </div>
                <button
                  className="icon-btn"
                  aria-label={t('life.edit', { name: e.name })}
                  onClick={() => setEditing(e)}
                >
                  <Pencil size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      {editing && (
        <LifeEventDialog
          event={editing}
          onClose={next => {
            setEditing(null);
            if (next) onChange(next);
          }}
        />
      )}
    </>
  );
}

function LifeEventDialog({ event, onClose }: { event: LifeEventInput; onClose: (events: LifeEvent[] | null) => void }) {
  const { t } = useTranslation('planning');
  const { currency } = usePreferences();
  const [draft, setDraft] = useState(event);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  async function run(action: () => Promise<{ events: LifeEvent[] }>) {
    setBusy(true);
    setError('');
    try {
      onClose((await action()).events);
    } catch (reason) {
      setError((reason as Error).message);
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() =>
      saveLifeEvent({
        ...draft,
        years: draft.kind === 'once' ? 1 : draft.years,
        amount: draft.kind === 'pause' ? 0 : draft.amount,
        currency: draft.kind === 'pause' ? undefined : (draft.currency ?? currency),
      }),
    );
  }
  return (
    <Dialog title={event.id ? t('life.dialog.edit') : t('life.dialog.add')} onClose={() => onClose(null)} guard>
      <form className="form" onSubmit={submit}>
        <label>
          {t('life.dialog.name')}
          <input
            required
            maxLength={80}
            value={draft.name}
            placeholder={t('life.dialog.namePlaceholder')}
            onChange={e => setDraft({ ...draft, name: e.target.value })}
            autoFocus
          />
        </label>
        <Segmented
          label={t('life.dialog.kind')}
          value={draft.kind}
          onChange={kind =>
            setDraft({ ...draft, kind, years: kind === 'once' ? 1 : Math.max(draft.years, kind === 'pause' ? 1 : 2) })
          }
          options={[
            { value: 'once', label: t('life.kinds.once') },
            { value: 'monthly', label: t('life.kinds.monthly') },
            { value: 'pause', label: t('life.kinds.pause') },
          ]}
        />
        <small className="muted">{t(`life.kindHints.${draft.kind}`)}</small>
        <div className="form-row">
          <label>
            {draft.kind === 'once' ? t('life.dialog.year') : t('life.dialog.from')}
            <NumberInput
              money={false}
              inputMode="numeric"
              required
              value={draft.year}
              onValue={year => setDraft({ ...draft, year: Math.trunc(year) })}
            />
          </label>
          {draft.kind !== 'once' && (
            <label>
              {t('life.dialog.years')}
              <NumberInput
                money={false}
                inputMode="numeric"
                required
                value={draft.years}
                onValue={years => setDraft({ ...draft, years: Math.trunc(years) })}
              />
            </label>
          )}
          {draft.kind !== 'pause' && (
            <label>
              {draft.kind === 'monthly'
                ? t('life.dialog.monthly', { currency: draft.currency ?? currency })
                : t('life.dialog.cost', { currency: draft.currency ?? currency })}
              <NumberInput required blankZero value={draft.amount} onValue={amount => setDraft({ ...draft, amount })} />
            </label>
          )}
        </div>
        <small className="muted">{t('life.dialog.todayMoney')}</small>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {removing && event.id && (
          <div role="alert">
            {t('life.dialog.removeConfirm')}{' '}
            <Button
              variant="danger"
              type="button"
              disabled={busy}
              onClick={() => void run(() => removeLifeEvent(event.id!))}
            >
              {t('life.dialog.confirmRemoval')}
            </Button>
          </div>
        )}
        <div className="form-actions">
          {event.id && (
            <button type="button" className="text-button" disabled={busy} onClick={() => setRemoving(true)}>
              {t('life.dialog.remove')}
            </button>
          )}
          <Button variant="secondary" type="button" disabled={busy} onClick={() => onClose(null)}>
            {t('life.dialog.cancel')}
          </Button>
          <Button variant="primary" disabled={busy}>
            {busy ? t('life.dialog.saving') : t('life.dialog.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
