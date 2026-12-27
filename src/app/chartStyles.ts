// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// How each kind of chart is drawn, as chosen here: read, kept, and brought back with a saved view.
import { useEffect, useState } from 'react';

import { keepSynced, keptCopy } from './preferences';

/**
 * Chart styles, kept per browser by the kind of chart only (allocation, plot, monthly…), never by a chart's own name:
 * a name can be an account's, a holding's or a goal's, and even a hash of one can be matched by guessing. A style
 * chosen for one chart is remembered for its kind; the chart itself keeps it for this tab.
 */
const CHART_STYLES = 'olvos-chart-styles-v2';
/** Kept by earlier versions under each chart's name (or a hash of it): removed on reading. */
const OLD_CHART_STYLES = 'olvos-chart-styles-v1';
const CHART_STYLES_CHANGED = 'olvos:chart-styles';
/** A chart's kind: the part of its key before the first colon, made of plain lowercase words. */
const chartKind = (key: string) => key.split(':')[0];
const KIND = /^[a-z][a-z-]{0,31}$/;
/** This tab's choice per chart (by its own key): memory only, gone with the tab. */
const tabChartStyles = new Map<string, string>();
function keptChartStyles(): Record<string, string> {
  try {
    localStorage.removeItem(OLD_CHART_STYLES); // convention: allow storage
  } catch {
    // unavailable storage keeps nothing anyway
  }
  try {
    const value = JSON.parse(keptCopy(CHART_STYLES) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([k, v]) => KIND.test(k) && typeof v === 'string' && v.length <= 16),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}
/** Every kind's chosen style, to save with a named view. */
export function currentChartStyles(): Record<string, string> {
  return keptChartStyles();
}
/** Bring back the chart styles saved with a view; open charts follow at once. */
export function applyChartStyles(styles: Record<string, string>) {
  // Only kinds: a view saved by an earlier version brings per-chart keys, which aren't kept.
  keepSynced(CHART_STYLES, JSON.stringify(Object.fromEntries(Object.entries(styles).filter(([k]) => KIND.test(k)))));
  tabChartStyles.clear();
  window.dispatchEvent(new Event(CHART_STYLES_CHANGED));
}

export function useChartStyle(key: string, fallback: string, allowed: string[]) {
  const kind = chartKind(key);
  const [choices, setChoices] = useState<Record<string, string>>(keptChartStyles);
  useEffect(() => {
    // A loaded view replaces the styles: re-read them.
    const refresh = () => setChoices(keptChartStyles());
    window.addEventListener(CHART_STYLES_CHANGED, refresh);
    return () => window.removeEventListener(CHART_STYLES_CHANGED, refresh);
  }, []);
  // This tab's choice for this very chart, read for its key as it is now (a chart's key can change with its lines).
  const mine = tabChartStyles.get(key);
  const style =
    mine && allowed.includes(mine) ? mine : allowed.includes(choices[kind] ?? '') ? choices[kind] : fallback;
  function choose(value: string) {
    if (!allowed.includes(value)) return;
    tabChartStyles.set(key, value);
    const next = keptChartStyles();
    if (KIND.test(kind)) {
      next[kind] = value;
      keepSynced(CHART_STYLES, JSON.stringify(next));
    }
    // A new object either way, so the chart draws again with this tab's choice.
    setChoices({ ...next });
  }
  return [style, choose] as const;
}
