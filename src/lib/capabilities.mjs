// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What each kind of source brings in, read from the connector manifests (server/connectors/sdk.mjs).

/** Connector capabilities in the order the manifests define them, with English names (src/i18n common.capabilities). */
export const CAPABILITY_LABELS = /** @type {Record<string, string>} */ ({
  balances: 'Balances',
  transactions: 'Transactions',
  positions: 'Holdings',
  trades: 'Trade history',
  activity: 'Activity',
  history: 'Value history',
});

/**
 * The catalog tab a provider belongs to: what people look for, not how it connects, so aggregators sit with the
 * banks or brokers they reach.
 * @param {{ category: string, provides: string[] }} provider
 * @returns {'bank' | 'invest' | 'crypto'}
 */
export function kindOf(provider) {
  if (provider.category === 'crypto') return 'crypto';
  return provider.category === 'broker' || provider.provides.includes('positions') ? 'invest' : 'bank';
}

/**
 * What a typical source of one kind provides: the capabilities at least half of those sources list. A rare extra (one
 * broker's trade history) isn't promised for all of them.
 * @param {{ category: string, provides: string[] }[]} providers
 * @param {'bank' | 'invest' | 'crypto'} kind
 * @returns {string[]}
 */
export function typicalCapabilities(providers, kind) {
  const group = providers.filter(p => kindOf(p) === kind);
  if (!group.length) return [];
  return Object.keys(CAPABILITY_LABELS).filter(
    c => group.filter(p => p.provides.includes(c)).length * 2 >= group.length,
  );
}
