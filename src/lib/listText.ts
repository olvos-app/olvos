// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Words that follow the interface language, where the region format only says how numbers and dates are written.
import { i18n } from '../i18n';

/** The interface language for Intl's own words; English is written the British way. */
export const wordsLocale = () => (i18n.language === 'en' ? 'en-GB' : i18n.language);

/** Names as a sentence joins them ("one, two and three"). */
export const listText = (items: string[]) => new Intl.ListFormat(wordsLocale(), { type: 'conjunction' }).format(items);

type Part = string | number | false | null | undefined;

/** Separate facts on one line, those that apply: "3 sources up to date, 1 needs you". */
export const factsText = (parts: Part[]) => parts.filter(Boolean).join(', ');

/** Whole sentences after one another, those that apply. */
export const sentencesText = (parts: Part[]) => parts.filter(Boolean).join(' ');
