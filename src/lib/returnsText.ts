// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why a source is left out of returns, in the page language: the same words on Performance, Month by month and Day
// by day.
import '../i18n/text/performance';

import { useTranslation } from 'react-i18next';

import type { ReturnsResult } from './api';
import { shortDate } from './model';

export function useLeftOut() {
  const { t } = useTranslation('performance');
  return (excluded: ReturnsResult['excluded']) =>
    excluded.map(
      e =>
        `${e.name}: ${
          e.reason === 'deposits'
            ? e.knownFrom
              ? t('reasons.depositsFrom', { date: shortDate(e.knownFrom) })
              : t('reasons.deposits')
            : e.reason === 'no-values'
              ? t('reasons.noValues')
              : e.reason === 'hand-kept'
                ? t('reasons.handKept')
                : t('reasons.noRate')
        }`,
    );
}
