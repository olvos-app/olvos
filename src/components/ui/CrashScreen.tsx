// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What shows when the app fails to draw a page: never a blank window, always a way back.
import i18n from 'i18next';
import { AlertCircle } from 'lucide-react';
import { Component, type ReactNode } from 'react';

import { Logo } from '../identity/Logo';
import { Button } from './primitives/button';

/** Catches an error while drawing, so a broken page or bookmark says so and offers Overview and Reload. */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const t = (key: 'crash.title' | 'crash.body' | 'crash.overview' | 'crash.reload') => i18n.t(key, { ns: 'common' });
    const go = (hash: string) => {
      if (hash) window.location.hash = hash;
      window.location.reload();
    };
    return (
      <div className="auth-screen">
        <div className="auth-card" role="main">
          <Logo size={34} />
          <h1>{t('crash.title')}</h1>
          <p className="auth-error" role="alert">
            <AlertCircle size={16} /> {t('crash.body')}
          </p>
          <Button variant="primary" size="lg" onClick={() => go('#/overview')}>
            {t('crash.overview')}
          </Button>
          <button className="text-button" onClick={() => go('')}>
            {t('crash.reload')}
          </button>
        </div>
      </div>
    );
  }
}
