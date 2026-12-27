// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A value nobody knows: a dash to see, the word for a screen reader.
import '../../i18n/text/chart';

import { useTranslation } from 'react-i18next';

export function UnknownValue() {
  const { t } = useTranslation('chart');
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t('unknown')}</span>
    </>
  );
}
