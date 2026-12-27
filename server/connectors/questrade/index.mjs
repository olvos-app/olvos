// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Questrade: balances, positions and activity in 31-day windows. The refresh token changes on every use, so the new one
// is saved at once. Docs: https://www.questrade.com/api/documentation/getting-started
import { DAY } from '../../../shared/core/period.mjs';
import { accountValue, details, position, valuePoint, withoutCurrency } from '../lib/broker.mjs';
import { memo } from '../lib/memo.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const WINDOW_DAYS = 31;
const WINDOW_BUDGET = 36; // about three years a sync; the next sync continues further back
// Questrade gives no opening day, and a quiet stretch proves nothing: its own founding year is where reading ends.
const FIRST_DAY = '1999-01-01';
const classify = (type, action) => {
  const t = String(type || '').toLowerCase();
  const a = String(action || '').toLowerCase();
  if (/trade/.test(t)) return a.startsWith('buy') ? 'TradeOpen' : a.startsWith('sell') ? 'TradeClose' : 'Adjustment';
  if (/dividend|distribution/.test(t)) return 'Dividend';
  if (/deposit|contribution/.test(t)) return 'Deposit';
  if (/withdraw/.test(t)) return 'Withdrawal';
  if (/interest/.test(t)) return 'Interest';
  if (/fee/.test(t)) return 'Fee';
  if (/transfer/.test(t)) return 'Transfer';
  return 'Adjustment';
};

/**
 * Activities newest first in 31-day windows: from now back to the days an earlier sync vouches for, then on from the
 * oldest of those, within the budget, until FIRST_DAY.
 */
async function activityHistory(get, number, ctx, { previous }) {
  const found = new Map();
  const now = ctx.now();
  let error = null;
  let end = now.getTime();
  let windows = 0;
  let earliest = now.toISOString().slice(0, 10);
  const { activityFrom: from = null, activityTo: to = null } = previous?.coverage ?? {};
  const first = Date.parse(FIRST_DAY);
  const overlap = from && to ? Date.parse(to) - WINDOW_DAYS * DAY : null;
  let met = false;
  while (windows < WINDOW_BUDGET && end > first) {
    const start = Math.max(first, end - WINDOW_DAYS * DAY);
    let result;
    try {
      result = await get(
        `/accounts/${number}/activities?startTime=${encodeURIComponent(new Date(start).toISOString())}&endTime=${encodeURIComponent(new Date(end).toISOString())}`,
      );
    } catch (cause) {
      if (!(cause instanceof ConnectorError)) throw cause;
      error = cause;
      break;
    }
    const rows = result?.activities || [];
    windows++;
    earliest = new Date(start).toISOString().slice(0, 10);
    // Two equal rows in one window are two movements; the same row in two windows that share a day is one.
    const seen = new Map();
    for (const r of rows) {
      const kind = classify(r.type, r.action);
      const net = Number(r.netAmount);
      const commission = Math.abs(Number(r.commission) || 0);
      const date = r.transactionDate || r.tradeDate || r.settlementDate;
      if (!date || !Number.isFinite(net)) continue;
      const trade = kind === 'TradeOpen' || kind === 'TradeClose';
      const id = `questrade:${number}:${[date, r.type, r.action, r.symbolId ?? r.symbol ?? '', r.quantity ?? '', r.netAmount].join('|')}`;
      const n = (seen.get(id) || 0) + 1;
      seen.set(id, n);
      const externalId = n > 1 ? `${id}#${n}` : id;
      found.set(externalId, {
        externalId,
        date: new Date(date).toISOString(),
        kind,
        description: String(r.description || `${r.type || 'Activity'} ${r.symbol || ''}`)
          .trim()
          .slice(0, 200),
        amount: toAmount(net.toFixed(2), r.currency || 'CAD'),
        currency: r.currency || 'CAD',
        positionId: r.symbolId != null ? String(r.symbolId) : null,
        ...(trade
          ? {
              symbol: r.symbol || null,
              quantity: plainNumber(Math.abs(Number(r.quantity) || 0)),
              ...(Number(r.price) > 0 ? { price: String(r.price) } : {}),
              ...(commission > 0 ? { fees: commission.toFixed(2) } : {}),
            }
          : kind === 'Adjustment'
            ? {
                symbol: r.symbol || null,
                corporateAction: {
                  type: 'unknown',
                  reason: `Questrade ${r.type || 'activity'} rows carry no verified ratio or basis.`,
                },
              }
            : {}),
      });
    }
    end = start;
    if (overlap !== null && !met && end <= overlap) {
      met = true;
      if (from <= FIRST_DAY) break;
      // The saved day may have been read only in part, so it is read again.
      end = Math.min(end, Date.parse(from) + DAY);
    }
  }
  const activities = [...found.values()].sort((a, b) => b.date.localeCompare(a.date));
  // Cut short before it met the saved days: those stay what is vouched for, and the next read starts from the top.
  if (error && (overlap === null ? !windows : !met)) {
    return { activities, activityFrom: from, activityTo: to, error };
  }
  // The saved days count only when this read reached down to them.
  const activityFrom = [earliest, met ? from : null].filter(Boolean).sort()[0];
  return { activities, activityFrom, error };
}

/** Each held symbol's currency by its id, as Questrade lists it now or did before (`saved`). */
async function symbolCurrencies(get, positions, saved) {
  const ids = [...new Set(positions.map(p => p.symbolId).filter(Boolean))];
  const known = {};
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { symbols } = (await get(`/symbols?ids=${ids.slice(i, i + 100).join(',')}`)) ?? {};
      for (const s of Array.isArray(symbols) ? symbols : []) if (s?.currency) known[s.symbolId] = s.currency;
    }
  } catch (error) {
    if (!(error instanceof ConnectorError)) throw error;
  }
  return Object.fromEntries(
    ids.map(id => [id, known[id] ?? saved?.[id]]).filter(([, currency]) => typeof currency === 'string'),
  );
}

async function load(ctx) {
  return memo(ctx, 'questrade', async () => {
    const http = createHttp({ provider: 'Questrade', fetchImpl: ctx.fetch });
    const token = await http.json('https://login.questrade.com/oauth2/token', {
      query: { grant_type: 'refresh_token', refresh_token: ctx.credentials.refreshToken },
    });
    if (!token?.access_token || !token.api_server) {
      throw new ConnectorError(
        'authentication',
        'Questrade did not accept the token. Generate a new one in the App Hub and reconnect.',
      );
    }
    await ctx.updateCredentials?.({ ...ctx.credentials, refreshToken: token.refresh_token });
    const server = new URL(token.api_server);
    if (server.protocol !== 'https:' || !/(^|\.)questrade\.com$/.test(server.hostname)) {
      throw new ConnectorError('invalid_response', 'Questrade returned an unexpected API address.');
    }
    const get = path =>
      http.json(new URL(`v1${path}`, server).toString(), {
        headers: { Authorization: `Bearer ${token.access_token}` },
      });
    const now = ctx.now().toISOString();
    const accounts = [];
    const positions = [];
    let history = { activities: [], activityFrom: null };
    let currencies = {};
    const warnings = [];
    const unread = [];
    for (const a of (await get('/accounts'))?.accounts || []) {
      const balances = await get(`/accounts/${a.number}/balances`);
      const combined =
        (balances?.combinedBalances || []).find(b => b.currency === 'CAD') || balances?.combinedBalances?.[0];
      const name = `Questrade ${a.type || ''} ${a.number}`.replace(/\s+/g, ' ');
      const currency = combined?.currency || 'CAD';
      const amount = accountValue(combined?.totalEquity, currency, name, unread);
      if (amount === null) continue;
      accounts.push({
        externalId: `${a.number}:${currency}`,
        name,
        institution: 'Questrade',
        kind: 'Investments',
        currency,
        amount,
        asOf: now,
        cash: combined.cash,
      });
      if (accounts.length === 1) {
        history = await activityHistory(get, a.number, ctx, { previous: ctx.previous ?? null });
        if (history.error) {
          warnings.push(`Older activity could not be read this time. ${history.error.message}`);
        } else if (history.activityFrom > FIRST_DAY) {
          warnings.push(
            `Activity before ${history.activityFrom} has not been read yet. Each sync reads about three years further back.`,
          );
        }
        const held = (await get(`/accounts/${a.number}/positions`))?.positions || [];
        currencies = await symbolCurrencies(get, held, ctx.previous?.coverage?.currencies);
        for (const p of held) {
          positions.push(
            position({
              id: p.symbolId,
              symbol: p.symbol,
              quantity: p.openQuantity,
              invested: p.totalCost,
              pnl: p.openPnl,
              currency: currencies[p.symbolId],
              openedAt: now,
            }),
          );
        }
        warnings.push(...withoutCurrency('Questrade', positions));
      }
    }
    if (!accounts.length) throw new ConnectorError('provider', unread[0] ?? 'Questrade returned no accounts.');
    return {
      snapshot: {
        version: 1,
        fetchedAt: now,
        accounts: accounts.map(({ cash: _cash, ...a }) => a),
        warnings: [
          ...unread,
          ...(accounts.length > 1 ? ['Several accounts: holdings are shown for the first one.'] : []),
        ],
      },
      details: details(ctx, {
        positions,
        activities: history.activities,
        balances: [valuePoint(ctx, accounts[0].currency, accounts[0].amount, accounts[0].cash)],
        activityFrom: history.activityFrom,
        activityTo: history.activityTo,
        coverage: { historyComplete: Boolean(history.activityFrom && history.activityFrom <= FIRST_DAY), currencies },
        warnings,
      }),
    };
  });
}

export default defineConnector({
  id: 'questrade',
  version: 1,
  name: 'Questrade',
  category: 'broker',
  description: 'TFSA, RRSP, margin and cash accounts: balances, positions and activity history.',
  regions: ['Canada'],
  website: 'https://www.questrade.com',
  docs: 'https://www.questrade.com/api/documentation/getting-started',
  provides: ['balances', 'positions', 'activity', 'history'],
  reach: { perSync: 1116 },
  auth: {
    type: 'api-keys',
    steps: [
      'In Questrade, open App Hub → Register a personal app with read-only access, then generate a new manual token.',
      'Paste the token below. Olvos stores the replacement token Questrade issues on every sync.',
    ],
    fields: [{ name: 'refreshToken', label: 'Manual token (refresh token)', type: 'secret' }],
  },
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
