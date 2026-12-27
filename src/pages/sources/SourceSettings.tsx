// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: a connected source’s own settings, and reconnecting it.
import '../../i18n/text/settings';
import '../../i18n/text/sources';

import { KeyRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SYNC_INTERVALS } from '../../../shared/app/sourcehealth.mjs';
import { Button } from '../../components/ui/primitives/button';
import { SelectField } from '../../components/ui/SelectField';
import { Dialog } from '../../components/ui/ui';
import { type Connection, intervalLabel, leaveToAuthorize, type Provider, sources } from './shared';

export function ReconnectButton({
  provider,
  connection,
  onError,
}: {
  provider: Provider;
  connection: Connection;
  onError: (m: string) => void;
}) {
  const { t } = useTranslation('sources');
  const [busy, setBusy] = useState(false);
  if (provider.auth.type !== 'redirect') return <span className="form-hint">{t('reconnect.keysHint')}</span>;
  return (
    <Button
      variant="primary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const { url } = await sources<{ url: string }>('/authorize', { connectionId: connection.id });
          leaveToAuthorize(url, connection.id);
        } catch (e) {
          onError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <KeyRound size={15} />
      {busy ? t('reconnect.opening') : t('reconnect.approve')}
    </Button>
  );
}

/** A source's own settings: name, automatic sync, new keys or a new bank sign-in. */
export function SourceSettings({
  connection,
  provider,
  syncEvery,
  onClose,
  onKeys,
  onSaved,
  onError,
}: {
  connection: Connection;
  provider?: Provider;
  syncEvery: string;
  onClose: () => void;
  onKeys: (provider: Provider) => void;
  onSaved: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation('sources');
  const { t: ts } = useTranslation('settings');
  const [label, setLabel] = useState(connection.label);
  const [every, setEvery] = useState(connection.syncEvery || 'default');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await sources('/configure', {
        connectionId: connection.id,
        label,
        ...(connection.fileOnly ? {} : { syncEvery: every }),
      });
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  const redirect = provider?.auth.type === 'redirect';
  return (
    <Dialog
      title={t('sourceSettings.title', { label: connection.label })}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <form className="form" onSubmit={save}>
        <label>
          {t('sourceSettings.name')}
          <input
            aria-label={t('sourceSettings.nameLabel')}
            value={label}
            onChange={e => setLabel(e.target.value)}
            disabled={saving}
            required
            maxLength={80}
          />
          <span className="form-hint">{t('sourceSettings.nameHint')}</span>
        </label>
        {!connection.fileOnly && (
          <label>
            {t('sourceSettings.sync')}
            <SelectField
              label={t('sourceSettings.sync')}
              value={every}
              onChange={setEvery}
              disabled={saving}
              options={[
                {
                  value: 'default',
                  label: t('sourceSettings.default', { interval: intervalLabel(ts, syncEvery) }),
                  hint: t('sourceSettings.fromSettings'),
                },
                ...SYNC_INTERVALS.map(value => ({ value, label: intervalLabel(ts, value) })),
              ]}
            />
            <span className="form-hint">{t('sourceSettings.syncHint')}</span>
          </label>
        )}
        {provider && provider.auth.type !== 'none' && (
          <div className="setting-row" style={{ padding: '4px 0' }}>
            <div>
              <strong>{redirect ? t('sourceSettings.bankAccess') : t('sourceSettings.keys')}</strong>
              <p>{redirect ? t('sourceSettings.bankHint') : t('sourceSettings.keysHint')}</p>
            </div>
            {redirect ? (
              <ReconnectButton provider={provider} connection={connection} onError={onError} />
            ) : (
              <Button variant="secondary" type="button" onClick={() => onKeys(provider)}>
                <KeyRound size={15} /> {t('sourceSettings.updateKeys')}
              </Button>
            )}
          </div>
        )}
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('sourceSettings.cancel')}
          </Button>
          <Button variant="primary" disabled={saving}>
            {saving ? t('sourceSettings.saving') : t('sourceSettings.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
