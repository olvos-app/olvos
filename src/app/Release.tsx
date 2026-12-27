// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The page a beneficiary opens with their release code (docs/beneficiaries.md), from the sign-in screen. The first
// time it only starts a wait the admin is told about; once that has passed, the same code shows the summary here.
// Nothing is kept in the browser: the code and the summary live in this page alone.
import '../i18n/text/auth';

import { AlertCircle, ArrowLeft } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../shared/core/locale.mjs';
import { localDate } from '../../shared/core/period.mjs';
import { Button } from '../components/ui/primitives/button';
import { type ReleaseAnswer, type ReleaseRow, type ReleaseSummary, sendReleaseCode } from '../lib/api';

const day = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(appLocale(), { dateStyle: 'long' });
function amount(value: string | null, currency: string) {
  if (value === null) return '';
  try {
    return new Intl.NumberFormat(appLocale(), { style: 'currency', currency }).format(Number(value));
  } catch {
    return `${value} ${currency}`;
  }
}

function Rows({ title, rows }: { title: string; rows: ReleaseRow[] }) {
  const { t } = useTranslation('auth');
  if (!rows.length) return null;
  return (
    <section className="release-part">
      <h2>{title}</h2>
      <ul>
        {rows.map((row, i) => (
          <li key={i}>
            <span>
              <strong>{row.name}</strong>
              <small className="muted">
                {[row.institution, row.asOf ? t('release.asOf', { date: day(row.asOf) }) : null]
                  .filter(Boolean)
                  .join(', ')}
              </small>
            </span>
            <span className="release-amount">{amount(row.balance, row.currency)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Summary({ summary, until }: { summary: ReleaseSummary; until: string }) {
  const { t } = useTranslation('auth');
  return (
    <div className="release-summary">
      <h1>{t('release.summaryTitle')}</h1>
      <p className="muted">{t('release.summaryNote', { date: day(summary.at), until: day(until) })}</p>
      {summary.letter && (
        <section className="release-part release-letter">
          <h2>{t('release.letter')}</h2>
          <p>{summary.letter}</p>
        </section>
      )}
      {summary.kit && (
        <section className="release-part">
          <h2>{t('release.kit')}</h2>
          {summary.kit.checkedAt && (
            <p className="muted">
              {t('release.kitChecked', { date: day(localDate(new Date(summary.kit.checkedAt))) })}
            </p>
          )}
          {summary.kit.documents.length + summary.kit.contacts.length > 0 && (
            <ul>
              {summary.kit.documents.map((row, i) => (
                <li key={`d${i}`}>
                  <span>
                    <strong>{row.what}</strong>
                    <small className="muted">{row.where}</small>
                  </span>
                </li>
              ))}
              {summary.kit.contacts.map((row, i) => (
                <li key={`c${i}`}>
                  <span>
                    <strong>{row.name || row.role}</strong>
                    <small className="muted">{[row.name && row.role, row.reach].filter(Boolean).join(', ')}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {summary.kit.backups && <p className="release-letter">{summary.kit.backups}</p>}
        </section>
      )}
      {summary.accounts && <Rows title={t('release.accounts')} rows={summary.accounts} />}
      {summary.debts && <Rows title={t('release.debts')} rows={summary.debts} />}
      {summary.investments && summary.investments.length > 0 && (
        <section className="release-part">
          <h2>{t('release.investments')}</h2>
          <ul>
            {summary.investments.map((item, i) => (
              <li key={i}>
                <span>
                  <strong>{item.name}</strong>
                  <small className="muted">{[item.symbol, item.account].filter(Boolean).join(', ')}</small>
                </span>
                <span className="release-amount">{amount(item.value, item.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {summary.recurring && summary.recurring.length > 0 && (
        <section className="release-part">
          <h2>{t('release.recurring')}</h2>
          <ul>
            {summary.recurring.map((item, i) => (
              <li key={i}>
                <span>
                  <strong>{item.name}</strong>
                  <small className="muted">{t('release.next', { date: day(item.next) })}</small>
                </span>
                <span className="release-amount">{amount(item.amount, item.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="form-hint">{t('release.readOnly')}</p>
    </div>
  );
}

export function Release({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation('auth');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState<ReleaseAnswer | null>(null);
  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setAnswer(await sendReleaseCode(code));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (answer?.stage === 'open') return <Summary summary={answer.summary} until={answer.until} />;
  return (
    <div className="auth-form">
      {answer?.stage === 'waiting' ? (
        <>
          <h1>{t('release.waitingTitle')}</h1>
          <p>{t('release.waiting', { date: day(answer.opensAt) })}</p>
        </>
      ) : (
        <form className="auth-form" onSubmit={e => void send(e)}>
          <h1>{t('release.title')}</h1>
          <p>{t('release.intro')}</p>
          <label>
            {t('release.code')}
            <input
              value={code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={40}
              onChange={e => setCode(e.target.value)}
            />
          </label>
          <Button variant="primary" size="lg" disabled={busy || code.replace(/[\s-]/g, '').length < 24}>
            {busy ? t('checking') : t('continue')}
          </Button>
          {error && (
            <p className="auth-error" role="alert">
              <AlertCircle size={16} /> {error}
            </p>
          )}
        </form>
      )}
      <Button variant="secondary" size="lg" onClick={onBack}>
        <ArrowLeft size={16} /> {t('toSignIn')}
      </Button>
    </div>
  );
}
