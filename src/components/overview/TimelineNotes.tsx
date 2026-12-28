// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dated notes on the net worth timeline saying why the line moved; they change no transaction or total.
import '../../i18n/text/overview';

import { StickyNote } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import {
  getTimelineNotes,
  peek,
  type ReadFailure,
  readFailure,
  removeTimelineNote,
  saveTimelineNote,
  type TimelineNote,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { Dialog, ReadFailed } from '../ui/ui';

/** A person's notes, cached in memory; `failed` when unreadable, and the chart then shows none. */
export function useTimelineNotes() {
  const [notes, setNotes] = useState<TimelineNote[] | null>(
    () => peek<{ notes: TimelineNote[] }>('timeline/notes')?.notes ?? null,
  );
  const [failed, setFailed] = useState<ReadFailure>(false);
  const load = useCallback(() => {
    setFailed(false);
    getTimelineNotes()
      .then(data => setNotes(data.notes))
      .catch(error => setFailed(readFailure(error)));
  }, []);
  useEffect(load, [load]);
  return { notes, failed, retry: load, setNotes };
}

export function TimelineNotes({
  notes,
  failed,
  retry,
  setNotes,
  open: shown,
  onOpenChange,
}: {
  notes: TimelineNote[] | null;
  failed: ReadFailure;
  retry: () => void;
  setNotes: (notes: TimelineNote[]) => void;
  /** Opened from elsewhere (the chart's View menu): no button of its own then. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation('overview');
  const [ownOpen, setOwnOpen] = useState(false);
  const controlled = shown !== undefined;
  const open = controlled ? shown : ownOpen;
  const setOpen = (next: boolean) => (controlled ? onOpenChange?.(next) : setOwnOpen(next));
  const [editing, setEditing] = useState<string | null>(null);
  const [date, setDate] = useState(localDate());
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Removing is asked once more in the row itself: a note's words can't be brought back.
  const [asking, setAsking] = useState<string | null>(null);
  // Raised whenever the form is saved or put back: what it holds then is nothing typed (Dialog's `saved`).
  const [saved, setSaved] = useState(0);
  // Which draft the form holds, and its words now: a save that ends later leaves what was typed since.
  const draft = useRef({ n: 0, date, text });
  draft.current.date = date;
  draft.current.text = text;
  const clear = () => {
    draft.current.n++;
    setSaved(n => n + 1);
    setEditing(null);
    setDate(localDate());
    setText('');
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const sent = { ...draft.current };
    try {
      const answer = await saveTimelineNote({ ...(editing ? { id: editing } : {}), date, text });
      setNotes(answer.notes);
      const now = draft.current;
      if (now.n === sent.n) {
        if (now.date === sent.date && now.text === sent.text) clear();
        // Typed on while it was saved: the rest is a change to that note, not another one.
        else setEditing(answer.saved);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setError('');
    setAsking(null);
    try {
      setNotes((await removeTimelineNote(id)).notes);
      if (editing === id) clear();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const count = notes?.length ?? 0;
  // Words not saved yet: another note can't be opened over them (they'd be lost without a question).
  const original = editing ? notes?.find(note => note.id === editing) : null;
  const dirty = original ? original.date !== date || original.text !== text.trim() : Boolean(text.trim());
  return (
    <>
      {!controlled && (
        <button className="text-button timeline-notes-open" onClick={() => setOpen(true)}>
          <StickyNote size={13} /> {count ? t('notes.buttonCount', { count }) : t('notes.button')}
        </button>
      )}
      {open && (
        <Dialog
          title={t('notes.title')}
          guard
          saved={saved}
          onClose={() => {
            setOpen(false);
            setAsking(null);
            setError('');
            clear();
          }}
        >
          <p className="muted">{t('notes.intro')}</p>
          <form className="timeline-note-form" onSubmit={event => void save(event)}>
            <label>
              <span>{t('notes.date')}</span>
              <input type="date" value={date} max={localDate()} onChange={e => setDate(e.target.value)} required />
            </label>
            <label>
              <span>{t('notes.text')}</span>
              <input
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={t('notes.placeholder')}
                maxLength={200}
                required
              />
            </label>
            <div className="timeline-note-actions">
              {(editing || dirty) && (
                <Button variant="ghost" type="button" onClick={clear}>
                  {t('notes.cancelEdit')}
                </Button>
              )}
              <Button variant="primary" type="submit" disabled={busy || !notes || !date || !text.trim()}>
                {editing ? t('notes.saveEdit') : t('notes.add')}
              </Button>
            </div>
          </form>
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {dirty && count > 0 && (
            <p className="form-hint" id="timeline-note-finish">
              {t('notes.finishFirst')}
            </p>
          )}
          {failed && <ReadFailed what={t('notes.readWhat')} failed={failed} onRetry={retry} />}
          {notes && !notes.length && <p className="muted">{t('notes.none')}</p>}
          {notes && notes.length > 0 && (
            <ul className="timeline-note-list" aria-label={t('notes.title')}>
              {[...notes].reverse().map(note => (
                <li key={note.id} aria-current={editing === note.id || undefined}>
                  <span className="grow">
                    <small className="muted">{shortDate(note.date)}</small>
                    <span>{note.text}</span>
                  </span>
                  {asking === note.id ? (
                    <span className="row-confirm" role="group" aria-label={t('notes.removeAsk')}>
                      <span>{t('notes.removeAsk')}</span>
                      <Button variant="danger" onClick={() => void remove(note.id)}>
                        {t('notes.removeShort')}
                      </Button>
                      <Button variant="secondary" autoFocus onClick={() => setAsking(null)}>
                        {t('notes.keep')}
                      </Button>
                    </span>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        aria-label={t('notes.edit', { text: note.text })}
                        disabled={dirty}
                        aria-describedby={dirty ? 'timeline-note-finish' : undefined}
                        onClick={() => {
                          draft.current.n++;
                          setEditing(note.id);
                          setDate(note.date);
                          setText(note.text);
                        }}
                      >
                        {t('notes.editShort')}
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={t('notes.remove', { text: note.text })}
                        onClick={() => setAsking(note.id)}
                      >
                        {t('notes.removeShort')}
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </>
  );
}
