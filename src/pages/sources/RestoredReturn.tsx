// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// After a restore on another server: whether banks should still send people back to the address that came with it.
import '../../i18n/text/sources';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '../../components/ui/primitives/button';
import { api } from '../../lib/api';

export function RestoredReturn({
  current,
  onDone,
  onError,
}: {
  current: string;
  onDone: (current: string | null) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation('sources');
  const [busy, setBusy] = useState(false);
  async function choose(redirectUrl: string) {
    setBusy(true);
    try {
      onDone((await api<{ redirectUrl: string | null }>('settings', { redirectUrl })).redirectUrl);
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="alert note sample-first" role="status">
      <span>{t('returnAddress.restored', { host: new URL(current).host })}</span>
      <div className="page-actions">
        <Button variant="primary" className="ms-0" type="button" disabled={busy} onClick={() => choose('')}>
          {t('returnAddress.local')}
        </Button>
        <Button variant="secondary" className="ms-0" type="button" disabled={busy} onClick={() => choose(current)}>
          {t('returnAddress.keep')}
        </Button>
      </div>
    </div>
  );
}
