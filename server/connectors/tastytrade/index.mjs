// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// tastytrade: net liquidating value, positions and full transaction history via a personal OAuth grant.
// Docs: https://developer.tastytrade.com/ (GET /accounts/{number}/transactions: up to 2,000 a page, page-offset,
// net-value with a Credit/Debit effect = the signed cash effect after fees).
import { minor, plainAmount } from '../../../shared/core/domain.mjs';
import { VERSION } from '../../operations/useragent.mjs';
import { accountValue, costAndGain, details, figure, position, readBefore, valuePoint } from '../lib/broker.mjs';
import { memo } from '../lib/memo.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://api.tastyworks.com';
const AGENT = { 'User-Agent': `olvos/${VERSION}` }; // required, in this form
const PAGE = 2000;
const PAGE_BUDGET = 50;
const MONEY_KINDS = {
  Deposit: 'Deposit',
  Withdrawal: 'Withdrawal',
  Dividend: 'Dividend',
  'Credit Interest': 'Interest',
  'Debit Interest': 'Interest',
  Fee: 'Fee',
  Transfer: 'Transfer',
};
// Whether a trade opened or closed a position, and on which side, as tastytrade's action says. A plain Buy or Sell
// says neither, and stays a plain buy or sale.
const EFFECTS = {
  'Buy to Open': ['Long', 'open'],
  'Sell to Close': ['Long', 'close'],
  'Sell to Open': ['Short', 'open'],
  'Buy to Close': ['Short', 'close'],
};
const DECIMAL = /^\d{1,15}(?:\.\d{1,12})?$/;
/**
 * An option's price per contract: its gross value (before fees) over the contracts traded, so no multiplier is
 * assumed. Null unless the division is exact to twelve places.
 */
function contractPrice(value, quantity) {
  const gross = String(value ?? '').replace(/^-/, '');
  const count = String(quantity ?? '').replace(/^-/, '');
  if (!DECIMAL.test(gross) || !DECIMAL.test(count)) return null;
  const contracts = minor(count, 12);
  // Nothing changed hands: an undocumented close, left unknown rather than read as free.
  if (!contracts || !minor(gross, 12)) return null;
  const scaled = minor(gross, 12) * 10n ** 12n;
  if (scaled % contracts) return null;
  return plainAmount(scaled / contracts, 12);
}
const signed = (value, effect) => {
  const n = Math.abs(Number(value));
  if (!Number.isFinite(n) || effect === 'None') return 0;
  return effect === 'Debit' ? -n : n;
};

/** Every transaction of one account, newest first, as Olvos activities; `complete` when every page was read. */
async function transactions(get, number, { previous }) {
  const known = readBefore(previous);
  // Rows saved before options had their own listing are read once more in full, so they move to it.
  const oldShape = (previous?.activities ?? []).some(a =>
    /Equity Option trades are not share lots/.test(a.corporateAction?.reason ?? ''),
  );
  const previousComplete = Boolean(previous?.coverage?.activityFrom) && !oldShape;
  const activities = [];
  let complete = false;
  let page = 0;
  let total = 1;
  while (page < total && page < PAGE_BUDGET) {
    const result = await get(`/accounts/${number}/transactions?per-page=${PAGE}&page-offset=${page}&sort=Desc`);
    const items = result?.data?.items || [];
    total = Number(result?.pagination?.['total-pages'] ?? (items.length < PAGE ? page + 1 : page + 2));
    let allKnown = items.length > 0;
    for (const t of items) {
      const id = `tasty:${t.id}`;
      if (!known.has(id)) allKnown = false;
      const effect = signed(t['net-value'], t['net-value-effect']);
      const type = t['transaction-type'];
      const sub = t['transaction-sub-type'];
      const action = t.action || '';
      const symbol = t['underlying-symbol'] || t.symbol || null;
      const fees = ['commission', 'clearing-fees', 'regulatory-fees', 'proprietary-index-option-fees'].reduce(
        (sum, field) => sum + Math.abs(Number(t[field]) || 0),
        0,
      );
      let kind = null;
      let extra = {};
      // An option is its own listing, by its own symbol: never lots of the share it is on.
      const instrument = t['instrument-type'];
      const option = instrument === 'Equity Option';
      const listing = option ? (t.symbol ? String(t.symbol) : null) : symbol;
      if (type === 'Trade' && /^Buy|^Sell/.test(action)) {
        kind = action.startsWith('Buy') ? 'TradeOpen' : 'TradeClose';
        const opens = EFFECTS[action];
        const price = option ? contractPrice(t.value, t.quantity) : Number(t.price) > 0 ? String(t.price) : null;
        extra = {
          symbol: listing,
          quantity: plainNumber(Math.abs(Number(t.quantity) || 0)),
          ...(price ? { price } : {}),
          ...(fees > 0 ? { fees: fees.toFixed(2) } : {}),
          ...(opens ? { direction: opens[0], positionEffect: opens[1] } : {}),
          // Futures and other contracts have no lots yet: the ledger treats them as unknown.
          ...(instrument && instrument !== 'Equity' && !option
            ? {
                corporateAction: {
                  type: 'unknown',
                  reason: `tastytrade ${instrument} trades are not share lots of ${symbol}.`,
                },
              }
            : {}),
        };
        if (extra.corporateAction) kind = 'Adjustment';
      } else if (type === 'Money Movement') {
        kind = MONEY_KINDS[sub] ?? (effect ? 'Adjustment' : null);
      } else if (type === 'Receive Deliver') {
        kind = 'Adjustment';
        extra = {
          // An option's expiry or assignment belongs to the option, not to the share's lots.
          symbol: listing,
          corporateAction: {
            type: 'unknown',
            reason: `tastytrade ${sub || 'receive/deliver'} events carry no verified ratio or basis.`,
          },
        };
      } else if (effect) {
        kind = 'Adjustment';
      }
      if (!kind) continue;
      activities.push({
        externalId: id,
        date: new Date(t['executed-at'] || `${t['transaction-date']}T12:00:00Z`).toISOString(),
        kind,
        description: String(t.description || sub || type).slice(0, 200),
        amount: toAmount(effect.toFixed(2), t.currency || 'USD'),
        currency: t.currency || 'USD',
        positionId: t.symbol ? String(t.symbol) : null,
        ...extra,
      });
    }
    page++;
    if (page >= total || (previousComplete && allKnown)) {
      complete = true;
      break;
    }
  }
  activities.sort((a, b) => b.date.localeCompare(a.date));
  return { activities, complete };
}

async function load(ctx) {
  return memo(ctx, 'tastytrade', async () => {
    const http = createHttp({ provider: 'tastytrade', fetchImpl: ctx.fetch });
    const token = await http.json(`${API}/oauth/token`, {
      method: 'POST',
      body: {
        grant_type: 'refresh_token',
        refresh_token: ctx.credentials.refreshToken,
        client_secret: ctx.credentials.clientSecret,
      },
      headers: AGENT,
    });
    if (!token?.access_token) {
      throw new ConnectorError(
        'authentication',
        'tastytrade did not accept the refresh token. Create a new personal grant.',
      );
    }
    const headers = { Authorization: `Bearer ${token.access_token}`, ...AGENT };
    const get = path => http.json(API + path, { headers });
    const items = (await get('/customers/me/accounts'))?.data?.items || [];
    const now = ctx.now().toISOString();
    const accounts = [];
    let positions = [];
    let history = { activities: [], complete: false };
    const warnings = [];
    const unread = [];
    for (const { account } of items) {
      const number = account['account-number'];
      const balance = (await get(`/accounts/${number}/balances`))?.data || {};
      const name = `tastytrade ${account.nickname || number}`;
      const amount = accountValue(balance['net-liquidating-value'], 'USD', name, unread);
      if (amount === null) continue;
      accounts.push({
        externalId: `${number}:USD`,
        name,
        institution: 'tastytrade',
        kind: 'Investments',
        currency: 'USD',
        amount,
        asOf: now,
        cash: balance['cash-balance'],
      });
      if (accounts.length > 1) continue; // holdings and history are the first account's
      try {
        history = await transactions(get, number, { previous: ctx.previous ?? null });
      } catch (error) {
        warnings.push(`Transaction history could not be read completely (${error.message}). Sync again to continue.`);
      }
      positions = ((await get(`/accounts/${number}/positions`))?.data?.items || []).map(p => {
        const multiplier = Number(p.multiplier || 1);
        const quantity = Number(p.quantity);
        const short = p['quantity-direction'] === 'Short';
        return position({
          id: p.symbol,
          // An option is its own listing, as in its trades: never counted with the share it is on.
          symbol: p['instrument-type'] === 'Equity Option' ? p.symbol : p['underlying-symbol'] || p.symbol,
          name: p.symbol,
          quantity,
          ...costAndGain({
            cost: quantity * figure(p['average-open-price']) * multiplier,
            worth: quantity * figure(p['close-price']) * multiplier,
            short,
          }),
          currency: 'USD',
          openedAt: p['created-at'] || now,
          assetClass: p['instrument-type'],
          short,
        });
      });
    }
    if (!accounts.length) throw new ConnectorError('provider', unread[0] ?? 'tastytrade returned no accounts.');
    const first = accounts[0];
    return {
      snapshot: {
        version: 1,
        fetchedAt: now,
        accounts: accounts.map(({ cash: _cash, ...a }) => a),
        warnings: [
          ...unread,
          ...(accounts.length > 1 ? ['Several accounts: holdings and history are shown for the first one.'] : []),
        ],
      },
      details: details(ctx, {
        positions,
        activities: history.activities,
        balances: [valuePoint(ctx, 'USD', first.amount, first.cash)],
        activityFrom:
          history.complete && history.activities.length
            ? [...history.activities.map(a => a.date.slice(0, 10)), ctx.previous?.coverage?.activityFrom]
                .filter(Boolean)
                .sort()[0]
            : (ctx.previous?.coverage?.activityFrom ?? null),
        activityTo: history.complete ? undefined : (ctx.previous?.coverage?.activityTo ?? null),
        warnings: [
          ...(history.complete ? [] : ['Transaction history is being read in parts; sync again to complete it.']),
          ...warnings,
        ],
      }),
    };
  });
}

export default defineConnector({
  id: 'tastytrade',
  version: 1,
  name: 'tastytrade',
  category: 'broker',
  description: 'Stocks, options and futures: net liquidating value, positions and the full transaction history.',
  regions: ['United States'],
  website: 'https://tastytrade.com',
  docs: 'https://developer.tastytrade.com/api-guides/oauth/',
  provides: ['balances', 'positions', 'activity', 'history'],
  reach: { all: true },
  auth: {
    type: 'api-keys',
    steps: [
      'In my.tastytrade.com, open Manage → My Profile → API and create an OAuth application with the “read” scope.',
      'Create a personal grant for it and copy the client secret and refresh token.',
    ],
    fields: [
      { name: 'clientSecret', label: 'Client secret', type: 'secret' },
      { name: 'refreshToken', label: 'Refresh token', type: 'secret' },
    ],
  },
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
