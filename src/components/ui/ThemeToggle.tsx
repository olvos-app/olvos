// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One button that steps through light, dark and the device's own theme.
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { THEMES, usePreferences } from '../../app/preferences';

export function ThemeToggle() {
  const { t } = useTranslation('common');
  const { theme, setTheme } = usePreferences();
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  const Icon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  const label = t('preferences.themeLabel', { theme: t(`shell.${theme}`), next: t(`shell.${next}`) });
  return (
    <button className="icon-btn" aria-label={label} title={label} onClick={() => setTheme(next)}>
      <Icon size={18} />
    </button>
  );
}
