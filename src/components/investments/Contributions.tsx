// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which holdings drove the period. Most sources keep no start value, so unknowns are counted, not guessed.
import '../../i18n/text/investments';

import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { type Contribution, type ContributionsResult, getContributions, peek } from '../../lib/api';
import { combinedHoldings } from '../../lib/investments';
import { Diverging } from '../charts/Diverging';
import { Identity } from '../identity/Identity';
import { Card, ReadFailed } from '../ui/ui';

/** Where the change came from, only when it isn't simply a price move on something still held. */
function kind(t: TFunction<'investments'>, item: Contribution) {
  if (!item.realized && !item.income) return undefined;
  return [
    item.realized && t('contributions.sold'),
    item.open && t('contributions.held'),
    item.income && t('contributions.dividends'),
  ]
    .filter(Boolean)
    .join(', ');
}

export function Contributions({
  accountId,
  earned = null,
}: {
  accountId?: string;
  /** What the same accounts earned over the period (the change less money added), when the page knows it. */
  earned?: number | null;
}) {
  const { t } = useTranslation('investments');
  const { period, revision } = useData();
  const { currency, format } = usePreferences();
  const model = useModel();
  const { navigate } = useRoute();
  const { data, failed, retry } = useRead(
    () => getContributions({ from: period.start, to: period.end, accountId, currency }),
    [period.start, period.end, accountId, currency],
    () =>
      peek<ContributionsResult>('contributions', { from: period.start, to: period.end, accountId, currency }) ?? null,
    [revision],
  );
  const failure = failed && <ReadFailed what={t('contributions.readWhat')} onRetry={retry} />;
  if (!data) return failure ? <Card title={t('contributions.title')}>{failure}</Card> : null;
  if (!data.items.length && !data.unknown && !failed) return null;
  const signed = (n: number) => format(n, undefined, { sign: true });
  // A row stands for a holding by its ticker (or its name without one): the holding it names opens, sold ones too.
  const holdings = combinedHoldings(model.investments, model.insightsFor, model.value);
  const holdingFor = (key: string) =>
    holdings.find(h => h.symbol === key) ?? holdings.find(h => !h.symbol && h.name === key) ?? null;
  // What the holdings' rows don't account for (price moves without daily prices, currencies, fees) gets its own row,
  // so the rows add up to what the period earned rather than to a part of it.
  const rest = earned === null ? null : earned - data.total;
  const showRest = rest !== null && Math.abs(rest) >= 0.005;
  return (
    <Card
      title={t('contributions.title')}
      subtitle={
        earned !== null
          ? t('contributions.earned', { total: signed(earned) })
          : data.items.length
            ? t('contributions.measured', { total: signed(data.total) })
            : t('contributions.nothing')
      }
      notes={[
        t('contributions.note'),
        showRest && t('contributions.restNote'),
        data.unknown > 0 && t('contributions.leftOut', { count: data.unknown }),
      ]}
    >
      {failure}
      {(data.items.length > 0 || showRest) && (
        <Diverging
          format={signed}
          rows={[
            ...data.items.map(item => {
              const holding = holdingFor(item.key);
              return {
                key: item.key,
                name: <Identity security={holding ?? { name: item.name }} detail={kind(t, item)} />,
                value: item.total,
                ...(holding && {
                  open: () => navigate('investments', 'holding', { key: holding.key }),
                }),
              };
            }),
            ...(data.others.count > 0
              ? [
                  {
                    key: 'others',
                    name: t('contributions.others', { count: data.others.count }),
                    value: data.others.total,
                  },
                ]
              : []),
            ...(showRest ? [{ key: 'rest', name: t('contributions.rest'), value: rest }] : []),
          ]}
        />
      )}
    </Card>
  );
}
