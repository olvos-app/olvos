// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The indicators to switch on, over the price and below it, each with its periods to change in place.
import '../../../i18n/text/chart';

import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { BELOW, ON_PRICE, PERIODS, periodsOf } from '../../../lib/chartStudies.mjs';
import type { Studies } from './useStudies';

/** Only those this history can work out: closes alone never offer one that needs a bar's range. */
export function StudyList({ studies }: { studies: Studies }) {
  const { t } = useTranslation('chart');
  return (
    [
      ['pro.onPrice', ON_PRICE],
      ['pro.below', BELOW],
    ] as const
  ).map(([title, list]) => (
    <div key={title} role="group" aria-label={t(title)}>
      <h3>{t(title)}</h3>
      {list.filter(studies.usable).map(study => (
        <div key={study} className="pro-study">
          <button type="button" aria-pressed={studies.chosen.includes(study)} onClick={() => studies.toggle(study)}>
            <span className="pro-check">{studies.chosen.includes(study) && <Check size={14} aria-hidden />}</span>
            <strong>{study}</strong>
            <small>{t(`pro.studies.${study}`)}</small>
          </button>
          {/* Switched on, an indicator shows the periods it is worked out over, to change in place. */}
          {studies.chosen.includes(study) && PERIODS[study] && (
            <input
              className="pro-periods"
              // Text, not digits only: the periods are typed with commas between them.
              inputMode="text"
              aria-label={t('pro.periods', { name: study })}
              aria-invalid={studies.typing[study] !== undefined && !periodsOf(study, studies.typing[study]!)}
              value={studies.typing[study] ?? (studies.periods[study] ?? PERIODS[study]!).join(', ')}
              onChange={event => studies.type(study, event.target.value)}
              onBlur={() => studies.typed(study)}
            />
          )}
        </div>
      ))}
    </div>
  ));
}
