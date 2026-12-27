// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How recent the values are, opening per-account detail instead of a misleading single sync time.
import '../../i18n/text/datastatus';

import { AlertTriangle, Check } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { counts } from '../../../shared/accounts/accountstatus.mjs';
import { basisOf, evidenceOf, netWorthParts } from '../../../shared/app/explain.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import type { Account } from '../../types';
import { Dialog } from '../ui/ui';

/**
 * `chartLoading`: a chart beside it already shows the history is on its way, so this doesn't say it too.
 * `onOpen`: the page already has a sheet listing these accounts (Overview's net worth parts), so this opens that one.
 */
export function DataStatus({
  accounts,
  chartLoading = false,
  onOpen,
}: {
  accounts: Account[];
  chartLoading?: boolean;
  onOpen?: () => void;
}) {
  const { t } = useTranslation('datastatus');
  const { insights, insightsLoading, insightsError } = useData();
  const { value, currency, fx, fxError } = usePreferences();
  const [open, setOpen] = useState(false);
  if (!accounts.length) return null;
  // Each value dated by what it rests on (a price or a buy) when it rests on one, else by its own date.
  const dates = accounts
    .map(a => evidenceOf(a).date ?? a.asOf)
    .filter(Boolean)
    .sort();
  const oldest = dates[0];
  const latest = dates.at(-1);
  // Before the rates have answered at all, nothing is missing yet: they are on their way.
  const missingFx =
    fx || fxError ? accounts.filter(a => !a.balanceUnknown && value(a.amount, a.currency) === null) : [];
  // Out of the totals until a statement says their balance, so the totals say they are incomplete.
  const unknown = accounts.filter(a => a.balanceUnknown && counts(a));
  // What else the total rests on, by the rules of the sheet this opens; nothing is said when every value is current.
  const { parts } = netWorthParts(accounts, value, { currency });
  const old = parts.filter(part => part.old).length;
  const atCost = parts.filter(part => part.evidence === 'cost' || part.atCost).length;
  const warn = missingFx.length > 0 || unknown.length > 0;
  return (
    <span className="data-status">
      <button
        type="button"
        className={`data-status-link${warn ? ' warn' : ''}`}
        aria-haspopup="dialog"
        onClick={() => (onOpen ? onOpen() : setOpen(true))}
      >
        {warn && <AlertTriangle size={13} aria-hidden />}
        {factsText([
          !oldest
            ? t('noDate')
            : latest !== oldest
              ? t('datedRange', { from: shortDate(oldest), to: shortDate(latest!) })
              : t('dated', { date: shortDate(oldest) }),
          missingFx.length > 0 && t('missingFx'),
          unknown.length > 0 && t('unknownBalances', { count: unknown.length }),
          old > 0 && t('oldValues', { count: old }),
          atCost > 0 && t('costValues', { count: atCost }),
          insightsLoading && !chartLoading && t('loadingHistory'),
        ])}
      </button>
      {open && (
        <Dialog title={t('title')} wide onClose={() => setOpen(false)}>
          <div className="data-status-body">
            {missingFx.length > 0 && (
              <p className="alert error">{t('notConverted', { names: missingFx.map(a => a.name).join(', ') })}</p>
            )}
            {unknown.length > 0 && (
              <p className="alert warning">{t('notKnown', { names: unknown.map(a => a.name).join(', ') })}</p>
            )}
            <div className="table-wrap">
              <table className="status-table">
                <thead>
                  <tr>
                    <th>{t('account')}</th>
                    <th>{t('valueFrom')}</th>
                    <th>{t('historyInView')}</th>
                    <th>{t('cashActivity')}</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map(account => {
                    const history = insights?.accounts[account.id];
                    const investment = account.kind === 'Investments' || account.kind === 'Crypto';
                    const complete = history?.change.cashMovementsComplete;
                    const rests = evidenceOf(account);
                    return (
                      <tr key={account.id}>
                        <td>
                          <strong>{account.name}</strong>
                          <small>{basisOf(account) === 'source' ? t('fromSource') : t('manual')}</small>
                        </td>
                        <td data-label={t('valueFrom')}>
                          {/* The date of what the value rests on (a price or a buy), not when it was worked out. */}
                          {account.balanceUnknown ? t('balanceUnknown') : shortDate(rests.date ?? account.asOf)}
                          {rests.evidence && <small>{t(`evidence.${rests.evidence}`)}</small>}
                          {account.source?.atCost && rests.evidence !== 'cost' && <small>{t('someAtCost')}</small>}
                        </td>
                        <td className={investment ? undefined : 'status-none'} data-label={t('historyInView')}>
                          {!investment
                            ? '—'
                            : insightsLoading
                              ? t('checking')
                              : insightsError
                                ? t('couldNotLoad')
                                : history?.series.length
                                  ? `${shortDate(history.series[0].date)} – ${shortDate(history.series.at(-1)!.date)}`
                                  : t('noneYet')}
                        </td>
                        <td
                          className={!investment || !history ? 'status-none' : undefined}
                          data-label={t('cashActivity')}
                        >
                          {!investment || !history ? (
                            '—'
                          ) : complete ? (
                            <span className="status-ok">
                              <Check size={14} /> {t('complete')}
                            </span>
                          ) : (
                            <span className="status-warn">
                              <AlertTriangle size={14} /> {t('partial')}
                            </span>
                          )}
                          {history?.change.startEstimated && <small>{t('startEstimated')}</small>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="form-hint">
              {fx
                ? t(fx.stale ? 'totalsUseSavedRates' : 'totalsUseRates', { date: shortDate(fx.date) })
                : t('totalsUse')}
            </p>
          </div>
        </Dialog>
      )}
    </span>
  );
}
