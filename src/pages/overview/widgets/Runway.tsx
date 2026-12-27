// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How many months the cash on hand would last.
import '../../../i18n/text/overview';

import { Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { RunwayDetails, useRunwayRead } from '../../../components/cashflow/CashForecast';
import { type WidgetDefinition } from './index';
import { Head, PAGE } from './shared';

function RunwayWidget() {
  const { t } = useTranslation('overview');
  const read = useRunwayRead();
  const data = read.data;
  const failed = read.failed && !data;
  return (
    <>
      <Head
        title={t('runway.title')}
        subtitle={data || read.reading ? undefined : t('runway.needs')}
        loading={!data && read.reading}
        failed={failed ? { what: t('runway.readWhat'), retry: read.retry } : undefined}
        to="cash-flow"
      />
      {data && (
        <div className="card-body">
          <RunwayDetails data={data} />
        </div>
      )}
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'runway',
  icon: Timer,
  component: RunwayWidget,
  w: 6,
  h: 6,
  page: PAGE.cashFlow,
};
