// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An inbox question in words: its title, its detail and the figures it touches, the same in the inbox and on Overview.
import '../i18n/text/inbox';
import '../i18n/text/health';

import { useTranslation } from 'react-i18next';

import { appLocale } from '../../shared/core/locale.mjs';
import type { InboxItem } from '../lib/api';
import { listText } from '../lib/listText';
import { shortDate } from '../lib/model';
import { usePreferences } from './preferences';

export function useInboxText() {
  const { t } = useTranslation('inbox');
  const { t: health } = useTranslation('health');
  const { hidden } = usePreferences();
  const title = (item: InboxItem) =>
    item.group === 'data'
      ? health(`issues.${item.key}.title` as never, { ...item.params })
      : t(
          `items.${item.key === 'agreementProposed' && !item.params.name ? 'agreementProposedNoName' : item.key}` as never,
          {
            ...item.params,
            count: Number(item.params.count ?? 0),
            ...(item.params.date ? { date: shortDate(String(item.params.date)) } : {}),
          },
        );
  const money = (amount: unknown, code: unknown) =>
    new Intl.NumberFormat(appLocale(), { style: 'currency', currency: String(code) }).format(Number(amount));
  const detail = (item: InboxItem) =>
    item.group === 'data'
      ? health(`issues.${item.key}.detail` as never, { ...item.params })
      : item.params.from !== undefined && !hidden
        ? t('priceWas', {
            from: money(item.params.from, item.params.currency),
            to: money(item.params.to, item.params.currency),
          })
        : item.params.left !== undefined && !hidden
          ? t('payBackLeft', { left: money(item.params.left, item.params.currency) })
          : item.key === 'contractEnds' || item.key === 'contractEnded'
            ? t(item.key === 'contractEnds' ? 'endsDetail' : 'endedDetail')
            : '';
  const touches = (item: InboxItem) =>
    item.figures.length
      ? t('touches', {
          figures: listText(item.figures.map(figure => t(`figures.${figure}`))),
        })
      : '';
  return { title, detail, touches };
}
