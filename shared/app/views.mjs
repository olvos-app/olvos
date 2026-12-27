// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named layouts are bounded browser preferences, carried by complete backups without account data.
const SCOPES = new Set(['overview', 'investments', 'cash-flow', 'accounts', 'planning']);
export function normalizeViews(input) {
  /** @type {Record<string, {id: string, name: string, data: unknown}[]>} */
  const result = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const [scope, entries] of Object.entries(input)) {
    if (!SCOPES.has(scope) || !Array.isArray(entries)) continue;
    const seen = new Set();
    result[scope] = [];
    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.id !== 'string' ||
        !/^[a-zA-Z0-9-]{1,80}$/.test(entry.id) ||
        seen.has(entry.id) ||
        typeof entry.name !== 'string' ||
        !entry.name.trim() ||
        entry.name.length > 60 ||
        !entry.data ||
        typeof entry.data !== 'object'
      ) {
        continue;
      }
      if (result[scope].length >= 12) break;
      let clean = { id: entry.id, name: entry.name.trim(), data: entry.data };
      // Chart styles saved with the view (line, bars…): optional, and dropped rather than losing the view if too large.
      const styles = chartStyles(entry.chartStyles);
      if (styles && JSON.stringify({ ...clean, chartStyles: styles }).length <= 10000) {
        clean = { ...clean, chartStyles: styles };
      }
      if (JSON.stringify(clean).length > 10000) continue;
      result[scope].push(clean);
      if (JSON.stringify(result).length > 90000) {
        result[scope].pop();
        continue;
      }
      seen.add(entry.id);
    }
  }
  return result;
}

/** A chart-style map as the chart-style store accepts it: up to 200 chart labels, each with a short style name. */
export function chartStyles(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const clean = {};
  for (const [key, value] of Object.entries(input).slice(-200)) {
    if (key.length <= 240 && typeof value === 'string' && value.length <= 16) clean[key] = value;
  }
  return Object.keys(clean).length ? clean : null;
}

export function sectionView(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (!Array.isArray(input.order) || !Array.isArray(input.hidden)) return null;
  const strings = values => [...new Set(values.filter(value => typeof value === 'string').slice(0, 100))];
  return { order: strings(input.order), hidden: strings(input.hidden) };
}
