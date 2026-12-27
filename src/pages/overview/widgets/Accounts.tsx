// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The largest accounts and assets: where each is held, and its date once it is old enough to need a look.
import '../../../i18n/text/accounts';
import '../../../i18n/text/overview';

import { Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DAY, localDate } from '../../../../shared/core/period.mjs';
import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { AccountAvatar } from '../../../components/identity/Avatar';
import { Empty } from '../../../components/ui/ui';
import { accountPage } from '../../../lib/accountPage';
import { accountValue, continued, handKept, readOn, shortDate } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

/** Past the age at which data health asks for a look (a week for a read, three months for a value kept by hand). */
function stale(date: string, synced: boolean, today: string) {
  const age = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date.slice(0, 10)}T00:00:00Z`)) / DAY;
  return age > (synced ? 7 : 90);
}

function AccountsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { t: ta } = useTranslation('accounts');
  const model = useModel();
  const { format } = usePreferences();
  const { navigate } = useRoute();
  const today = localDate();
  const accounts = [...model.workspace.accounts].sort(
    (a, b) => (accountValue(b, model.value) ?? 0) - (accountValue(a, model.value) ?? 0),
  );
  // An account with no figure sorts as nothing, so it can fall below the rows shown: said, with where to see it.
  const shown = new Set(accounts.slice(0, rowsOption(options)).map(a => a.id));
  const unseen = [...model.totals.unconverted, ...model.totals.unknown].filter(a => !shown.has(a.id)).length;
  return (
    <>
      <Head
        title={t('accounts.title')}
        subtitle={t('accounts.count', { count: accounts.length })}
        to="assets"
        label={t('accounts.manage')}
      />
      <div className="list" style={{ paddingTop: 8 }}>
        {accounts.slice(0, rowsOption(options)).map(a => {
          const v = accountValue(a, model.value);
          const synced = Boolean(a.source) && !handKept(a);
          const date = synced ? readOn(a) : a.asOf;
          const when = date
            ? continued(t(synced ? 'accounts.synced' : 'accounts.updated', { date: shortDate(date) }))
            : '';
          const old = Boolean(date) && stale(date, synced, today);
          return (
            <button className="list-row" key={a.id} onClick={() => navigate(...accountPage(a))}>
              <AccountAvatar account={a} />
              <span className="grow">
                <strong>{a.name}</strong>
                {/* One line under the name: where it is held (its icon shows the kind), and its date only once it
                    is old enough to need a look; a fresh date is still read out. */}
                <small>
                  <span className="held-at">
                    {a.institution && a.institution !== 'Manual' && a.institution !== a.name
                      ? a.institution
                      : ta(`groups.${a.kind}` as never)}
                  </span>
                  {when && (old ? <span className="stale">, {when}</span> : <span className="sr-only">, {when}</span>)}
                </small>
              </span>
              <span className="end">
                <strong className={a.kind === 'Debt' ? 'negative' : ''}>
                  {v === null ? '—' : format(a.kind === 'Debt' ? -v : v)}
                </strong>
              </span>
            </button>
          );
        })}
        {!accounts.length && (
          <Empty icon={<Wallet size={26} />} title={t('accounts.none')}>
            {t('accounts.noneHint')}
          </Empty>
        )}
        {unseen > 0 && (
          <button type="button" className="text-button widget-left-out" onClick={() => navigate('assets')}>
            {t('accounts.noFigure', { count: unseen })}
          </button>
        )}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'accounts',
  icon: Wallet,
  component: AccountsWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.accounts,
};
