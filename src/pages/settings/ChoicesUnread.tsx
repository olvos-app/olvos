// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Said above the choices that follow a person between devices when the server can't read the ones it keeps.
import '../../i18n/text/settings';

import { useTranslation } from 'react-i18next';

import { useChoicesUnread } from '../../app/preferences';

export function ChoicesUnread() {
  const { t } = useTranslation('settings');
  return useChoicesUnread() ? (
    <p className="alert note" role="status">
      {t('choicesUnread')}
    </p>
  ) : null;
}
