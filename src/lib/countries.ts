// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// ISO country codes stay in data; people choose their localised country names in forms.
import { COUNTRY_CODES } from '../../shared/core/countries.mjs';
import { appLocale } from '../../shared/core/locale.mjs';

export function countryOptions() {
  const locale = appLocale();
  const names = new Intl.DisplayNames(locale, { type: 'region' });
  return [
    { value: 'unknown', label: 'Unknown' },
    ...COUNTRY_CODES.map(value => ({ value, label: names.of(value) || value })).sort((a, b) =>
      a.label.localeCompare(b.label, locale),
    ),
  ];
}
