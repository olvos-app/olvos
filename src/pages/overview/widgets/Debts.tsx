// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What is owed, largest first.
import '../../../i18n/text/overview';

import { CreditCard } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../../app/preferences';
import { useRoute } from '../../../app/router';
import { useModel } from '../../../app/useModel';
import { AccountAvatar } from '../../../components/identity/Avatar';
import { Bar } from '../../../components/ui/ui';
import { accountPage } from '../../../lib/accountPage';
import { accountValue } from '../../../lib/model';
import { type WidgetDefinition } from './index';
import { Head, LeftOut, PAGE, ROWS, rowsOption, type WidgetProps } from './shared';

function DebtsWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const model = useModel();
  const { format, share } = usePreferences();
  const { navigate } = useRoute();
  const debts = model.workspace.accounts
    .filter(a => a.kind === 'Debt')
    // A card no statement has said the balance of is listed with "—", and adds nothing to the total.
    .map(a => ({ account: a, value: accountValue(a, model.value) }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const total = debts.reduce((sum, d) => sum + (d.value ?? 0), 0);
  return (
    <>
      <Head
        title={t('debts.title')}
        subtitle={debts.length ? t('debts.owed', { amount: format(total) }) : undefined}
        to="assets"
        label={t('debts.manage')}
      />
      <div className="list" style={{ paddingTop: 8 }}>
        {debts.slice(0, rowsOption(options)).map(({ account, value }) => (
          <button type="button" className="list-row" key={account.id} onClick={() => navigate(...accountPage(account))}>
            <AccountAvatar account={account} />
            <span className="grow">
              <strong>{account.name}</strong>
              <small>{account.institution}</small>
            </span>
            <span className="share hide-sm">
              <Bar value={value ?? 0} max={debts[0].value || 1} color="var(--negative)" />
              <small>{total && value !== null ? share((value / total) * 100, 0) : '—'}</small>
            </span>
            <span className="end">
              <strong className="negative">{value === null ? '—' : format(-value)}</strong>
            </span>
          </button>
        ))}
        <LeftOut
          count={model.totals.unconverted.filter(a => a.kind === 'Debt').length}
          unknown={model.totals.unknown.filter(a => a.kind === 'Debt').length}
        />
        {!debts.length && <p className="widget-none">{t('debts.none')}</p>}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'debts',
  icon: CreditCard,
  component: DebtsWidget,
  w: 6,
  h: 10,
  options: [ROWS],
  page: PAGE.accounts,
};
