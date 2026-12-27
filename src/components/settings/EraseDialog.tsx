// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Confirms permanently erasing everything on this server. Typing the word keeps it from being one slip away.
import '../../i18n/text/settings';

import { Download, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRoute } from '../../app/router';
import { eraseEverything } from '../../lib/api';
import { Button } from '../ui/primitives/button';
import { Dialog } from '../ui/ui';

/** Confirm erasing all data; afterwards the app starts again as a new install. */
export function EraseDialog({ onClose, onErased }: { onClose: () => void; onErased: () => void }) {
  const { t } = useTranslation('settings');
  const { navigate } = useRoute();
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirmed = word.trim().toUpperCase() === 'ERASE';
  async function erase() {
    setBusy(true);
    setError('');
    try {
      await eraseEverything();
      onErased();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog title={t('eraseDialog.title')} onClose={onClose}>
      <p>{t('eraseDialog.body')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        onSubmit={event => {
          event.preventDefault();
          if (confirmed && !busy) void erase();
        }}
      >
        <label>
          {t('eraseDialog.typeToConfirm')}
          <input value={word} onChange={event => setWord(event.target.value)} autoComplete="off" />
        </label>
        <div className="form-actions">
          <Button
            variant="secondary"
            type="button"

            onClick={() => {
              onClose();
              navigate('settings', 'data');
            }}
          >
            <Download size={15} />
            {t('eraseDialog.backup')}
          </Button>
          <Button variant="danger" type="submit" disabled={!confirmed || busy}>
            <Trash2 size={15} />
            {busy ? t('eraseDialog.erasing') : t('eraseDialog.erase')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
