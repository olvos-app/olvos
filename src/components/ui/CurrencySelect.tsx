// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The reporting currency, chosen from the ones with a daily rate first.
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { currencyOptions } from '../../lib/currencies';
import { SelectField } from './SelectField';

export function CurrencySelect() {
  const { t } = useTranslation('common');
  const { currency, setCurrency, fx } = usePreferences();
  return (
    <SelectField
      label={t('preferences.reportingCurrency')}
      value={currency}
      onChange={setCurrency}
      disabled={!fx}
      options={currencyOptions()}
    />
  );
}
