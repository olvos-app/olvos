// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Local-only lot reconstruction and like-for-like broker cross-checks; never changes valuations.
import { demoDetails, demoLotActivities } from '../../shared/app/seed.mjs';
import { currencies, minor, toAmount } from '../../shared/core/domain.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';
import { fail } from '../lib/errors.mjs';
import { hash } from '../storage/history.mjs';

function comparison(computed, rows, field, currency, supported, reason) {
  if (computed === null || !supported || !rows.length) return { computed, reported: null, difference: null, reason };
  try {
    if (
      rows.some(
        row =>
          row.currency !== currency ||
          row[field] == null ||
          row.direction !== 'Long' ||
          row.copyId ||
          row.copyName ||
          (row.leverage && String(row.leverage) !== '1'),
      )
    ) {
      throw Error();
    }
    const precision = currencies[currency];
    const reported = rows.reduce((sum, row) => sum + minor(row[field], precision), 0n);
    return {
      computed,
      reported: toAmount(reported, precision),
      difference: toAmount(minor(computed, precision) - reported, precision),
      reason: null,
    };
  } catch {
    return { computed, reported: null, difference: null, reason };
  }
}
function unitPrice(positions, currency) {
  if (!positions.length) return null;
  let worth = 0;
  let units = 0;
  for (const p of positions) {
    const plain =
      p.currency === currency &&
      p.direction === 'Long' &&
      !p.copyId &&
      !p.copyName &&
      (!p.leverage || String(p.leverage) === '1');
    const [paid, gain, quantity] = [Number(p.invested), Number(p.pnl), Number(p.quantity)];
    if (
      !plain ||
      p.invested == null ||
      p.pnl == null ||
      ![paid, gain, quantity].every(Number.isFinite) ||
      quantity <= 0
    ) {
      return null;
    }
    worth += paid + gain;
    units += quantity;
  }
  return worth > 0 ? Number((worth / units).toPrecision(12)) : null;
}

function sameQuantities(rows, events, dateField) {
  try {
    const totals = (items, field) => {
      const result = new Map();
      for (const item of items) {
        const key = field ? item[field]?.slice(0, 10) : 'all';
        if (!key || item.quantity == null) return null;
        result.set(key, (result.get(key) ?? 0n) + minor(item.quantity, 12));
      }
      return result;
    };
    const left = totals(rows, dateField),
      right = totals(events, dateField ? 'date' : null);
    return (
      left && right && left.size === right.size && [...left].every(([key, quantity]) => quantity === right.get(key))
    );
  } catch {
    return false;
  }
}

export function lotHistory(store, account) {
  const workspace = store.accounts();
  const source = account.source;
  if (source?.connectionId.startsWith('demo:') && workspace.demo) {
    const details = demoDetails(source.connectionId);
    return details
      ? {
          ...details,
          activities: [
            ...details.activities.filter(row => !['TradeOpen', 'TradeClose'].includes(row.kind)),
            ...demoLotActivities(source.connectionId),
          ],
        }
      : null;
  }
  if (!source) return null;
  const saved = store.sources.details(source.connectionId);
  const cached = saved?.accounts
    ? saved.accounts.find(row => row.accountExternalId === source.externalAccountId)
    : saved;
  const scoped =
    cached?.accountExternalId === source.externalAccountId ||
    (!cached?.accountExternalId &&
      // Over the whole household, so another person's account on the same connection is never read as this one.
      store.allAccounts().accounts.filter(row => row.source?.connectionId === source.connectionId).length === 1);
  const archiveId = hash([source.providerId, source.externalAccountId]);
  return store.history.get(archiveId)
    ? store.history.compose(archiveId, scoped ? cached : null)
    : scoped
      ? cached
      : null;
}

export function createLots(store) {
  return {
    get(input = {}) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Choose an account.');
      const { accountId, symbol } = input;
      if (
        typeof accountId !== 'string' ||
        !accountId ||
        (symbol !== undefined && (typeof symbol !== 'string' || !symbol.trim() || symbol.length > 200))
      ) {
        throw fail('Choose an account and a valid symbol.');
      }
      const workspace = store.accounts();
      const account = workspace.accounts.find(row => row.id === accountId);
      if (!account) throw fail('Account not found.', 404);
      const method = account.costBasisMethod ?? 'fifo';
      const details = lotHistory(store, account);
      const activities = (details?.activities ?? []).filter(row => !row.unitPrice);
      const holdings = buildLots(activities, { method, currency: account.currency });
      const symbols = symbol
        ? [symbol]
        : [...new Set((details?.positions ?? []).map(row => row.symbol).filter(Boolean))];
      for (const missing of symbols.filter(candidate => !holdings.some(row => row.symbol === candidate))) {
        holdings.push({
          symbol: missing,
          currency: account.currency,
          status: 'unknown',
          reason: 'No saved trade quantities for this holding.',
          quantity: null,
          cost: null,
          openLots: [],
          disposals: [],
          corporateActions: [],
        });
      }
      const results = holdings
        .filter(row => !symbol || row.symbol === symbol)
        .map(row => {
          const positions = (details?.positions ?? []).filter(position => position.symbol === row.symbol);
          const trades = (details?.trades ?? []).filter(trade => trade.symbol === row.symbol);
          const precision = currencies[account.currency];
          // A sale of shares from a merger that also paid cash has no gain of its own yet, nor has a sum with it in.
          const pending = row.disposals.some(disposal => disposal.basisPending);
          const realised =
            row.status === 'complete' && !pending
              ? toAmount(
                  row.disposals.reduce((sum, disposal) => sum + minor(disposal.realisedGain, precision), 0n),
                  precision,
                )
              : null;
          const comparable =
            row.status === 'complete' &&
            !details?.derived &&
            !activities.some(event => event.symbol === row.symbol && event.date?.slice(0, 10) > account.asOf);
          return {
            ...row,
            disposals: row.disposals.map(sale => (sale.basisPending ? { ...sale, realisedGain: null } : sale)),
            // A unit's current worth from the source's own position (cost plus reported open gain, per unit), for open
            // lots' gains. Only for a plain long position in the account's currency; otherwise no gain is claimed.
            price: unitPrice(positions, account.currency),
            crossCheck: {
              costBasis: comparison(
                row.cost,
                positions,
                'invested',
                account.currency,
                comparable && sameQuantities(positions, [{ quantity: row.quantity }]),
                'The source reports no cost and quantity to compare with.',
              ),
              realisedGain: comparison(
                realised,
                trades,
                'pnl',
                account.currency,
                comparable &&
                  details?.coverage?.closedTradesComplete &&
                  sameQuantities(trades, row.disposals, 'closedAt'),
                !row.disposals.length && !trades.length && Number(row.quantity) > 0
                  ? 'Nothing sold yet, so there is no realised gain to compare.'
                  : pending
                    ? 'Part of this cost may belong to a merger’s cash payment; how it splits depends on your country.'
                    : 'No complete broker realised history matching these disposal dates and quantities.',
              ),
            },
          };
        });
      return {
        accountId,
        method,
        currency: account.currency,
        status: results.length && results.every(row => row.status === 'complete') ? 'complete' : 'unknown',
        reason: results.length ? null : 'No saved trade quantities. Import trade history to build lots.',
        holdings: results,
        assumption:
          'Complete means the saved trades reconcile, not that the source proves lifetime coverage. Unreported opening positions and corporate actions may still be missing. Broker figures are never replaced.',
      };
    },
  };
}
