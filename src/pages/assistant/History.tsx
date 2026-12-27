// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Earlier conversations, kept on this server: open, rename, remove and restore.
import '../../i18n/text/assistant';

import { Pencil, Search, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { LoadState } from '../../components/ui/LoadState';
import { UndoNotice } from '../../components/ui/ui';
import {
  getAssistantThreads,
  removeAssistantThread,
  renameAssistantThread,
  restoreAssistantThread,
} from '../../lib/api';
import { assistantSession, useAssistantSession } from '../../lib/assistantSession';
import { shortDate } from '../../lib/model';

/** The conversations, in the panel: search, open, rename and delete (with undo); `onOpen` hands the chat back. */
export function AssistantHistory({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation('assistant');
  const session = useAssistantSession();
  const [removed, setRemoved] = useState<{ id: string; title: string; at: number } | null>(null);
  // A delete that didn't go through says so here; the conversation stays in the list.
  const [failed, setFailed] = useState(false);
  const read = useRead(getAssistantThreads, [], undefined, [session.threadsVersion]);
  const threads = read.data;
  if (!threads) {
    return <LoadState label={t('conversations')} error={read.failed ? t('failed') : ''} retry={read.retry} />;
  }
  return (
    <ThreadList
      threads={threads}
      current={session.threadId}
      removed={removed}
      failed={failed}
      onNew={() => {
        assistantSession.setThread(null);
        onOpen();
      }}
      onOpen={id => {
        assistantSession.setThread(id);
        onOpen();
      }}
      onRemove={thread => {
        setFailed(false);
        void removeAssistantThread(thread.id)
          .then(() => {
            // The list stays, so its Undo can be reached.
            setRemoved({ id: thread.id, title: thread.title, at: Date.now() });
            if (thread.id === session.threadId) assistantSession.setThread(null);
            assistantSession.threadsChanged();
          })
          .catch(() => setFailed(true));
      }}
      onRename={async (id, title) => {
        await renameAssistantThread(id, title);
        assistantSession.threadsChanged();
      }}
      onRestore={async id => {
        await restoreAssistantThread(id);
        assistantSession.threadsChanged();
      }}
      onRemovedDone={() => setRemoved(null)}
    />
  );
}

/** The saved conversations, newest first, each with delete (undoable for a while). */
function ThreadList({
  threads,
  current,
  removed,
  failed,
  onNew,
  onOpen,
  onRemove,
  onRename,
  onRestore,
  onRemovedDone,
}: {
  threads: { id: string; title: string; updatedAt: string }[];
  current: string | null;
  removed: { id: string; title: string; at: number } | null;
  failed: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRemove: (thread: { id: string; title: string }) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onRemovedDone: () => void;
}) {
  const { t } = useTranslation('assistant');
  // A title is the first question's words, so with amounts hidden its figures are too.
  const { hidden } = usePreferences();
  const named = (title: string) =>
    hidden ? title.replace(/\p{Nd}[\p{Nd}.,'’\s\u00a0\u202f]*\p{Nd}|\p{Nd}/gu, '•••••') : title;
  const [filter, setFilter] = useState('');
  // The conversation being renamed, and the name typed so far.
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  // A rename that didn't go through keeps the field open, with the words typed, and says so.
  const [renameFailed, setRenameFailed] = useState(false);
  // Hiding amounts closes a rename under way, its words with it.
  useEffect(() => {
    if (hidden) setEditing(null);
  }, [hidden]);
  // Enter saves, and the field's blur that follows must not save again.
  const saved = useRef(false);
  const startEditing = (thread: { id: string; title: string }) => {
    saved.current = false;
    setRenameFailed(false);
    setEditing({ id: thread.id, title: thread.title });
  };
  const save = async () => {
    if (!editing || saved.current) return;
    saved.current = true;
    const title = editing.title.trim();
    const original = threads.find(thread => thread.id === editing.id)?.title;
    if (title && title !== original) {
      try {
        await onRename(editing.id, title);
      } catch {
        saved.current = false;
        setRenameFailed(true);
        return;
      }
    }
    setEditing(null);
  };
  const needle = filter.trim().toLocaleLowerCase();
  const shown = needle ? threads.filter(thread => thread.title.toLocaleLowerCase().includes(needle)) : threads;
  // Grouped by when they were last used: today, the week before, then earlier.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const groupOf = (iso: string) => {
    const at = new Date(iso).getTime();
    return at >= today.getTime() ? 'today' : at >= today.getTime() - 7 * DAY ? 'week' : 'older';
  };
  const groups = (['today', 'week', 'older'] as const)
    .map(key => ({ key, items: shown.filter(thread => groupOf(thread.updatedAt) === key) }))
    .filter(group => group.items.length > 0);
  return (
    <section className="assistant-history" aria-label={t('conversations')}>
      {removed && (
        <UndoNotice
          key={removed.at}
          name={named(removed.title)}
          onUndo={() => onRestore(removed.id)}
          onDone={onRemovedDone}
        />
      )}
      {failed && (
        <p className="alert error" role="alert">
          {t('failed')}
        </p>
      )}
      {!threads.length && (
        <div className="assistant-history-empty">
          <p className="muted">{t('noConversations')}</p>
          <button type="button" className="text-button" onClick={onNew}>
            {t('newChat')}
          </button>
        </div>
      )}
      {threads.length > 5 && (
        <label className="assistant-thread-search">
          <Search size={14} aria-hidden />
          <input
            type="search"
            aria-label={t('searchConversations')}
            placeholder={t('searchConversations')}
            value={filter}
            onChange={e => setFilter(e.target.value)}
          />
        </label>
      )}
      {threads.length > 0 && !shown.length && <p className="muted">{t('noMatch')}</p>}
      {groups.map(group => (
        <section key={group.key} className="assistant-thread-group" aria-label={t(`groups.${group.key}`)}>
          <h3>{t(`groups.${group.key}`)}</h3>
          <ul>
            {group.items.map(thread => (
              <li key={thread.id} className={thread.id === current ? 'current' : undefined}>
                {editing?.id === thread.id ? (
                  <form
                    className="assistant-thread-rename"
                    onSubmit={e => {
                      e.preventDefault();
                      void save();
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={t('renameLabel')}
                      aria-invalid={renameFailed || undefined}
                      aria-describedby={renameFailed ? `rename-failed-${thread.id}` : undefined}
                      value={editing.title}
                      maxLength={80}
                      onChange={e => setEditing({ id: thread.id, title: e.target.value })}
                      onKeyDown={e => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          saved.current = true;
                          setEditing(null);
                        }
                      }}
                      onBlur={() => void save()}
                    />
                    {renameFailed && (
                      <small id={`rename-failed-${thread.id}`} className="negative" role="alert">
                        {t('failed')}
                      </small>
                    )}
                  </form>
                ) : (
                  <>
                    <button
                      className="assistant-thread"
                      aria-current={thread.id === current ? 'true' : undefined}
                      onClick={() => onOpen(thread.id)}
                    >
                      <span>{named(thread.title)}</span>
                      <small>
                        {group.key === 'today'
                          ? new Date(thread.updatedAt).toLocaleTimeString(appLocale(), {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : shortDate(thread.updatedAt)}
                      </small>
                    </button>
                    {/* Renaming shows the title as it is: not while amounts are hidden. */}
                    {!hidden && (
                      <button
                        className="icon-btn"
                        aria-label={t('renameNamed', { title: named(thread.title) })}
                        title={t('rename')}
                        onClick={() => startEditing(thread)}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                    <button
                      className="icon-btn"
                      aria-label={t('removeNamed', { title: named(thread.title) })}
                      title={t('remove')}
                      onClick={() => onRemove(thread)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
