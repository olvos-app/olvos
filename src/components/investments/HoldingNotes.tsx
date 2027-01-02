// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A person's own note and tags on a holding or closed position; the trade journal groups results by these tags.
import '../../i18n/text/holding';

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { tradeNoteKey } from '../../../shared/investments/holdingnotes.mjs';
import {
  getHoldingNotes,
  type HoldingNote,
  type HoldingNotes,
  type ReadFailure,
  readFailure,
  saveHoldingNote,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { tagsIn } from '../../lib/tags';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { Card, Dialog } from '../ui/ui';

const NOTE_MAX = 2000;
type Subject = { kind: 'holding' | 'trade'; key: string; symbol?: string | null; name?: string | null };

// Notes saved in this tab, counted: what is drawn from them elsewhere on the page (the journal's results by tag) reads
// again when the count moves.
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** Changes whenever a note or its tags are saved. */
export const useNotesVersion = () => useSyncExternalStore(subscribe, () => version);

/** Every tag the person has used, for suggestions: once each, in the order of the alphabet. */
function knownTags(notes: HoldingNotes | null) {
  const seen = new Map<string, string>();
  for (const entry of [...Object.values(notes?.holdings ?? {}), ...Object.values(notes?.trades ?? {})]) {
    for (const tag of entry.tags) if (!seen.has(tag.toLocaleLowerCase())) seen.set(tag.toLocaleLowerCase(), tag);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The saved notes, read once; `failed` when they could not be read, with `retry`. */
export function useHoldingNotes() {
  const [notes, setNotes] = useState<HoldingNotes | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [attempt, setAttempt] = useState(0);
  // A note saved by another part of the page is read here too.
  const saves = useNotesVersion();
  useEffect(() => {
    let live = true;
    setFailed(false);
    getHoldingNotes()
      .then(result => live && setNotes(result))
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [attempt, saves]);
  return { notes, setNotes, failed, retry: () => setAttempt(n => n + 1) };
}

/** The two fields and their Save button. `onSaved` receives every note after a save. */
function NoteForm({
  subject,
  saved,
  suggestions,
  placeholder,
  onSaved,
  onCancel,
  focus = 0,
}: {
  subject: Subject;
  saved: HoldingNote | undefined;
  suggestions: string[];
  placeholder: string;
  onSaved: (notes: HoldingNotes) => void;
  onCancel?: () => void;
  /** Changes each time the page asks for the note field. */
  focus?: number;
}) {
  const { t } = useTranslation('holding');
  const listId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    field.current?.focus({ preventScroll: true });
    field.current?.scrollIntoView({ block: 'center' });
  }, [focus]);
  const [note, setNote] = useState(saved?.note ?? '');
  const [tags, setTags] = useState((saved?.tags ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const changed =
    note.trim() !== (saved?.note ?? '') || tagsIn(tags, saved?.tags).join(', ') !== (saved?.tags ?? []).join(', ');
  async function save() {
    setSaving(true);
    setError('');
    try {
      const next = await saveHoldingNote({ ...subject, note, tags: tagsIn(tags, saved?.tags) });
      version += 1;
      listeners.forEach(listener => listener());
      onSaved(next);
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="form-grid holding-note-form">
      <label>
        {t('notes.note')}
        <textarea
          ref={field}
          aria-label={t('notes.note')}
          rows={5}
          maxLength={NOTE_MAX}
          value={note}
          placeholder={placeholder}
          onChange={e => {
            setNote(e.target.value);
            setDone(false);
          }}
        />
      </label>
      <label>
        {t('notes.tags')}
        <input
          aria-label={t('notes.tags')}
          list={listId}
          value={tags}
          placeholder={t('notes.tagsPlaceholder')}
          autoCapitalize="none"
          onChange={e => {
            setTags(e.target.value);
            setDone(false);
          }}
        />
        <datalist id={listId}>
          {suggestions.map(tag => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
        <span className="form-hint">{t('notes.tagsHint')}</span>
      </label>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        {saved && !changed && (
          <span className="form-hint" role="status">
            {done ? t('notes.saved') : t('notes.savedOn', { date: shortDate(saved.updatedOn) })}
          </span>
        )}
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            {t('notes.cancel')}
          </Button>
        )}
        <Button variant="primary" disabled={saving || !changed} onClick={() => void save()}>
          {saving ? t('notes.saving') : t('notes.save')}
        </Button>
      </div>
    </div>
  );
}

/** The holding page's notes: why the person owns it, in their words. */
export function HoldingNotesCard({
  holding,
  focus,
}: {
  holding: { key: string; symbol?: string | null; name: string };
  focus?: number;
}) {
  const { t } = useTranslation('holding');
  const { notes, setNotes, failed, retry } = useHoldingNotes();
  return (
    <Card title={t('notes.title')} subtitle={t('notes.subtitle')}>
      {notes ? (
        <NoteForm
          key={holding.key}
          subject={{ kind: 'holding', key: holding.key, symbol: holding.symbol ?? null, name: holding.name }}
          saved={notes.holdings[holding.key]}
          suggestions={knownTags(notes)}
          placeholder={t('notes.holdingPlaceholder')}
          onSaved={setNotes}
          focus={focus}
        />
      ) : null}
      {/* Under notes read earlier too: what is typed stays, and that they may be older is said. */}
      {(!notes || failed) && (
        <LoadState
          label={t('notes.loading')}
          error={typeof failed === 'string' ? failed : failed ? t('notes.loadFailed') : ''}
          retry={retry}
          kind="line"
        />
      )}
    </Card>
  );
}

/** A closed position's note, in a dialog: why the person sold, in their words. */
export function TradeNoteDialog({
  accountId,
  trade,
  notes,
  onSaved,
  onClose,
}: {
  accountId: string;
  trade: { externalId: string; symbol?: string | null; name: string };
  notes: HoldingNotes;
  onSaved: (notes: HoldingNotes) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('holding');
  const key = tradeNoteKey(accountId, trade.externalId);
  return (
    <Dialog title={t('notes.tradeTitle', { name: trade.symbol || trade.name })} onClose={onClose} guard>
      <p className="muted">{t('notes.tradeSubtitle')}</p>
      <NoteForm
        subject={{ kind: 'trade', key, symbol: trade.symbol ?? null, name: trade.name }}
        saved={notes.trades[key]}
        suggestions={knownTags(notes)}
        placeholder={t('notes.tradePlaceholder')}
        onSaved={next => {
          onSaved(next);
          onClose();
        }}
        onCancel={onClose}
      />
    </Dialog>
  );
}
