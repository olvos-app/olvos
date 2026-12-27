// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A live reference for contributors and accessibility review, using the product's actual primitives and preferences.
import '../../i18n/text/catalogue';

import { Inbox, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { currencyOptions } from '../../lib/currencies';
import { AreaChart } from '../charts/charts';
import { MonthBars } from '../charts/MonthBars';
import { HoldingAvatar } from '../identity/Avatar';
import { LoadState } from './LoadState';
import { Button } from './primitives/button';
import { SelectField } from './SelectField';
import { Card, Delta, Dialog, Empty, Segmented, type Sort, SortHeader, Stat } from './ui';
export function ComponentCatalogue() {
  const { t } = useTranslation('catalogue');
  const { format } = usePreferences();
  // The sample dialog, the one that replaces it in one step, and one opened on top of it.
  const [dialog, setDialog] = useState<'' | 'first' | 'second'>('');
  const [inner, setInner] = useState(false);
  const [tab, setTab] = useState('all');
  const [currency, setCurrency] = useState('USD');
  const [error, setError] = useState(true);
  const [sort, setSort] = useState<Sort<'name' | 'value'>>({ key: 'value', dir: 'desc' });
  const rows = [
    { name: t('sampleFund'), value: 1250 },
    { name: t('sampleShares'), value: 750 },
  ].sort(
    (a, b) => (sort.key === 'name' ? a.name.localeCompare(b.name) : a.value - b.value) * (sort.dir === 'asc' ? 1 : -1),
  );
  return (
    <div className="stack">
      {/* The settings section above already names the page. */}
      <p>{t('intro')}</p>
      <div className="catalogue-grid">
        <Card title={t('numbers')}>
          <Stat label={t('sampleValue')} value={format(2000)} info={t('sampleValueInfo')} />
          <Delta value={125} percent={6.7} format={n => format(n, undefined, { sign: true })} />
          <p className="form-hint">{t('missing')}</p>
        </Card>
        <Card title={t('actions')}>
          <div className="stack">
            <Button variant="primary" onClick={() => setDialog('first')}>
              <Plus size={15} /> {t('openDialog')}
            </Button>
            <Button variant="secondary" disabled>
              {t('unavailable')}
            </Button>
            <Button variant="ghost" onClick={() => setError(true)}>
              {t('showError')}
            </Button>
          </div>
        </Card>
        <Card title={t('choices')}>
          <div className="stack">
            <Segmented
              label={t('scope')}
              value={tab}
              onChange={setTab}
              options={[
                { value: 'all', label: t('allSources') },
                { value: 'one', label: t('oneSource') },
              ]}
              mobileSelect
            />
            <label>
              {t('currency')}
              <SelectField label={t('currency')} value={currency} onChange={setCurrency} options={currencyOptions()} />
            </label>
            <label>
              {t('search')}
              <span className="search">
                <Search size={16} />
                <input placeholder={t('searchPlaceholder')} />
              </span>
            </label>
          </div>
        </Card>
        <Card title={t('empty')}>
          <Empty
            icon={<Inbox size={24} />}
            title={t('noItems')}
            actions={
              <Button variant="secondary" onClick={() => setDialog('first')}>
                {t('addItem')}
              </Button>
            }
          >
            {t('emptyBody')}
          </Empty>
        </Card>
        <Card title={t('loading')}>
          <LoadState label={t('sampleHoldings')} rows={2} />
        </Card>
        <Card title={t('errorRetry')}>
          {error ? (
            <LoadState label={t('sampleHoldings')} error={t('requestFailed')} retry={() => setError(false)} />
          ) : (
            <p role="status">{t('recovered')}</p>
          )}
        </Card>
      </div>
      <Card title={t('tables')} subtitle={t('tablesNote')}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <SortHeader column="name" label={t('sampleHolding')} sort={sort} onSort={setSort} />
                <SortHeader column="value" label={t('sampleValue')} sort={sort} onSort={setSort} align="right" />
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.name}>
                  <td>
                    <div className="asset-cell">
                      <HoldingAvatar symbol={null} name={r.name} />
                      {r.name}
                    </div>
                  </td>
                  <td className="num right">{format(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={t('charts')} subtitle={t('chartsNote')}>
        <AreaChart
          points={[
            { date: '2026-01-01', value: 1000 },
            { date: '2026-02-01', value: 1100 },
            { date: '2026-03-01', value: 1050 },
          ]}
          format={format}
          label={t('valueHistory')}
        />
        <MonthBars
          months={[0, 1, 2].map(i => {
            const month = new Date(2026, i, 15, 12);
            return {
              id: String(i),
              short: month.toLocaleDateString(appLocale(), { month: 'short' }),
              long: month.toLocaleDateString(appLocale(), { month: 'long' }),
              bars: [{ label: t('sampleIncome'), value: 1000 + i * 100, tone: 'up' }],
            };
          })}
          format={format}
        />
      </Card>
      {dialog && (
        <Dialog key={dialog} title={t(dialog === 'first' ? 'dialog' : 'dialogSecond')} onClose={() => setDialog('')}>
          <p>{t('dialogBody')}</p>
          <label>
            {t('sampleName')}
            <input placeholder={t('sampleItem')} />
          </label>
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setInner(true)}>
              {t('innerOpen')}
            </Button>
            {dialog === 'first' && (
              <Button variant="secondary" onClick={() => setDialog('second')}>
                {t('nextDialog')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setDialog('')}>
              {t('closeDialog')}
            </Button>
          </div>
        </Dialog>
      )}
      {dialog && inner && (
        <Dialog title={t('inner')} onClose={() => setInner(false)}>
          <p>{t('innerBody')}</p>
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setInner(false)}>
              {t('closeDialog')}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
