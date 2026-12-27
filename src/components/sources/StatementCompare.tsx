// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A statement's closing balance beside the balance saved for the same day, on request: information, never a match,
// difference or fix, since the two may be for different times of that day.
import '../../i18n/text/import';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { compareStatement, type StatementComparison } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';

export function StatementCompare({ file, accountId }: { file: { name: string; text: string }; accountId: string }) {
  const { t } = useTranslation('import');
  const { format } = usePreferences();
  const [result, setResult] = useState<StatementComparison | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setFailed(false);
    try {
      setResult(await compareStatement({ ...file, accountId }));
    } catch {
      setResult(null);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const amount = (value: string, code: string) =>
    format(Number(value), code, { digits: currencies[code as keyof typeof currencies] ?? 2 });
  // A saved time is shown in the zone the server matched its day in, named, so it never reads as another day.
  const clock = (time: string, zone: string | null) => {
    const options = { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } as const;
    try {
      return new Date(time).toLocaleTimeString(appLocale(), { ...options, timeZone: zone ?? 'UTC' });
    } catch {
      return new Date(time).toLocaleTimeString(appLocale(), { ...options, timeZone: 'UTC' });
    }
  };
  const label = (saved: NonNullable<StatementComparison['saved']>) =>
    saved.time ? t('compare.saved', { time: clock(saved.time, saved.zone) }) : t('compare.savedDay');
  const s = result?.statement;
  return (
    <div className="statement-compare">
      {!result && (
        <Button variant="link" onClick={run} disabled={busy}>
          {t('compare.button')}
        </Button>
      )}
      <div aria-live="polite">
        {failed && <p className="form-hint">{t('compare.failed')}</p>}
        {result?.status === 'same-day' && s && result.saved && (
          <section aria-label={t('compare.button')}>
            <p className="statement-compare-status">{t('compare.sameDay')}</p>
            <dl>
              <div>
                <dt>{t('compare.statement', { date: shortDate(s.date) })}</dt>
                <dd>{amount(s.amount, s.currency)}</dd>
              </div>
              <div>
                <dt>{label(result.saved)}</dt>
                <dd>{amount(result.saved.amount, s.currency)}</dd>
              </div>
            </dl>
            <p className="form-hint">{t('compare.note')}</p>
          </section>
        )}
        {result?.status === 'several-same-day' && s && (
          <p className="form-hint">
            {t('compare.several', { count: result.count ?? 2, account: result.account?.name, date: shortDate(s.date) })}
          </p>
        )}
        {result?.status === 'no-same-day' && s && (
          <p className="form-hint">
            {t('compare.noSameDay', { account: result.account?.name, date: shortDate(s.date) })}
          </p>
        )}
        {result?.status === 'currency-differs' && s && (
          <p className="form-hint">
            {t('compare.currencyDiffers', {
              statement: s.currency,
              account: result.account?.name,
              currency: result.account?.currency,
            })}
          </p>
        )}
        {result?.status === 'choose-account' && <p className="form-hint">{t('compare.chooseAccount')}</p>}
        {result?.status === 'unsupported' && <p className="form-hint">{t('compare.unsupported')}</p>}
      </div>
    </div>
  );
}
