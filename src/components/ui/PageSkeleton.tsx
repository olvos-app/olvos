// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Page-shaped placeholder while a page's code loads, so nothing jumps. One status for assistive tech; shapes hidden.
import { useTranslation } from 'react-i18next';

export function PageSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="page-skeleton" role="status" aria-label={t('shell.loading')} aria-busy="true">
      <div aria-hidden="true">
        <i className="sk sk-title" />
        <i className="sk sk-line" />
        <i className="sk sk-figure" />
        <i className="sk sk-chart" />
        <div className="sk-strip">
          {Array.from({ length: 4 }, (_, i) => (
            <i className="sk sk-tile" key={i} />
          ))}
        </div>
        <div className="sk-cards">
          <i className="sk sk-card" />
          <i className="sk sk-card" />
        </div>
      </div>
    </div>
  );
}
