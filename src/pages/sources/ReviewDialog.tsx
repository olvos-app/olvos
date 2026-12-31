// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: the review of what a source would bring in, before it is kept.
import '../../i18n/text/accounts';
import '../../i18n/text/sources';

import { AlertCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { usePreferences } from '../../app/preferences';
import { Button } from '../../components/ui/primitives/button';
import { SelectField } from '../../components/ui/SelectField';
import { Dialog } from '../../components/ui/ui';
import type { Workspace } from '../../types';
import { type Connection, type Preview, sources } from './shared';

/** First sync of a source: choose which accounts to add (or link to accounts you already track). */
export function ReviewDialog({
  workspace,
  connection,
  preview,
  onClose,
  onSaved,
}: {
  workspace: Workspace;
  connection: Connection;
  preview: Preview;
  onClose: () => void;
  onSaved: (w: Workspace, added: number) => void;
}) {
  const { t } = useTranslation('sources');
  const { t: ta } = useTranslation('accounts');
  const member = useIsMember();
  const { format, amount: report, currency } = usePreferences();
  const accounts = preview.snapshot.accounts;
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      accounts.map(a => {
        const linked =
          workspace.accounts.find(
            x => x.source?.connectionId === connection.id && x.source.externalAccountId === a.externalId,
          ) ||
          (connection.accountMappings?.[a.externalId] &&
            workspace.accounts.find(x => x.id === connection.accountMappings![a.externalId]));
        // An account the person removed stays removed, unless they choose to add it here.
        if (connection.accountMappings?.[a.externalId] === 'skip') return [a.externalId, 'skip'];
        return [a.externalId, linked ? linked.id : 'new'];
      }),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const counts = Object.fromEntries(
    accounts.map(a => [
      a.externalId,
      (preview.snapshot.transactions || []).filter(t => t.accountExternalId === a.externalId).length,
    ]),
  );
  const included = accounts.filter(a => choices[a.externalId] !== 'skip');
  const destinations = included.map(a => choices[a.externalId]).filter(id => id !== 'new');
  const duplicated = new Set(destinations).size !== destinations.length;

  async function save() {
    setBusy(true);
    setError('');
    try {
      const result = await sources<{ workspace: Workspace; added: number }>('/apply', {
        connectionId: connection.id,
        previewId: preview.id,
        fxMode: 'auto',
        // Every choice, a declined account too: the server remembers it, so it isn't asked about again.
        mappings: accounts.map(a => ({ externalAccountId: a.externalId, accountId: choices[a.externalId] })),
      });
      onSaved(result.workspace, result.added);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t('review.title')}
      wide
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>{t('review.intro', { label: connection.label })}</p>
      {error && (
        <div className="alert error" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      <div className="source-review-list">
        {accounts.map(a => {
          const candidates = workspace.accounts.filter(
            x => x.kind === a.kind && x.currency === a.currency && !x.overdraftOf,
          );
          return (
            <section className="source-review-account" key={a.externalId} aria-label={a.name}>
              <div className="source-review-heading">
                <div>
                  <strong>{a.name}</strong>
                  <span className="secondary-text">
                    {a.kind === 'Debt' ? t('review.owed') : ta(`groups.${a.kind}` as never)}, {a.currency}
                  </span>
                </div>
                <div className="source-review-value">
                  <strong className={a.kind === 'Debt' ? 'negative' : ''}>
                    {format(Number(a.amount) * (a.kind === 'Debt' ? -1 : 1), a.currency)}
                  </strong>
                  {a.currency !== currency && (
                    <span className="secondary-text">
                      ≈ {report(a.kind === 'Debt' ? `-${a.amount}` : a.amount, a.currency)}
                    </span>
                  )}
                </div>
              </div>
              <p className="form-hint">{t('review.count', { count: counts[a.externalId] || 0 })}</p>
              {a.overdraft && (
                <p className="form-hint">
                  {t('review.overdraft', { amount: format(Number(a.overdraft), a.currency) })}
                </p>
              )}
              <label>
                {t('review.addAs')}
                <SelectField
                  label={t('review.destination', { name: a.name })}
                  value={choices[a.externalId]}
                  onChange={v => setChoices(c => ({ ...c, [a.externalId]: v }))}
                  disabled={busy}
                  options={[
                    { value: 'new', label: t('review.new') },
                    ...candidates.map(x => ({ value: x.id, label: t('review.update', { name: x.name }) })),
                    ...(accounts.length > 1 || choices[a.externalId] === 'skip'
                      ? [{ value: 'skip', label: t('review.skip') }]
                      : []),
                  ]}
                />
              </label>
            </section>
          );
        })}
      </div>
      {preview.snapshot.warnings.length > 0 && (
        <details className="source-breakdown" style={{ marginTop: 12 }}>
          <summary>{t('review.notes', { count: preview.snapshot.warnings.length })}</summary>
          <div className="source-warnings" style={{ marginTop: 8 }}>
            {preview.snapshot.warnings.map(m => (
              <p key={m}>
                <AlertCircle size={14} />
                {m}
              </p>
            ))}
          </div>
        </details>
      )}
      <p className="form-hint" style={{ marginTop: 12 }}>
        {t('review.updateHint')}
      </p>
      {duplicated && (
        <p className="alert error" role="alert">
          {t('review.duplicated')}
        </p>
      )}
      {workspace.demo && (
        <p className="source-error" style={{ margin: '12px 0 0' }}>
          {t(member ? 'review.demoMember' : 'review.demo')}
        </p>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('review.close')}
        </Button>
        <Button variant="primary" onClick={save} disabled={busy || workspace.demo || !included.length || duplicated}>
          {busy
            ? t('review.saving')
            : accounts.length > 1
              ? t('review.save', { count: included.length })
              : t('review.saveSnapshot')}
        </Button>
      </div>
    </Dialog>
  );
}
