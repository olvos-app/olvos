// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Where the money sits: by kind of account, or by portfolio when investing.
import '../../../i18n/text/overview';

import { PieChart } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { Donut } from '../../../components/charts/charts';
import { Button } from '../../../components/ui/primitives/button';
import { Empty } from '../../../components/ui/ui';
import { combinedPortfolios, portfolioLabel } from '../../../lib/investments';
import { KIND_ORDER, topWithOther } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, PAGE } from './shared';

function AllocationWidget() {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format } = usePreferences();
  const { navigate } = useRoute();
  const kinds = Object.entries(model.totals.byKind).filter(([, v]) => v > 0);
  // With a single asset class, splitting by portfolio is more informative than one 100% slice.
  const byPortfolio = kinds.length <= 1 && model.investments.length > 0;
  const slices = byPortfolio
    ? topWithOther(
        // A portfolio whose worth isn't known has no slice; its amount is in the "Not valued" one.
        combinedPortfolios(model.investments, model.insightsFor, model.value).filter(p => p.value !== null),
        p => p.value ?? 0,
        p => portfolioLabel(p, model.investments.length > 1),
        6,
      )
    : kinds
        .sort((a, b) => KIND_ORDER.indexOf(a[0] as never) - KIND_ORDER.indexOf(b[0] as never))
        .map(([label, value]) => ({ label, value }));
  return (
    <>
      <Head
        title={t('allocation.title')}
        subtitle={byPortfolio ? t('allocation.byPortfolio') : undefined}
        to={byPortfolio ? PAGE.investments : PAGE.accounts}
      />
      <div className="card-body">
        {slices.length ? (
          <Donut
            slices={slices}
            format={n => format(n, undefined, { compact: true })}
            centerLabel={byPortfolio ? t('allocation.invested') : t('allocation.assets')}
            onSelect={byPortfolio ? undefined : () => navigate('assets')}
          />
        ) : (
          <Empty
            title={t('allocation.none')}
            actions={
              <Button variant="secondary" onClick={() => navigate('assets')}>
                {t('allocation.add')}
              </Button>
            }
          >
            {t('allocation.noneHint')}
          </Empty>
        )}
        <LeftOut
          count={model.totals.unconverted.filter(a => a.kind !== 'Debt').length}
          unknown={model.totals.unknown.filter(a => a.kind !== 'Debt').length}
        />
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'allocation',
  icon: PieChart,
  component: AllocationWidget,
  w: 6,
  h: 16,
};
