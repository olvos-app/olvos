// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The price chart's indicators and their periods as last chosen, kept with this person's synced choices.
import { BELOW, ON_PRICE, type Periods, periodsOf, type Study } from '../lib/chartStudies.mjs';
import { keepSynced, keptCopy } from './preferences';

/** The indicators last switched on. */
export const keptStudies = {
  read(): Study[] {
    try {
      const value: unknown = JSON.parse(keptCopy('olvos-pro-studies') ?? 'null');
      const known: readonly string[] = [...ON_PRICE, ...BELOW];
      return Array.isArray(value) ? (value.filter(v => known.includes(v as string)) as Study[]) : ['VOL'];
    } catch {
      return ['VOL'];
    }
  },
  write(studies: Study[]) {
    try {
      keepSynced('olvos-pro-studies', JSON.stringify(studies));
    } catch {
      // Not kept: the choice lasts as long as the page.
    }
  },
};

/** The periods a person chose. */
export const keptPeriods = {
  read(): Periods {
    try {
      const value: unknown = JSON.parse(keptCopy('olvos-pro-periods') ?? '{}');
      const out: Periods = {};
      if (value && typeof value === 'object') {
        for (const [study, list] of Object.entries(value as Record<string, unknown>)) {
          if (Array.isArray(list) && periodsOf(study as Study, list.join(','))) out[study as Study] = list as number[];
        }
      }
      return out;
    } catch {
      return {};
    }
  },
  write(periods: Periods) {
    try {
      keepSynced('olvos-pro-periods', JSON.stringify(periods));
    } catch {
      // Not kept: the choice lasts as long as the page.
    }
  },
};
