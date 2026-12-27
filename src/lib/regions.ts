// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The region formats offered in Settings: every country's own way of writing numbers and dates, by name.
import { COUNTRY_CODES } from '../../shared/core/countries.mjs';
import { appLocale } from '../../shared/core/locale.mjs';

/** Countries written in more than one language, or often read in English: formats beside the main one. */
const ALSO = 'en-IN en-HK en-AE es-US fr-CA cy-GB ca-ES eu-ES gl-ES sv-FI fr-BE de-BE fr-CH it-CH'.split(' ');

/** Every format this browser can write, as tags; the main language of each country comes from the browser's own data. */
export function regionTags(): string[] {
  const main = COUNTRY_CODES.map(code => `${new Intl.Locale(`und-${code}`).maximize().language}-${code}`);
  return Intl.NumberFormat.supportedLocalesOf([...new Set([...main, ...ALSO])]);
}

/** The choices, named in the reader's own format and sorted; `kept` is the saved one, listed even when unusual. */
export function regionFormats(kept = '') {
  const reading = appLocale();
  const names = new Intl.DisplayNames(reading, { type: 'language', languageDisplay: 'standard' });
  const name = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };
  return [...new Set([...regionTags(), ...(kept ? [kept] : [])])]
    .map(value => ({ value, label: name(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, reading));
}
