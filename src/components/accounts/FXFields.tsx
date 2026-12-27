// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The exchange rate an account is saved with: the day's own, or one typed by hand.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { UNRATED } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { usePreferences } from '../../app/preferences';
import { formatNumber } from '../../lib/numbers.mjs';
import { SelectField } from '../ui/SelectField';

export function FXFields({
  currency,
  manualRate = '',
  manualDate = '',
  manual = false,
}: {
  currency: string;
  manualRate?: string;
  manualDate?: string;
  /** Opens on a rate typed by hand. */
  manual?: boolean;
}) {
  const { t } = useTranslation('common');
  const { fx } = usePreferences();
  const [mode, setMode] = useState(manual ? 'manual' : 'auto');
  const effectiveMode = UNRATED.has(currency) ? 'manual' : mode;
  const rate = currency === 'EUR' ? '1' : fx?.rates[currency] ? String(1 / Number(fx.rates[currency])) : '';
  return (
    <>
      <label>
        {t('preferences.exchangeRate')}
        <SelectField
          label={t('preferences.exchangeRateMode')}
          name="fxMode"
          value={effectiveMode}
          onChange={setMode}
          options={
            UNRATED.has(currency)
              ? [{ value: 'manual', label: t('preferences.manualNoReference') }]
              : [
                  { value: 'auto', label: t('preferences.automaticRate') },
                  { value: 'manual', label: t('preferences.enterManual') },
                ]
          }
        />
      </label>
      {effectiveMode === 'auto' ? (
        <p className="form-hint automatic-fx">
          {currency === 'EUR'
            ? t('preferences.eurBase')
            : rate && fx
              ? t(fx.stale ? 'preferences.rateLineStale' : 'preferences.rateLine', {
                  currency,
                  rate: formatNumber(Number(rate), 6),
                  date: new Date(`${fx.date}T12:00:00`).toLocaleDateString(appLocale(), { dateStyle: 'medium' }),
                })
              : t('preferences.fetchedOnSave')}
        </p>
      ) : (
        <div className="form-row">
          <label>
            {t('preferences.valueOf', { currency })}
            <input
              name="fx"
              required
              inputMode="decimal"
              defaultValue={currency === 'EUR' ? '1' : manualRate}
              readOnly={currency === 'EUR'}
            />
          </label>
          <label>
            {t('preferences.rateDate')}
            <input name="fxDate" type="date" required defaultValue={manualDate || localDate()} />
          </label>
        </div>
      )}
    </>
  );
}
