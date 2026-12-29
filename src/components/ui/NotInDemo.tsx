// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website's live demo (demo/) is only for looking around: what takes real data leads to installing Olvos instead.
import { useTranslation } from 'react-i18next';

import { cn } from '../../lib/cn';
import { buttonVariants } from './primitives/button';

export function GetOlvos() {
  const { t } = useTranslation();
  return (
    <a
      className={cn(buttonVariants({ variant: 'primary' }), 'no-underline')}
      data-variant="primary"
      href="/#run"
      target="_top"
    >
      {t('shell.demoGet')}
    </a>
  );
}

/** In place of a settings section that takes keys, backups or passwords. */
export function NotInDemo() {
  const { t } = useTranslation();
  return (
    <section className="card settings-card">
      <p>{t('shell.demoWithout')}</p>
      <div className="form-actions">
        <GetOlvos />
      </div>
    </section>
  );
}
