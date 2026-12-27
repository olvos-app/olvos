// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Owned portfolio breakdowns for custom classifications, without guessing missing values.
import '../../i18n/text/classify';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { classificationBreakdown, classificationHoldings } from '../../../shared/investments/classifications.mjs';
import { useClassifications } from '../../app/classifications';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { formatPercent } from '../../lib/numbers.mjs';
import { Donut } from '../charts/charts';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Card } from '../ui/ui';
import { ClassificationEditor } from './ClassificationEditor';

export function ClassificationBreakdown() {
  const { t } = useTranslation('classify');
  const { data, error, reload } = useClassifications();
  const model = useModel();
  const { insightsLoading, insightsError } = useData();
  const { format, hidden } = usePreferences();
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState(false);
  const current = data?.classifications.find(item => item.id === selected) || data?.classifications[0];
  const result =
    current && data && !insightsLoading && !insightsError
      ? classificationBreakdown(
          classificationHoldings(model.investments, model.insightsFor, model.value),
          current,
          data.assignments,
        )
      : null;
  const positive =
    result?.rows
      .filter(row => row.value !== null && row.value > 0)
      .sort((first, second) => second.value! - first.value!) || [];
  const slices = positive.slice(0, 6).map(row => ({ label: row.name, value: row.value!, color: `var(${row.colour})` }));
  if (positive.length > 6) {
    slices.push({
      label: t('otherGroups'),
      value: positive.slice(6).reduce((sum, row) => sum + row.value!, 0),
      color: 'var(--chart-other)',
    });
  }
  // Only a whole of known, positive parts can be charted.
  const charted = Boolean(
    result && !result.unknown && slices.length && !result.rows.some(row => row.value !== null && row.value < 0),
  );
  return (
    <>
      <Card
        title={t('title')}
        subtitle={data && !current ? t('subtitle') : undefined}
        notes={data && !current ? [t('emptyBody')] : [t('subtitle')]}
        bodyClass={data && !current && !error ? '' : undefined}
        action={
          data &&
          (current ? (
            <button className="text-button" onClick={() => setEditing(true)}>
              {t('manage')}
            </button>
          ) : (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {t('add')}
            </Button>
          ))
        }
      >
        {error ? (
          <p className="alert error" role="alert">
            {error}{' '}
            <Button variant="secondary" onClick={() => void reload().catch(() => {})}>
              {t('retry')}
            </Button>
          </p>
        ) : !data ? (
          <p role="status">{t('loading')}</p>
        ) : !current ? null : (
          <div className="stack">
            <SelectField
              label={t('classification')}
              value={current.id}
              onChange={setSelected}
              options={data.classifications.map(item => ({ value: item.id, label: item.name }))}
            />
            {!result && <p role="status">{insightsLoading ? t('loadingValues') : t('valuesUnavailable')}</p>}
            {result &&
              (result.unknown ? (
                <p role="status">{t('someUnknown')}</p>
              ) : charted ? (
                <Donut
                  slices={slices}
                  format={format}
                  label={t('chartLabel', { name: current.name })}
                  centerLabel={t('total')}
                />
              ) : (
                <p>{t('nothingToChart')}</p>
              ))}
            {/* The donut's legend already lists each group; the list stands in for the chart, or names a fold's groups. */}
            {(!charted || positive.length > 6) && (
              <ul className="fee-list">
                {result?.rows
                  .filter(row => row.unknown || row.knownValue !== 0)
                  .map(row => (
                    <li key={row.id}>
                      <span>{row.name}</span>
                      <span>
                        {row.value === null ? t('unknown') : format(row.value)},{' '}
                        {row.share === null ? t('shareUnknown') : hidden ? '••%' : formatPercent(row.share)}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
      </Card>
      {editing && data && <ClassificationEditor onClose={() => setEditing(false)} />}
    </>
  );
}
