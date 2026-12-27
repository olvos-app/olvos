// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Placeholders shaped like what is coming, and local retries, so a failed request never looks like empty data.
import { useTranslation } from 'react-i18next';

import { Button } from './primitives/button';
export function LoadState({
  label,
  error = '',
  retry,
  rows = 3,
  kind = 'rows',
}: {
  label: string;
  error?: string;
  retry?: () => void;
  rows?: number;
  kind?: 'rows' | 'chart' | 'line';
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <div className="request-error" role="alert">
        <strong>{error}</strong>
        {retry && (
          <Button variant="secondary" onClick={retry}>
            {t('shell.retryNamed', { label })}
          </Button>
        )}
      </div>
    );
  }
  const name = t('shell.loadingNamed', { label });
  // A subtitle line is decoration under a title that already reads on its own: no live region, so a page with
  // several widgets loading doesn't announce five times or crowd the page's one real status message.
  if (kind === 'line') return <span className="loading-line" aria-hidden="true" />;
  if (kind === 'chart') {
    return (
      <div className="loading-chart" role="status" aria-label={name} aria-busy="true">
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 30 C 10 26, 16 32, 24 24 S 40 14, 50 18 S 66 26, 76 16 S 92 8, 100 12 V 40 H 0 Z" />
        </svg>
      </div>
    );
  }
  return (
    <div className="loading-shape" role="status" aria-label={name} aria-busy="true">
      <span className="loading-caption">{name}…</span>
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div className="loading-row" key={i}>
            <i />
            <span />
            <b />
          </div>
        ))}
      </div>
    </div>
  );
}
