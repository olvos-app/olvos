// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Reports: a saveable custom table, where the money went, and a year at a glance, for the Cash flow period.
import '../../i18n/text/reports';

import { ArrowLeft } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { getMoneyFlow, type MoneyFlow as Flow, peek } from '../../lib/api';
import { PagePeriod } from '../ui/PeriodPicker';
import { Card, Empty, PendingFlow, ReadFailed, Segmented } from '../ui/ui';
import { MoneyFlow } from './MoneyFlow';
import { NetWorthMonths } from './NetWorthMonths';
import { LeftOut, Reading } from './ReportNotes';
import { TableReport } from './ReportTable';
import { TaxYearReport } from './TaxYearReport';
import { YearReport } from './YearReport';

const VIEWS = ['table', 'flow', 'months', 'year', 'tax'] as const;

export function Reports() {
  const { navigate, params } = useRoute();
  const { t } = useTranslation('reports');
  // The report shown is in the address, so a link or search opens it and Back returns to the one before.
  const view = VIEWS.find(v => v === params.view) ?? 'table';
  const setView = (next: (typeof VIEWS)[number]) =>
    navigate('cash-flow', 'reports', next === 'table' ? {} : { view: next }, { keepScroll: true });
  // Net worth, Year and Tax year choose their own months, so the page's period would change nothing there.
  const readsPeriod = view === 'table' || view === 'flow';
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-period-unused', !readsPeriod);
    return () => root.removeAttribute('data-period-unused');
  }, [readsPeriod]);
  return (
    <>
      <div className="page-head">
        <div>
          <button className="text-button" onClick={() => navigate('cash-flow')}>
            <ArrowLeft size={14} /> {t('back')}
          </button>
          <h1>{t('title')}</h1>
          <p>{t('intro')}</p>
        </div>
        <div className="page-actions">
          <Segmented
            label={t('viewLabel')}
            value={view}
            onChange={setView}
            options={VIEWS.map(value => ({ value, label: t(`views.${value}`) }))}
          />
        </div>
      </div>
      {/* The table and money flow read the period: on a phone it sits here, under the heading. */}
      {readsPeriod && <PagePeriod />}
      <div className="stack">
        {view === 'table' && <TableReport />}
        {view === 'flow' && <FlowReport />}
        {view === 'months' && <NetWorthMonths />}
        {view === 'year' && <YearReport />}
        {view === 'tax' && <TaxYearReport />}
      </div>
    </>
  );
}

function FlowReport() {
  const { t } = useTranslation('reports');
  const { period, revision } = useData();
  const { currency, format } = usePreferences();
  const query = { from: period.start, to: period.end, currency };
  const { data, failed, retry } = useRead(
    () => getMoneyFlow(query),
    [period.start, period.end, currency],
    () => peek<Flow>('reports/flow', query) ?? null,
    [revision],
  );
  if (!data) {
    return failed ? (
      <Card title={t('flow.title')}>
        <ReadFailed what={t('flow.readWhat')} onRetry={retry} />
      </Card>
    ) : (
      <Reading title={t('flow.title')} />
    );
  }
  return (
    <Card
      title={t('flow.title')}
      subtitle={t('flow.subtitle', { income: format(data.income), spending: format(data.spending) })}
    >
      {/* A refresh that failed keeps the last figures, said so beside them. */}
      {failed && <ReadFailed what={t('flow.readWhat')} onRetry={retry} />}
      {data.total > 0 ? <MoneyFlow data={data} /> : <Empty title={t('nothing')}>{t('flow.nothingText')}</Empty>}
      <PendingFlow pending={data.pending} format={format} />
      <LeftOut count={data.unconverted} />
    </Card>
  );
}
