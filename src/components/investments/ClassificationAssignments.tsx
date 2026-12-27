// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Assign one holding or a searchable selection to one group per classification.
import '../../i18n/text/assign';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { holdingGroup } from '../../../shared/investments/classifications.mjs';
import { useClassifications } from '../../app/classifications';
import type { Holding } from '../../lib/investments';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';

export function ClassificationAssignments({ holdings, onClose }: { holdings: Holding[]; onClose?: () => void }) {
  const { t } = useTranslation('assign');
  const { data, save, reload } = useClassifications();
  const [dimension, setDimension] = useState(data?.classifications[0]?.id || '');
  const [group, setGroup] = useState('');
  const [selected, setSelected] = useState<string[]>(holdings.length === 1 ? [holdings[0].key] : []);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = data?.classifications.find(item => item.id === dimension) || data?.classifications[0];
  const active = current?.id || '';
  if (!data?.classifications.length) return null;
  const matches = holdings.filter(holding =>
    `${holding.name} ${holding.symbol || ''} ${holding.isin || ''}`.toLowerCase().includes(query.toLowerCase()),
  );
  const single = holdings.length === 1;
  const savedGroup = single && current ? holdingGroup(holdings[0], active, data.assignments) : 'unassigned';
  async function submit() {
    if (!data || !current) return;
    setBusy(true);
    setError('');
    setStatus('');
    const assignments = structuredClone(data.assignments);
    for (const holding of holdings.filter(item => selected.includes(item.key))) {
      for (const key of new Set([holding.key, ...(holding.metadataKeys || [])])) {
        const values = { ...assignments[key] };
        if (group === 'unassigned') delete values[active];
        else values[active] = group;
        if (Object.keys(values).length) assignments[key] = values;
        else delete assignments[key];
      }
    }
    try {
      await save({ ...data, assignments });
      setStatus(t('updated'));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const content = (
    <div className="stack">
      <p className="muted">
        {t('onePerClassification')}{' '}
        {single
          ? t('currentGroup', { group: current?.groups.find(item => item.id === savedGroup)?.name || t('unassigned') })
          : t('applyToSelected')}
      </p>
      <SelectField
        label={t('classification')}
        value={active}
        onChange={value => {
          setDimension(value);
          setGroup('');
          setStatus('');
        }}
        options={data.classifications.map(item => ({ value: item.id, label: item.name }))}
      />
      <SelectField
        label={t('assignTo')}
        value={group || undefined}
        placeholder={t('chooseGroup')}
        onChange={value => {
          setGroup(value);
          setStatus('');
        }}
        options={[
          { value: 'unassigned', label: t('unassigned') },
          ...(current?.groups || []).map(item => ({ value: item.id, label: item.name })),
        ]}
      />
      {!single && (
        <>
          <label className="plan-field">
            {t('search')}
            <input aria-label={t('search')} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <div className="form-actions">
            <Button
              variant="secondary"
              onClick={() => setSelected([...new Set([...selected, ...matches.map(item => item.key)])])}
            >
              {t('selectMatches')}
            </Button>
            <Button variant="secondary" onClick={() => setSelected([])}>
              {t('clear')}
            </Button>
          </div>
          <p role="status">{t('selected', { count: selected.length })}</p>
          <div className="classification-choices">
            {matches.map(holding => (
              <label key={holding.key}>
                <input
                  type="checkbox"
                  checked={selected.includes(holding.key)}
                  onChange={event =>
                    setSelected(
                      event.target.checked ? [...selected, holding.key] : selected.filter(key => key !== holding.key),
                    )
                  }
                />
                {holding.name}
              </label>
            ))}
            {!matches.length && <p>{t('noMatch')}</p>}
          </div>
        </>
      )}
      {error && (
        <p className="negative" role="alert">
          {error}{' '}
          <Button
            variant="secondary"

            onClick={() =>
              void reload()
                .then(() => setError(''))
                .catch(failure => setError(failure.message))
            }
          >
            {t('reload')}
          </Button>
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <div className="form-actions">
        {onClose && (
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={busy || !group || !selected.length || !current}
          onClick={() => void submit()}
        >
          {busy ? t('saving') : t('assign')}
        </Button>
      </div>
    </div>
  );
  return onClose ? (
    <Dialog title={t('dialog')} onClose={onClose}>
      {content}
    </Dialog>
  ) : (
    <section aria-label={t('section')}>
      <h3>{t('title')}</h3>
      {content}
    </section>
  );
}
