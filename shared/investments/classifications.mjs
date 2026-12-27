// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Custom portfolio groups preserve ownership, reporting values and explicit unknowns.
import { owned } from '../core/domain.mjs';

export const CLASSIFICATION_COLOURS = Array.from({ length: 8 }, (_, index) => `--chart-${index + 1}`);
export const UNASSIGNED = 'unassigned';

export function holdingGroup(holding, classificationId, assignments) {
  const keys = [...new Set([holding.key, ...(holding.metadataKeys || [])])];
  const groups = new Set(keys.map(key => assignments[key]?.[classificationId]).filter(Boolean));
  return groups.size === 1 ? [...groups][0] : UNASSIGNED;
}

export function classificationHoldings(accounts, insightsFor, convert) {
  const holdings = accounts.flatMap(account => {
    const insights = insightsFor(account);
    // An unknown balance is kept as a zero that means nothing.
    const worth = account.balanceUnknown ? null : convert(owned(account), account.currency);
    if (!insights?.holdings.length) {
      return [{ key: `account:${account.id}`, value: worth }];
    }
    const rows = insights.holdings.map(holding => ({
      key: holding.key,
      metadataKeys: holding.metadataKeys,
      value: holding.value == null ? null : convert(owned(account, holding.value), insights.currency),
    }));
    if (rows.every(row => row.value !== null)) {
      const residual = worth === null ? null : worth - rows.reduce((sum, row) => sum + row.value, 0);
      if (residual === null || residual > 0.000001) rows.push({ key: `unitemised:${account.id}`, value: residual });
    }
    return rows;
  });
  const merged = new Map();
  for (const holding of holdings) {
    const previous = merged.get(holding.key);
    merged.set(holding.key, {
      key: holding.key,
      metadataKeys: [...new Set([...(previous?.metadataKeys || []), ...(holding.metadataKeys || [])])],
      value: previous
        ? previous.value === null || holding.value === null
          ? null
          : previous.value + holding.value
        : holding.value,
    });
  }
  return [...merged.values()];
}

export function classificationBreakdown(holdings, classification, assignments) {
  const rows = [...classification.groups, { id: UNASSIGNED, name: 'Unassigned', colour: '--chart-other' }].map(
    group => ({
      ...group,
      value: 0,
      knownValue: 0,
      unknown: 0,
      share: null,
    }),
  );
  const byId = new Map(rows.map(row => [row.id, row]));
  let knownTotal = 0;
  let unknown = 0;
  for (const holding of holdings) {
    const group = byId.get(holdingGroup(holding, classification.id, assignments)) || byId.get(UNASSIGNED);
    if (holding.value === null || !Number.isFinite(holding.value)) {
      group.unknown += 1;
      unknown += 1;
    } else {
      group.knownValue += holding.value;
      knownTotal += holding.value;
    }
  }
  for (const row of rows) {
    row.value = row.unknown ? null : row.knownValue;
    row.share = !unknown && knownTotal > 0 ? (row.knownValue / knownTotal) * 100 : null;
  }
  return { rows, total: unknown ? null : knownTotal, knownTotal, unknown };
}
