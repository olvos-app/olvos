// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The interface languages people can choose, apart from their texts so tests can read the list on its own.
/**
 * Languages offered in Settings, each named in itself. A language joins this list once `npm run check:translations`
 * reports it complete; until then its catalogues load only for a preview (`olvos-language` in browser storage).
 * `beta` marks one no native speaker has read through yet.
 */
export const LANGUAGES: readonly { code: string; name: string; beta?: boolean }[] = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch', beta: true },
  { code: 'el', name: 'Ελληνικά', beta: true },
  { code: 'es', name: 'Español', beta: true },
  { code: 'fr', name: 'Français', beta: true },
  { code: 'pt', name: 'Português (Brasil)', beta: true },
  { code: 'zh', name: '简体中文', beta: true },
  { code: 'hi', name: 'हिन्दी', beta: true },
  { code: 'bn', name: 'বাংলা', beta: true },
  { code: 'ru', name: 'Русский', beta: true },
  { code: 'ar', name: 'العربية', beta: true },
  { code: 'ur', name: 'اردو', beta: true },
];
