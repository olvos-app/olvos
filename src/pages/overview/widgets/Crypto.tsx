// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The coins held, by value.
import '../../../i18n/text/overview';

import { Bitcoin, PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { HoldingAvatar } from '../../../components/identity/Avatar';
import { Button } from '../../../components/ui/primitives/button';
import { Bar, Empty } from '../../../components/ui/ui';
import { combinedHoldings } from '../../../lib/investments';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, PAGE, ROWS, rowsOption, useInsightsFailed, type WidgetProps } from './shared';

function CryptoWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format, share } = usePreferences();
  const { navigate } = useRoute();
  const accounts = model.workspace.accounts.filter(a => a.kind === 'Crypto');
  const holdings = combinedHoldings(accounts, model.insightsFor, model.value);
  // Unknown when a coin has no value today: a total of the rest would look like all of it.
  // Coins only: cash the account holds beside them is in its own value, so the line says "in coins".
  const total = holdings.some(h => h.value === null) ? null : holdings.reduce((sum, h) => sum + (h.value ?? 0), 0);
  const largest = holdings[0]?.value ?? null;
  const failed = useInsightsFailed();
  if (failed && accounts.length) return <Head title={t('crypto.title')} failed={failed} to="investments" />;
  const leftOut = model.totals.unconverted.filter(a => a.kind === 'Crypto').length;
  const unknown = model.totals.unknown.filter(a => a.kind === 'Crypto').length;
  return (
    <>
      <Head
        title={t('crypto.title')}
        subtitle={
          !accounts.length
            ? undefined
            : total === null
              ? t('crypto.acrossUnknown', { count: accounts.length })
              : t('crypto.across', { amount: format(total), count: accounts.length })
        }
        to="investments"
      />
      <div className="list" style={{ paddingTop: 8 }}>
        {holdings.slice(0, rowsOption(options)).map(h => (
          <button
            type="button"
            className="list-row"
            key={h.key}
            onClick={() => navigate('investments', 'holding', { key: h.key })}
          >
            <HoldingAvatar symbol={h.symbol} name={h.name} crypto />
            <span className="grow">
              <strong>{h.symbol || h.name}</strong>
              <small>{h.sources.map(s => s.name).join(', ')}</small>
            </span>
            <span className="share hide-sm">
              {h.value !== null && total ? (
                <>
                  <Bar value={h.value} max={largest || 1} />
                  <small>{share((h.value / total) * 100)}</small>
                </>
              ) : null}
            </span>
            <span className="end">
              <strong>{h.value === null ? '—' : format(h.value)}</strong>
            </span>
          </button>
        ))}
        <LeftOut count={leftOut} unknown={unknown} />
        {!holdings.length && !leftOut && !unknown && (
          <Empty
            icon={<Bitcoin size={26} />}
            title={t('crypto.none')}
            actions={
              <Button variant="secondary" onClick={() => navigate('sources')}>
                <PlugZap size={15} /> {t('crypto.connect')}
              </Button>
            }
          >
            {t('crypto.noneHint')}
          </Empty>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'crypto',
  icon: Bitcoin,
  component: CryptoWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.investments,
};
