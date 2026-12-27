// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Explicit AI-client access: named tokens, shown once, with revocation beside each token.
import '../../i18n/text/tokens';

import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { useCopy } from '../../app/useCopy';
import { api, type ReadFailure, readFailure } from '../../lib/api';
import { ConfirmStep } from '../ui/ConfirmStep';
import { Button } from '../ui/primitives/button';
import { SectionHeading } from '../ui/SectionHeading';
import { SetupGuide } from '../ui/SetupGuide';
import { ReadFailed } from '../ui/ui';

type Token = { id: string; name: string; scopes: string[]; createdAt: string; lastUsedAt: string | null };
type Access = { enabled: boolean; apiEnabled: boolean; tokens: Token[] };

export function McpTokens() {
  const { t } = useTranslation('tokens');
  const { hidden } = usePreferences();
  const [access, setAccess] = useState<Access | null>(null);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState(['mcp']);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { copied, failed: copyFailed, copy } = useCopy();
  // Said under the choices when Create is pressed with none ticked; a missing name says so under its field.
  const [noScope, setNoScope] = useState(false);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    api<Access>('access-tokens')
      .then(value => live && setAccess(value))
      .catch(error => live && setFailed(readFailure(error)));
    return () => {
      live = false;
    };
  }, [attempt]);
  async function change(action: 'create' | 'revoke', input: object) {
    setError('');
    setBusy(true);
    try {
      const result = await api<{ secret?: string }>(`access-tokens/${action}`, input);
      if (action === 'create') {
        setSecret(result.secret ?? '');
        setName('');
      }
      setAccess(await api<Access>('access-tokens'));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card settings-card" aria-labelledby="mcp-title">
      <SectionHeading id="mcp-title">{t('title')}</SectionHeading>
      <p className="settings-intro">{t('intro')}</p>
      {failed && !access && <ReadFailed what={t('readWhat')} failed={failed} onRetry={() => setAttempt(n => n + 1)} />}
      {access &&
        (
          [
            ['mcpTitle', access.enabled, 'mcpOn', 'mcpOff', 'connect-an-ai-client-optional-mcp'],
            ['apiTitle', access.apiEnabled, 'apiOn', 'apiOff', 'read-only-rest-api-optional'],
          ] as const
        ).map(([title, on, onText, offText, section]) => (
          <div className="setting-row" key={title}>
            <div>
              <strong>{t(title)}</strong>
              <p>
                {on ? (
                  t(onText)
                ) : (
                  <>
                    {t(offText)} <SetupGuide section={section} />
                  </>
                )}
              </p>
            </div>
            <div className="setting-control">
              <span className={`chip${on ? ' on' : ''}`}>{on ? t('on') : t('off')}</span>
            </div>
          </div>
        ))}
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        className="token-form"
        onSubmit={event => {
          event.preventDefault();
          if (!scopes.length) {
            setNoScope(true);
            return;
          }
          void change('create', { name: name.trim(), scopes });
        }}
      >
        <label className="field">
          {t('name')}
          <input
            value={name}
            maxLength={60}
            required
            pattern=".*\S.*"
            title={t('nameNeeded')}
            onChange={event => setName(event.target.value)}
            placeholder={t('namePlaceholder')}
          />
        </label>
        <fieldset className="token-scopes">
          <legend>{t('scopes')}</legend>
          {['mcp', 'read'].map(scope => (
            <label className="check" key={scope}>
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={event => {
                  setNoScope(false);
                  setScopes(current =>
                    event.target.checked ? [...current, scope] : current.filter(value => value !== scope),
                  );
                }}
              />
              {scope === 'mcp' ? t('mcp') : t('read')}
            </label>
          ))}
          {noScope && (
            <small className="form-error" role="alert">
              {t('pickScope')}
            </small>
          )}
        </fieldset>
        {access && !access.enabled && !access.apiEnabled && <p className="form-hint">{t('bothOff')}</p>}
        <Button variant="secondary" type="submit" disabled={busy || !access}>
          {t('create')}
        </Button>
      </form>
      {secret && (
        <div role="status">
          <p>{t('copyNow')}</p>
          <code style={{ overflowWrap: 'anywhere' }}>{hidden ? '••••••••' : secret}</code>
          <div className="settings-actions">
            <Button
              variant="secondary"

              disabled={copied(secret)}
              onClick={() => void copy(secret)}
            >
              <Copy size={15} />
              {copied(secret) ? t('copied') : t('copy')}
            </Button>
            <Button variant="secondary" onClick={() => setSecret('')}>
              {t('done')}
            </Button>
          </div>
          {copyFailed && (
            <p className="form-error" role="alert">
              {copyFailed}
            </p>
          )}
        </div>
      )}
      {access?.tokens.length === 0 && <p className="form-hint">{t('none')}</p>}
      <ul className="activity-list">
        {access?.tokens.map(token => (
          <li key={token.id}>
            <KeyRound size={16} aria-hidden="true" />
            <span className="activity-text">
              <span className="token-name">
                {token.name}
                {token.scopes.map(scope => (
                  <span className="chip" key={scope}>
                    {scope === 'mcp' ? t('mcp') : t('read')}
                  </span>
                ))}
              </span>
              <span className="activity-meta">
                {t('lastUsed', {
                  when: token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString(appLocale()) : t('never'),
                })}
              </span>
            </span>
            <ConfirmStep
              note={t('revokeNote')}
              action={t('revokeLabel', { name: token.name })}
              busy={busy}
              onConfirm={() => change('revoke', { id: token.id })}
              trigger={ask => (
                <Button
                  variant="danger"
                  disabled={busy}
                  aria-label={t('revokeLabel', { name: token.name })}
                  onClick={ask}
                >
                  <Trash2 size={15} /> {t('revoke')}
                </Button>
              )}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
