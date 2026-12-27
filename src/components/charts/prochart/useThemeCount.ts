// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A count that goes up each time the page's theme changes, so what is drawn on a canvas is drawn again in its colours.
import { useEffect, useState } from 'react';

export function useThemeCount() {
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(n => n + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-preset', 'style', 'class'],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}
