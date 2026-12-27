// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How close the savings are to each level of financial independence.
import '../../../i18n/text/overview';
import '../../../i18n/text/planning';

import { Flame } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { fireLevels } from '../../../../shared/planning/retirement.mjs';
import { usePreferences } from '../../../app/preferences';
import { retirementInput, usePlanning } from '../../../app/usePlanning';
import { FireLevels } from '../../../components/planning/FireLevels';
import { LoadState } from '../../../components/ui/LoadState';
import { type WidgetDefinition } from './index';
import { Head, PAGE } from './shared';

function FireWidget() {
  const { t } = useTranslation('overview');
  const { format, planningSaved, retryPlanningSave } = usePreferences();
  const { t: tp } = useTranslation('planning');
  const { v, unset, waiting, locked, failedRead } = usePlanning();
  // Known once read, or as soon as both numbers were typed in; never worked out from nothing saved or spent.
  const known = !waiting || !unset.length;
  const input = retirementInput(v, locked);
  return (
    <>
      <Head
        title={t('fire.title')}
        subtitle={t('fire.subtitle')}
        to="planning"
        sub="retirement"
        failed={failedRead ? { what: tp(failedRead.what), retry: failedRead.retry } : undefined}
      />
      <div className="card-body">
        {/* Figures from assumptions that weren't saved say so here too, with the same Try again as Planning. */}
        {!planningSaved && (
          <p className="read-failed" role="alert">
            {tp('unsavedAssumptions')}{' '}
            <button type="button" className="text-button" onClick={retryPlanningSave}>
              {tp('tryAgain')}
            </button>
          </p>
        )}
        {known ? (
          <FireLevels
            levels={fireLevels(input)}
            age={input.age}
            spending={input.monthlySpend}
            format={n => format(n, undefined, { compact: true })}
          />
        ) : failedRead ? null : (
          <LoadState kind="chart" label={t('fire.title')} />
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'fire',
  icon: Flame,
  component: FireWidget,
  w: 6,
  h: 10,
  page: PAGE.planning,
};
