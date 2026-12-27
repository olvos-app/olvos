// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved-data issues grouped by area, without exposing financial amounts or triggering provider reads.
import '../../i18n/text/health';

import { ChevronRight, CircleAlert, CircleCheck, CircleHelp, Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type DataHealthArea, type DataHealthReport, getDataHealth } from '../../lib/api';
import { useIssueText } from '../../lib/healthText';
import { factsText } from '../../lib/listText';
import { Button } from '../ui/primitives/button';
import { Card } from '../ui/ui';

const AREAS: DataHealthArea[] = ['sources', 'prices', 'fx', 'transfers', 'categories', 'coverage', 'lots'];

export function DataHealth() {
  const { currency } = usePreferences();
  return <DataHealthChecks key={currency} currency={currency} />;
}

/** What the checks found, with how much was looked at: an area that couldn't be checked is never counted as fine. */
function HealthSummary({ report }: { report: DataHealthReport }) {
  const { t } = useTranslation('health');
  const checked = AREAS.filter(area => report.checks.some(c => c.area === area && c.status === 'checked')).length;
  const { attention, info } = report.summary;
  const state = attention ? 'attention' : checked < AREAS.length ? 'unchecked' : 'ok';
  const Icon = { ok: CircleCheck, attention: CircleAlert, unchecked: CircleHelp }[state];
  return (
    <div role="status" className="health-summary">
      <Icon size={28} aria-hidden="true" className={`health-icon ${state}`} />
      <div>
        <strong>
          {attention ? t('attention', { count: attention }) : t(state === 'ok' ? 'nothing' : 'nothingInChecked')}
        </strong>
        <span>
          {factsText([t('areasChecked', { checked, total: AREAS.length }), info > 0 && t('notes', { count: info })])}
        </span>
      </div>
    </div>
  );
}

function DataHealthChecks({ currency }: { currency: string }) {
  const { t } = useTranslation('health');
  const said = useIssueText();
  const { data: report, failed, reading, retry } = useRead(() => getDataHealth(currency), [currency]);
  return (
    <>
      <Card
        title={t('title')}
        notes={[t('note1'), t('note2', { currency })]}
        action={
          <Button variant="secondary" onClick={retry} disabled={reading} aria-busy={reading}>
            {t('again')}
          </Button>
        }
      >
        {failed ? (
          <p className="alert error" role="alert">
            {t('readFailed')}
          </p>
        ) : !report ? (
          <p role="status">{t('checking')}</p>
        ) : (
          <>
            <HealthSummary report={report} />
            {/* One row per area with its real state; its issues fold out under it, attention first and open. */}
            <ul className="health-areas">
              {AREAS.map(area => {
                const issues = report.issues
                  .filter(issue => issue.area === area)
                  .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'attention' ? -1 : 1));
                const checked = report.checks.find(check => check.area === area)?.status === 'checked';
                const attention = issues.filter(issue => issue.severity === 'attention').length;
                const state = !checked ? 'unchecked' : attention ? 'attention' : issues.length ? 'note' : 'ok';
                const Icon = { ok: CircleCheck, attention: CircleAlert, note: Info, unchecked: CircleHelp }[state];
                const label = {
                  ok: t('allGood'),
                  attention: t('needAttention', { count: attention }),
                  note: t('noteCount', { count: issues.length }),
                  unchecked: t('notChecked'),
                }[state];
                const head = (
                  <>
                    <Icon size={16} aria-hidden="true" className={`health-icon ${state}`} />
                    <strong>{t(`areas.${area}`)}</strong>
                    <span className={`health-state ${state}`}>{label}</span>
                  </>
                );
                return (
                  <li key={area}>
                    {issues.length ? (
                      <details open={state === 'attention'}>
                        <summary>{head}</summary>
                        <ul className="health-issues">
                          {issues.map(issue => (
                            <li key={issue.id}>
                              <strong>{said(issue).title}</strong>
                              <p>{said(issue).detail}</p>
                              {issue.affected.length > 0 && (
                                <p className="form-hint">
                                  {t('examples', { names: issue.affected.map(row => row.name).join(', ') })}
                                </p>
                              )}
                              <a className="text-button" href={issue.action.route}>
                                {said(issue).action} <ChevronRight size={13} aria-hidden="true" />
                              </a>
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      <div className="health-row">{head}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {!report.issues.length && <p className="form-hint">{t('notProof')}</p>}
          </>
        )}
      </Card>
    </>
  );
}
