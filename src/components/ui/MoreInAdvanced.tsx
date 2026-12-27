// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One line where Simple leaves something out, with the switch right there: no hunting through Settings.
import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';

export function MoreInAdvanced({ note }: { note: string }) {
  const { t } = useTranslation();
  const { setDetail } = usePreferences();
  return (
    <p className="muted advanced-note">
      {note}{' '}
      <button className="text-button" onClick={() => setDetail('advanced')}>
        {t('advanced.switch')}
      </button>
    </p>
  );
}
