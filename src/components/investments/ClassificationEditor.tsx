// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Edit bounded custom classifications and theme-aware groups without changing holding facts.
import '../../i18n/text/classify';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CLASSIFICATION_COLOURS } from '../../../shared/investments/classifications.mjs';
import { useClassifications } from '../../app/classifications';
import type { Classification, Classifications } from '../../lib/api';
import { Button, buttonVariants } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';

export function ClassificationEditor({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('classify');
  const { data, save, reload } = useClassifications();
  const [draft, setDraft] = useState<Classifications>(() => structuredClone(data!));
  const [selected, setSelected] = useState(draft.classifications[0]?.id || '');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState('');
  const current = draft.classifications.find(item => item.id === selected);
  function update(next: Classification) {
    setDraft({ ...draft, classifications: draft.classifications.map(item => (item.id === next.id ? next : item)) });
  }
  function removeItem(id: string, classification = false) {
    if (remove !== id) {
      setRemove(id);
      return;
    }
    const assignments = Object.fromEntries(
      Object.entries(draft.assignments).map(([key, values]) => [
        key,
        Object.fromEntries(
          Object.entries(values).filter(
            ([dimension, group]) => !(dimension === selected && (classification || group === id)),
          ),
        ),
      ]),
    );
    setDraft({
      ...draft,
      assignments,
      classifications: classification
        ? draft.classifications.filter(item => item.id !== selected)
        : draft.classifications.map(item =>
            item.id === selected ? { ...item, groups: item.groups.filter(group => group.id !== id) } : item,
          ),
    });
    if (classification) setSelected('');
    setRemove('');
  }
  async function submit() {
    setBusy(true);
    try {
      await save(draft);
      onClose();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={t('editor.title')} onClose={onClose} guard>
      <p className="muted">{t('editor.intro')}</p>
      <div className="stack">
        <label className="plan-field">
          {t('editor.newName')}
          <input
            aria-label={t('editor.newName')}
            maxLength={80}
            value={name}
            onChange={event => setName(event.target.value)}
          />
        </label>
        <Button
          variant="secondary"
          disabled={!name.trim() || draft.classifications.length >= 20}
          onClick={() => {
            const id = crypto.randomUUID();
            setDraft({ ...draft, classifications: [...draft.classifications, { id, name: name.trim(), groups: [] }] });
            setSelected(id);
            setName('');
          }}
        >
          {t('editor.addClassification')}
        </Button>
        {!!draft.classifications.length && (
          <SelectField
            label={t('editor.toEdit')}
            value={selected || undefined}
            onChange={setSelected}
            options={draft.classifications.map(item => ({ value: item.id, label: item.name }))}
          />
        )}
        {current && (
          <>
            <label className="plan-field">
              {t('editor.name')}
              <input
                aria-label={t('editor.name')}
                maxLength={80}
                value={current.name}
                onChange={event => update({ ...current, name: event.target.value })}
              />
            </label>
            {current.groups.map(group => (
              <div className="classification-group" key={group.id}>
                <label className="plan-field">
                  {t('editor.groupName')}
                  <input
                    aria-label={t('editor.groupNameOf', { name: group.name })}
                    maxLength={80}
                    value={group.name}
                    onChange={event =>
                      update({
                        ...current,
                        groups: current.groups.map(item =>
                          item.id === group.id ? { ...item, name: event.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <SelectField
                  label={t('editor.colourFor', { name: group.name })}
                  value={group.colour}
                  options={CLASSIFICATION_COLOURS.map((colour: string, index: number) => ({
                    value: colour,
                    label: t('editor.colour', { n: index + 1 }),
                  }))}
                  onChange={colour =>
                    update({
                      ...current,
                      groups: current.groups.map(item => (item.id === group.id ? { ...item, colour } : item)),
                    })
                  }
                />
                <i
                  className="classification-swatch"
                  style={{ background: `var(${group.colour})` }}
                  aria-hidden="true"
                />
                <button
                  className={remove === group.id ? buttonVariants({ variant: 'danger' }) : 'icon-btn'}
                  aria-label={
                    remove === group.id
                      ? t('editor.confirmRemoving', { name: group.name })
                      : t('editor.remove', { name: group.name })
                  }
                  title={remove === group.id ? t('editor.pressAgain') : t('editor.remove', { name: group.name })}
                  onClick={() => removeItem(group.id)}
                >
                  {remove === group.id ? t('editor.removeQuestion') : <Trash2 size={16} />}
                </button>
              </div>
            ))}
            <div className="classification-actions">
              <button
                className="text-button"
                disabled={current.groups.length >= 30}
                onClick={() =>
                  update({
                    ...current,
                    groups: [
                      ...current.groups,
                      {
                        id: crypto.randomUUID(),
                        name: t('editor.newGroup', { n: current.groups.length + 1 }),
                        colour: CLASSIFICATION_COLOURS[current.groups.length % 8],
                      },
                    ],
                  })
                }
              >
                <Plus size={15} /> {t('editor.addGroup')}
              </button>
              <button className="text-button" onClick={() => removeItem(current.id, true)}>
                {remove === current.id ? t('editor.confirmRemoval') : t('editor.removeClassification')}
              </button>
            </div>
          </>
        )}
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
          <button
            className="text-button"
            onClick={() =>
              void reload()
                .then(onClose)
                .catch(failure => setError(failure.message))
            }
          >
            {t('editor.reload')}
          </button>
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onClose}>
          {t('editor.cancel')}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void submit()}>
          {busy ? t('editor.saving') : t('editor.save')}
        </Button>
      </div>
    </Dialog>
  );
}
