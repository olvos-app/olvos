// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Leaving the sample: start with an empty workspace, or restore a backup. Opened from the sample's banner.
import '../../i18n/text/settings';

import { Download, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData, useRows } from '../../app/data';
import { useRoute } from '../../app/router';
import { DEMO } from '../../lib/server';
import { GetOlvos } from '../ui/NotInDemo';
import { Dialog } from '../ui/ui';

export function StartOwnData({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const { t: common } = useTranslation();
  const { navigate } = useRoute();
  const { leaveSample } = useData();
  // The sample's rows as this page reads them on opening: a row changed meanwhile stops it.
  const { seen, again, failed } = useRows([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (DEMO) {
    return (
      <Dialog title={t('start.title')} onClose={onClose}>
        <p>{common('shell.demoWithout')}</p>
        <div className="form-actions">
          <GetOlvos />
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={t('start.title')} onClose={onClose}>
      <p>{t('start.intro')}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {failed}
      <div className="choice-list">
        <button
          className="choice primary-choice"
          disabled={busy || !seen}
          onClick={async () => {
            setBusy(true);
            setError('');
            // Go to the overview first, so the welcome screen appears there and nothing navigates afterwards.
            navigate('overview');
            try {
              await leaveSample(seen!);
              onClose();
            } catch (e) {
              again();
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          <Sparkles size={18} />
          <span>
            <strong>{t('start.fresh')}</strong>
            <small>{t('start.freshHint')}</small>
          </span>
        </button>
        <button
          className="choice"
          onClick={() => {
            onClose();
            navigate('settings', 'data');
          }}
        >
          <Download size={18} />
          <span>
            <strong>{t('start.restore')}</strong>
            <small>{t('start.restoreHint')}</small>
          </span>
        </button>
      </div>
    </Dialog>
  );
}
