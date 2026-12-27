// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What was invested in a holding on a past day, from its lot ledger (shared/investments/lots.mjs).

const day = date => date.slice(0, 10);

/**
 * The cost of the lots held at the end of `date`, in the ledger's currency; null when the ledger can't say.
 * @param {{ status: string,
 *   openLots: { date: string, cost: string, short?: boolean }[],
 *   disposals: { date: string, short?: boolean, lots: { date: string, costBasis: string }[] }[],
 *   corporateActions: { type: string, other?: string }[] } | undefined} holding
 * @param {string} symbol
 * @param {string} method how sales are matched to lots
 * @param {string} date
 * @returns {number | null}
 */
export function investedCost(holding, symbol, method, date) {
  if (!holding || holding.status !== 'complete') return null;
  // Money invested doesn't describe a short sale: it brings money in.
  if (holding.openLots.some(lot => lot.short) || holding.disposals.some(sale => sale.short)) return null;
  // Lots exchanged for another listing left this ledger, and what they cost here with them.
  if (holding.corporateActions.some(action => action.type === 'exchange' && action.other !== symbol)) return null;
  const sold = holding.disposals.flatMap(sale => sale.lots.map(lot => ({ ...lot, soldOn: day(sale.date) })));
  // Average cost spreads later buys over earlier lots, so with more than one buy no lot keeps what it cost.
  if (method === 'average' && new Set([...holding.openLots, ...sold].map(lot => day(lot.date))).size > 1) return null;
  let cost = 0;
  for (const lot of holding.openLots) if (day(lot.date) <= date) cost += Number(lot.cost);
  for (const lot of sold) if (day(lot.date) <= date && lot.soldOn > date) cost += Number(lot.costBasis);
  return cost;
}
