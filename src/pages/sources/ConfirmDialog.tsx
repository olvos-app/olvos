// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: the question asked before a source is disconnected or removed.
import '../../i18n/text/sources';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { Button } from '../../components/ui/primitives/button';
import { Dialog } from '../../components/ui/ui';
import type { Workspace } from '../../types';
import { type Connection, sources } from './shared';

export function ConfirmDialog({
  action,
  connection,
  linkedAccounts,
  onClose,
  onDone,
}: {
  action: 'remove' | 'disconnect';
  connection: Connection;
  linkedAccounts: string[];
  onClose: () => void;
  onDone: (message: string, w?: Workspace) => void;
}) {
  const { t } = useTranslation('sources');
  const { refused } = useData();
  const [deleteAccounts, setDeleteAccounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      if (action === 'disconnect') {
        await sources('/disconnect', { connectionId: connection.id });
        onDone(t('confirm.disconnected'));
      } else {
        const result = await sources<{ workspace: Workspace; kept: number }>('/remove', {
          connectionId: connection.id,
          deleteAccounts,
          accounts: linkedAccounts,
        });
        const done = !deleteAccounts ? 'confirm.removed' : result.kept ? 'confirm.removedSome' : 'confirm.removedAll';
        onDone(t(done), result.workspace);
      }
    } catch (e) {
      // One that gained an account meanwhile: the list is read again and the count shown with it.
      setError((await refused(e)).message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={action === 'remove' ? t('confirm.removeTitle') : t('confirm.disconnectTitle')}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>
        {action === 'remove'
          ? t('confirm.removeText', { label: connection.label })
          : t('confirm.disconnectText', { label: connection.label })}
      </p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {action === 'remove' && (
        <label className="check" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={deleteAccounts} onChange={e => setDeleteAccounts(e.target.checked)} />
          <span>{t('confirm.alsoDelete', { count: linkedAccounts.length })}</span>
        </label>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('confirm.cancel')}
        </Button>
        <Button variant={action === 'remove' ? 'danger' : 'primary'} onClick={confirm} disabled={busy}>
          {action === 'remove' ? t('confirm.removeTitle') : t('confirm.disconnectTitle')}
        </Button>
      </div>
    </Dialog>
  );
}
