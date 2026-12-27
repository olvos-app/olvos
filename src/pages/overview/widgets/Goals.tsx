// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Savings goals and how far along each is.
import '../../../i18n/text/goals';
import '../../../i18n/text/overview';

import { Target } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { GoalRow, useGoals } from '../../../components/planning/Goals';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function GoalsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { t: tg } = useTranslation('goals');
  const { goals, failed, load } = useGoals();
  const list = goals ?? [];
  const behind = list.filter(g => g.status === 'behind').length;
  const unknown = list.filter(g => g.status === 'unknown').length;
  return (
    <>
      <Head
        title={t('goals.title')}
        loading={!goals}
        failed={failed ? { what: tg('readWhat'), retry: load } : undefined}
        subtitle={
          !goals
            ? undefined
            : !list.length
              ? t('goals.none')
              : behind
                ? t('goals.behind', { count: behind })
                : unknown
                  ? t('goals.unknown', { count: unknown })
                  : t('goals.onCourse')
        }
        to="planning"
        sub="goal"
        label={list.length ? t('goals.open') : t('goals.add')}
      />
      {list.length > 0 && (
        <div className="card-body">
          {list.slice(0, rowsOption(options)).map(goal => (
            <GoalRow key={goal.id} goal={goal} />
          ))}
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'goals',
  icon: Target,
  component: GoalsWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.planning,
};
