// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What moved your investments over the period: money added and what it earned (Investments has the full split).
import '../../../i18n/text/overview';

import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../../app/data';
import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { ChangeExplainer } from '../../../components/investments/ChangeExplainer';
import { Held } from '../../../components/ui/Held';
import { Button } from '../../../components/ui/primitives/button';
import { Empty } from '../../../components/ui/ui';
import type { CombinedChange } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, PAGE, useInsightsFailed } from './shared';

/** A change with both its halves, for the room it takes: its numbers are never shown. */
const STAND_IN: CombinedChange = {
  start: 1,
  end: 3,
  change: 2,
  netDeposits: 1,
  realized: 0,
  income: 0,
  costs: 0,
  adjustments: 0,
  unrealized: 1,
  unsplit: null,
  startDate: '2000-01-01',
  cashMovementsComplete: true,
  unconverted: 0,
  unknownFlows: 0,
  realizedUnknown: 0,
  coverageTo: null,
  sources: 1,
  parts: { realized: 0, income: 0 },
};

function ChangeWidget() {
  const { t } = useTranslation('overview');
  const { insights } = useData();
  const { change, investments, ratesPending } = useModel();
  const { format } = usePreferences();
  const { navigate } = useRoute();
  const failed = useInsightsFailed();
  if (failed) return <Head title={t('change.title')} failed={failed} to="investments" />;
  return (
    <>
      <Head title={t('change.title')} to="investments" />
      <div className="card-body">
        {!insights || ratesPending ? (
          // Not read yet isn't "nothing connected"; without investments only that invitation can come.
          <Held label={t('change.title')}>
            {investments.length > 0 && <ChangeExplainer change={STAND_IN} format={format} short />}
          </Held>
        ) : change ? (
          <ChangeExplainer change={change} format={format} short />
        ) : (
          <Empty
            title={t('change.none')}
            actions={
              <Button variant="secondary" onClick={() => navigate('sources')}>
                {t('change.connect')}
              </Button>
            }
          >
            {t('change.noneHint')}
          </Empty>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'change',
  icon: Sparkles,
  component: ChangeWidget,
  w: 6,
  h: 16,
  page: PAGE.investments,
};
