// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved-data checks in native currencies. No provider calls and no automatic corrections.
import '../../i18n/text/reconcile';

import { ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { api } from '../../lib/api';
import { factsText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { LoadState } from '../ui/LoadState';
import { MoreMenu } from '../ui/PageActions';
import { Button } from '../ui/primitives/button';
import { Dialog } from '../ui/ui';
type Check = {
  id: string;
  title: string;
  status: 'matched' | 'difference' | 'unknown';
  reason: string;
  date?: string;
  saved?: string;
  expected?: string;
  difference?: string;
  positions?: string | null;
  cash?: string | null;
  opening?: string;
  movements?: string;
};
type Report = {
  generatedOn: string;
  accounts: {
    id: string;
    name: string;
    currency: string;
    coverage?: {
      status: 'complete' | 'partial' | 'missing';
      from: string | null;
      to: string | null;
      pendingCount: number | null;
    };
    checks: Check[];
  }[];
};
const STATUSES = ['matched', 'difference', 'unknown'] as const;
/** The check of saved data, opened by a button of its own or, `inMenu`, from a More menu where a phone has little room. */
export function Reconciliation({ inMenu = false }: { inMenu?: boolean }) {
  const { t } = useTranslation('reconcile');
  const { params } = useRoute();
  const [open, setOpen] = useState(params.check === 'saved');
  return (
    <>
      {inMenu ? (
        <MoreMenu
          actions={[{ id: 'check', label: t('open'), icon: <ClipboardCheck size={15} />, run: () => setOpen(true) }]}
        />
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          <ClipboardCheck size={15} />
          {t('open')}
        </Button>
      )}
      {open && <ReportDialog onClose={() => setOpen(false)} />}
    </>
  );
}
function ReportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('reconcile');
  const { format } = usePreferences();
  const read = useRead(() => api<Report>('reconciliation'), []);
  const report = read.data;
  const checks = report?.accounts.flatMap(account => account.checks) || [];
  // Each account's line says what its checks found, not the same words for every account.
  const verdict = (list: { status: Check['status'] }[]) => {
    const count = (status: Check['status']) => list.filter(check => check.status === status).length;
    if (count('difference')) return t('labels.difference');
    if (count('matched') === list.length) return t('labels.matched');
    if (count('unknown') === list.length) return t('labels.unknown');
    return t('mixed', { matched: count('matched'), unknown: count('unknown') });
  };
  return (
    <Dialog title={t('title')} wide onClose={onClose}>
      <p>{t('intro')}</p>
      {!report || read.failed ? (
        <LoadState label={t('loading')} error={read.failed ? t('failed') : ''} retry={read.retry} />
      ) : (
        <>
          <p className="form-hint">{t('checkedOn', { date: shortDate(report.generatedOn) })}</p>
          <p className="reconciliation-count">
            {t('counted', { checks: checks.length, accounts: report.accounts.length })}
          </p>
          <div className="reconciliation-summary">
            {STATUSES.map(status => (
              <span key={status}>
                <strong>{checks.filter(check => check.status === status).length}</strong> {t(`labels.${status}`)}
              </span>
            ))}
          </div>
          {!report.accounts.length && <p>{t('noAccounts')}</p>}
          {report.accounts.map(account => (
            <details
              key={account.id}
              className="reconciliation-account"
              open={account.checks.some(check => check.status === 'difference')}
            >
              <summary>
                <strong>{account.name}</strong>
                <span>
                  {verdict(account.checks)}, {account.currency}
                </span>
              </summary>
              {account.coverage && (
                <p className="form-hint">
                  {factsText([
                    t('coverage', { status: t(`coverageStatus.${account.coverage.status}`) }),
                    account.coverage.from &&
                      account.coverage.to &&
                      t('coverageRange', {
                        from: shortDate(account.coverage.from),
                        to: shortDate(account.coverage.to),
                      }),
                    account.coverage.pendingCount != null && t('pending', { count: account.coverage.pendingCount }),
                  ])}
                  . {t('coverageNote')}
                </p>
              )}
              {account.checks.map(check => (
                <section
                  key={check.id}
                  className="reconciliation-check"
                  aria-label={t('check', { account: account.name, title: check.title })}
                >
                  <div className="reconciliation-heading">
                    <h3>{check.title}</h3>
                    <span className={`chip ${check.status === 'difference' ? 'negative' : ''}`}>
                      {t(`labels.${check.status}`)}
                    </span>
                  </div>
                  <p>{check.reason}</p>
                  {check.date && <small>{t('valuationDate', { date: shortDate(check.date) })}</small>}
                  <dl>
                    {(
                      [
                        ['saved', check.saved],
                        ['expected', check.expected],
                        ['difference', check.difference],
                        ['positions', check.positions],
                        ['cash', check.cash],
                        ['opening', check.opening],
                        ['movements', check.movements],
                      ] as const
                    )
                      .filter(([, value]) => value != null)
                      .map(([key, value]) => (
                        <div key={key}>
                          <dt>{t(`fields.${key}`)}</dt>
                          <dd>{format(Number(value), account.currency, { sign: key === 'difference' })}</dd>
                        </div>
                      ))}
                  </dl>
                </section>
              ))}
            </details>
          ))}
          <div className="form-actions">
            <Button variant="secondary" onClick={read.retry}>
              {t('again')}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
