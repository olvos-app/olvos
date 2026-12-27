// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Optional loan assumptions in the account editor, including connected debts.
import '../../i18n/text/loans';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { editableText } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { SelectField } from '../ui/SelectField';

export function LoanTerms({
  account,
  accounts,
  focus = false,
}: {
  account: Account | null;
  accounts: Account[];
  /** Opened to edit the terms: ticked, the first term focused and in view. */
  focus?: boolean;
}) {
  const { t } = useTranslation('loans');
  const [enabled, setEnabled] = useState(Boolean(account?.loan) || focus);
  const [termMode, setTermMode] = useState(account?.loan?.endDate ? 'end' : 'months');
  return (
    <fieldset className="loan-terms">
      <legend>
        {t('terms.legend')} <span className="optional">{t('terms.optional')}</span>
      </legend>
      <label className="check-row">
        <input
          type="checkbox"
          name="loanEnabled"
          checked={enabled}
          onChange={event => setEnabled(event.target.checked)}
        />
        {t('terms.estimate')}
      </label>
      {enabled && (
        <div className="stack">
          <small>{t('terms.fixed')}</small>
          <div className="form-row">
            <label>
              {t('terms.principal')}
              <input
                name="loanPrincipal"
                inputMode="decimal"
                defaultValue={editableText(account?.loan?.originalPrincipal ?? '')}
                autoFocus={focus}
              />
            </label>
            <label>
              {t('terms.rate')}
              <input
                name="loanRate"
                type="number"
                min="0"
                max="100"
                step="0.000001"
                defaultValue={account?.loan?.annualRate}
              />
            </label>
          </div>
          <div className="form-row">
            <label>
              {t('terms.start')}
              <input name="loanStart" type="date" defaultValue={account?.loan?.startDate} />
            </label>
            <label>
              {t('terms.frequency')}
              <SelectField
                label={t('terms.frequency')}
                name="loanFrequency"
                defaultValue={account?.loan?.frequency ?? 'monthly'}
                options={[
                  { value: 'monthly', label: t('terms.frequencies.monthly') },
                  { value: 'weekly', label: t('terms.frequencies.weekly') },
                  { value: 'fortnightly', label: t('terms.frequencies.fortnightly') },
                  { value: 'quarterly', label: t('terms.frequencies.quarterly') },
                  { value: 'annually', label: t('terms.frequencies.annually') },
                ]}
              />
            </label>
          </div>
          <div className="form-row">
            <label>
              {t('terms.duration')}
              <SelectField
                label={t('terms.duration')}
                value={termMode}
                onChange={setTermMode}
                options={[
                  { value: 'months', label: t('terms.inMonths') },
                  { value: 'end', label: t('terms.endDate') },
                ]}
              />
            </label>
            {termMode === 'months' ? (
              <label>
                {t('terms.months')}
                <input
                  name="loanMonths"
                  type="number"
                  min="1"
                  max="1200"
                  step="1"
                  defaultValue={account?.loan?.termMonths}
                />
              </label>
            ) : (
              <label>
                {t('terms.end')}
                <input name="loanEnd" type="date" defaultValue={account?.loan?.endDate} />
              </label>
            )}
          </div>
          <label>
            {t('terms.asset')}
            <SelectField
              label={t('terms.asset')}
              name="loanAsset"
              defaultValue={account?.loan?.linkedAssetId ?? 'none'}
              options={[
                { value: 'none', label: t('terms.noAsset') },
                ...accounts
                  .filter(asset => asset.kind !== 'Debt')
                  .map(asset => ({ value: asset.id, label: asset.name })),
              ]}
            />
          </label>
          <small>{t('terms.currency')}</small>
        </div>
      )}
    </fieldset>
  );
}
