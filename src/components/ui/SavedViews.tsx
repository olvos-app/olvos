// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Explicit snapshots: switching a layout never silently updates the saved copy.
import '../../i18n/text/views';

import { Bookmark } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { applyChartStyles, currentChartStyles } from '../../app/chartStyles';
import { type SavedView, usePreferences } from '../../app/preferences';
import { ConfirmStep } from './ConfirmStep';
import { Button } from './primitives/button';
import { Dialog } from './ui';
export function SavedViews({
  scope,
  snapshot,
  onLoad,
  onRemove,
  reservedNames = [],
}: {
  scope: string;
  reservedNames?: string[];
  snapshot: unknown;
  onLoad: (view: SavedView) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation('views');
  const { namedViews, setNamedViews } = usePreferences();
  const entries = namedViews[scope] || [];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  function saveName() {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 60) {
      setError(t('nameLength'));
      return;
    }
    if (reservedNames.some(reserved => reserved.toLowerCase() === trimmed.toLowerCase())) {
      setError(t('presetName'));
      return;
    }
    if (entries.some(view => view.id !== editing && view.name.toLowerCase() === trimmed.toLowerCase())) {
      setError(t('exists'));
      return;
    }
    if (!editing && entries.length >= 12) {
      setError(t('limit'));
      return;
    }
    try {
      const next = editing
        ? entries.map(view => (view.id === editing ? { ...view, name: trimmed } : view))
        : [
            ...entries,
            {
              id:
                crypto.randomUUID?.() ??
                Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(
                  '',
                ),
              name: trimmed,
              data: structuredClone(snapshot),
              chartStyles: currentChartStyles(),
            },
          ];
      setNamedViews(scope, next);
      setName('');
      setEditing(null);
      setError('');
      setNotice(editing ? t('renamed') : t('saved'));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <Button
        variant="secondary"

        title={t('title')}
        onClick={() => {
          setOpen(true);
          setError('');
          setNotice('');
        }}
      >
        <Bookmark size={15} />
        {/* In a page heading on a phone only the icon shows; the words stay for screen readers. */}
        <span className="narrow-hide">{t('title')}</span>
      </Button>
      {open && (
        <Dialog
          title={t('title')}
          onClose={() => {
            setOpen(false);
            setEditing(null);
            setName('');
          }}
        >
          <p>{t('intro')}</p>
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="alert success" role="status">
              {notice}
            </p>
          )}
          <form
            className="form saved-view-form"
            onSubmit={event => {
              event.preventDefault();
              saveName();
            }}
          >
            <label>
              {editing ? t('rename') : t('nameThis')}
              <input
                aria-label={t('viewName')}
                value={name}
                maxLength={60}
                onChange={event => setName(event.target.value)}
                required
                placeholder={t('placeholder')}
              />
            </label>
            <div className="form-actions">
              {editing && (
                <Button
                  variant="secondary"
                  type="button"

                  onClick={() => {
                    setEditing(null);
                    setName('');
                  }}
                >
                  {t('cancelRename')}
                </Button>
              )}
              <Button variant="primary">{editing ? t('renameAction') : t('saveCurrent')}</Button>
            </div>
          </form>
          <div className="saved-view-list">
            {!entries.length && <p className="muted">{t('none')}</p>}
            {entries.map(view => (
              <section key={view.id} className="saved-view-row" aria-label={view.name}>
                <strong>{view.name}</strong>
                <div className="saved-view-actions">
                  <Button
                    variant="secondary"

                    onClick={() => {
                      // A view restores its chart styles too; views saved without them keep the current ones.
                      if (view.chartStyles) applyChartStyles(view.chartStyles);
                      onLoad(view);
                      setOpen(false);
                      setName('');
                      setEditing(null);
                    }}
                  >
                    {t('load')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      try {
                        setNamedViews(
                          scope,
                          entries.map(entry =>
                            entry.id === view.id
                              ? { ...entry, data: structuredClone(snapshot), chartStyles: currentChartStyles() }
                              : entry,
                          ),
                        );
                        setNotice(t('updated', { name: view.name }));
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    {t('updateFromCurrent')}
                  </Button>
                  <Button
                    variant="ghost"

                    disabled={editing === view.id}
                    onClick={() => {
                      setEditing(view.id);
                      setName(view.name);
                      setError('');
                    }}
                  >
                    {editing === view.id ? t('editingName') : t('renameAction')}
                  </Button>
                  <ConfirmStep
                    note={t('deleteQuestion')}
                    action={t('delete')}
                    onConfirm={() => {
                      setNamedViews(
                        scope,
                        entries.filter(entry => entry.id !== view.id),
                      );
                      onRemove(view.id);
                      if (editing === view.id) {
                        setEditing(null);
                        setName('');
                      }
                      setNotice(t('deleted'));
                    }}
                    trigger={ask => (
                      <Button variant="danger" onClick={ask}>
                        {t('deleteEllipsis')}
                      </Button>
                    )}
                  />
                </div>
              </section>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}
