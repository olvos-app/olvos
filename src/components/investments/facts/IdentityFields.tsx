// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a security is: its name, ISIN, class, sector and country, each beside what its source says.
import '../../../i18n/text/facts';

import { RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ASSET_CLASSES, SECTORS } from '../../../../shared/investments/assets.mjs';
import type { InstrumentFacts } from '../../../lib/api';
import { assetClassName } from '../../../lib/assetClasses';
import type { countryOptions } from '../../../lib/countries';
import type { Holding } from '../../../lib/investments';
import { SelectField } from '../../ui/SelectField';

/** What the source says beside a field, with a way back to it once it's been changed. */
function FromSource({
  value,
  changed,
  onReset,
  label,
}: {
  value: ReactNode;
  changed: boolean;
  onReset: () => void;
  label: string;
}) {
  const { t } = useTranslation('facts');
  return (
    <span className="form-hint source-value">
      {t('fromSource', { value: value || t('nothingReported') })}
      {changed && (
        <button
          type="button"
          className="text-button"
          aria-label={t('useSourceLabel', { field: label })}
          onClick={onReset}
        >
          <RotateCcw size={12} /> {t('useSource')}
        </button>
      )}
    </span>
  );
}

export function IdentityFields({
  facts,
  provided,
  isin,
  countries,
  patch,
}: {
  facts: InstrumentFacts;
  /** The source's own values, for what is being edited. */
  provided: NonNullable<Holding['provided']>;
  /** The ISIN in use now: where a correction starts. */
  isin: Holding['isin'];
  countries: ReturnType<typeof countryOptions>;
  patch: (change: Partial<InstrumentFacts>) => void;
}) {
  const { t } = useTranslation('facts');
  const isinChoice = facts.isin === null ? 'unknown' : facts.isin === undefined ? 'source' : 'set';
  return (
    <div className="form-row">
      <div className="field-stack">
        <label>
          {t('identity.name')}
          <input
            value={facts.name ?? provided.name}
            onChange={e => patch({ name: e.target.value === provided.name ? undefined : e.target.value })}
            maxLength={200}
          />
        </label>
        <FromSource
          label={t('identity.nameField')}
          value={provided.name}
          changed={facts.name !== undefined && facts.name !== provided.name}
          onReset={() => patch({ name: undefined })}
        />
      </div>
      <label>
        {t('identity.isin')}
        <SelectField
          label={t('identity.isinToUse')}
          value={isinChoice}
          onChange={next =>
            patch({
              isin: next === 'unknown' ? null : next === 'source' ? undefined : facts.isin || isin || '',
            })
          }
          options={[
            { value: 'source', label: t('identity.isinSource') },
            { value: 'set', label: t('identity.isinCorrect') },
            { value: 'unknown', label: t('identity.isinUnknown') },
          ]}
        />
        {isinChoice === 'set' && (
          <input
            aria-label={t('identity.correctedIsin')}
            value={facts.isin || ''}
            onChange={e => patch({ isin: e.target.value.toUpperCase() })}
            placeholder={t('identity.isinPlaceholder')}
            maxLength={12}
          />
        )}
        <span className="form-hint">{t('identity.isinHint', { value: provided.isin || t('nothingReported') })}</span>
      </label>
      <div className="field-stack">
        <label>
          {t('identity.assetClass')}
          <SelectField
            label={t('identity.assetClassLabel')}
            value={facts.assetClass || provided.assetClass}
            onChange={assetClass => patch({ assetClass: assetClass === provided.assetClass ? undefined : assetClass })}
            options={Object.keys(ASSET_CLASSES).map(value => ({ value, label: assetClassName(value) }))}
          />
        </label>
        <FromSource
          label={t('identity.assetClassField')}
          value={assetClassName(provided.assetClass)}
          changed={Boolean(facts.assetClass) && facts.assetClass !== provided.assetClass}
          onReset={() => patch({ assetClass: undefined })}
        />
      </div>
      <label>
        {t('identity.sector')}
        <input
          value={facts.sector || ''}
          onChange={e => patch({ sector: e.target.value })}
          placeholder={t('identity.sectorPlaceholder')}
          maxLength={100}
          list="sector-suggestions"
        />
        <datalist id="sector-suggestions">
          {SECTORS.map(sector => (
            <option key={sector} value={sector} />
          ))}
        </datalist>
      </label>
      <label>
        {t('identity.country')}
        <SelectField
          label={t('identity.country')}
          value={facts.country || 'unknown'}
          onChange={country => patch({ country: country === 'unknown' ? '' : country })}
          options={countries}
        />
      </label>
    </div>
  );
}
