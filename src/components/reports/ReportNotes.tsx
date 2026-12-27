// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What every report says the same way: payments left out, and that it is still being read.
import '../../i18n/text/reports';

import { useTranslation } from 'react-i18next';

import { Card } from '../ui/ui';

/** Payments left out of the figures because no exchange rate converts them: counted, never guessed. */
export function LeftOut({ count }: { count?: number }) {
  const { t } = useTranslation('reports');
  return count ? (
    <p className="muted" role="note">
      {t('unconverted', { count })}
    </p>
  ) : null;
}

/** A report being read for the first time: its card stands, and says so. */
export function Reading({ title }: { title: string }) {
  const { t } = useTranslation('reports');
  return (
    <Card title={title}>
      <p className="muted" role="status">
        {t('table.loading')}
      </p>
    </Card>
  );
}
