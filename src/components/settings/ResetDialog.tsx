// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Confirms clearing the workspace (accounts and transactions); sources and their history stay.
import '../../i18n/text/settings';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData, useRows } from '../../app/data';
import { useRoute } from '../../app/router';
import { Button } from '../ui/primitives/button';
import { Dialog } from '../ui/ui';

export function ResetDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { reset } = useData();
  // Every account's rows as this page reads them on opening: one that changes meanwhile stops it.
  const { seen, again, failed } = useRows([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { navigate } = useRoute();
  async function clear() {
    setBusy(true);
    setError('');
    try {
      // The accounts this page shows and no other, all at once: anything added elsewhere meanwhile stops it.
      await reset(seen!);
      onClose();
    } catch (e) {
      again();
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog title={t('resetDialog.title')} onClose={onClose}>
      <p>{t('resetDialog.body')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {failed}
      <div className="form-actions">
        <Button
          variant="secondary"

          onClick={() => {
            onClose();
            navigate('settings', 'data');
          }}
        >
          <Download size={15} />
          {t('resetDialog.backup')}
        </Button>
        <Button variant="danger" disabled={busy || !seen} onClick={() => void clear()}>
          {t('resetDialog.clear')}
        </Button>
      </div>
    </Dialog>
  );
}
