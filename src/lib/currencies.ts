// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The currencies to choose from: their order, and their names in the reader's language.
import { currencies, UNRATED } from '../../shared/core/domain.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { i18n } from '../i18n';

/** Most widely used currencies first, then the rest alphabetically. */
const POPULAR = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'CNY', 'HKD', 'SGD', 'INR', 'SEK'];
export function currencyOrder() {
  const all = Object.keys(currencies);
  return [...POPULAR.filter(c => all.includes(c)), ...all.filter(c => !POPULAR.includes(c)).sort()];
}
let names: { locale: unknown; display: Intl.DisplayNames | null } | null = null;
/** A currency's name in the reader's language, or its code. The region can be changed while the app runs. */
export function currencyName(code: string) {
  const locale = appLocale();
  if (!names || names.locale !== locale) {
    try {
      names = { locale, display: new Intl.DisplayNames(locale, { type: 'currency' }) };
    } catch {
      names = { locale, display: null };
    }
  }
  return names.display?.of(code) ?? code;
}

/** Currency choices for a select: code, name in the user's language, most used first. */
export function currencyOptions() {
  return currencyOrder().map(code => ({
    value: code,
    label: code,
    hint: UNRATED.has(code)
      ? i18n.t('common:preferences.manualRateHint', { name: currencyName(code) })
      : currencyName(code) === code
        ? undefined
        : currencyName(code),
    group: POPULAR.includes(code) ? i18n.t('common:preferences.mostUsed') : i18n.t('common:preferences.allCurrencies'),
  }));
}
