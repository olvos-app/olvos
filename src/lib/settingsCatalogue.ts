// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Every settings section, grouped by purpose, and which of them a person sees: one list for Settings' own navigation
// and for the search palette, so neither keeps a copy that can drift.

export const SECTIONS = [
  'appearance',
  'display',
  'market',
  'alerts',
  'tokens',
  'assistant',
  'categories',
  'securities',
  'security',
  'household',
  'agreement',
  'beneficiaries',
  'data',
  'health',
  'about',
  'components',
] as const;
export type Section = (typeof SECTIONS)[number];

export const GROUPS: {
  id: 'preferences' | 'finance' | 'data' | 'connections' | 'security' | 'about';
  sections: Section[];
}[] = [
  { id: 'preferences', sections: ['appearance', 'display'] },
  { id: 'finance', sections: ['categories', 'securities'] },
  { id: 'data', sections: ['data', 'health'] },
  { id: 'connections', sections: ['market', 'alerts', 'assistant', 'tokens'] },
  { id: 'security', sections: ['security', 'household', 'agreement', 'beneficiaries'] },
  { id: 'about', sections: ['about'] },
];

/**
 * Whether a person sees a section in the list. Data health is listed in Advanced only (its address always works); the
 * interface preview (#/settings/components) is a developer page and never listed. Household settings and
 * household-wide connections (market data, the AI provider, access tokens) are the admin's.
 */
export function sectionListed(
  section: Section,
  { admin, advanced, current = null }: { admin: boolean; advanced: boolean; current?: Section | null },
) {
  return (
    (section !== 'health' || advanced || current === 'health') &&
    (admin || !['household', 'market', 'assistant', 'tokens'].includes(section))
  );
}

/** The listed sections in their order, for a person. */
export const listedSections = (who: { admin: boolean; advanced: boolean }) =>
  GROUPS.flatMap(group => group.sections).filter(section => sectionListed(section, who));
