// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca: brokerage account value, positions, daily equity history and cash activity.
// Docs: https://docs.alpaca.markets/reference/getaccount-1
import { accountValue, details, position } from '../lib/broker.mjs';
import { memo } from '../lib/memo.mjs';
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://api.alpaca.markets';
const ACTIVITIES = 100; // the most one page holds
const KINDS = {
  DIV: 'Dividend',
  DIVCGL: 'Dividend',
  DIVCGS: 'Dividend',
  DIVNRA: 'Tax',
  DIVTXEX: 'Dividend',
  CSD: 'Deposit',
  CSW: 'Withdrawal',
  INT: 'Interest',
  FEE: 'Fee',
  JNLC: 'Transfer',
};

/** The list Alpaca answers with; anything else is no answer, never an empty account. */
function listOf(value) {
  if (!Array.isArray(value)) {
    throw new ConnectorError('invalid_response', 'Alpaca returned data Olvos could not read. Nothing was changed.');
  }
  return value;
}

async function load(ctx) {
  return memo(ctx, 'alpaca', async () => {
    const warnings = [];
    /** Extra history: a failed read is said, and what was saved before stands. */
    const extra = async (what, read) => {
      try {
        return await read();
      } catch (error) {
        if (!(error instanceof ConnectorError)) throw error;
        warnings.push(`${what} could not be read this time. ${error.message}`);
        return [];
      }
    };
    const http = createHttp({ provider: 'Alpaca', fetchImpl: ctx.fetch });
    const headers = { 'APCA-API-KEY-ID': ctx.credentials.keyId, 'APCA-API-SECRET-KEY': ctx.credentials.secretKey };
    const get = (path, query) => http.json(API + path, { headers, query });
    const account = await get('/v2/account');
    const currency = account?.currency || 'USD';
    const value = [];
    const amount = accountValue(account?.equity, currency, 'Alpaca', value);
    if (amount === null || !account.account_number) {
      throw new ConnectorError('invalid_response', 'Alpaca returned no account value. Nothing was changed.');
    }
    const now = ctx.now().toISOString();
    const positions = listOf(await get('/v2/positions')).map(p =>
      position({
        id: p.asset_id,
        symbol: p.symbol,
        name: p.symbol,
        quantity: p.qty,
        invested: p.cost_basis,
        pnl: p.unrealized_pl,
        currency,
        openedAt: now,
        assetClass: p.asset_class,
        short: p.side === 'short',
      }),
    );
    const history = await extra('The value history', async () => {
      const { timestamp, equity } =
        (await get('/v2/account/portfolio/history', { period: '1A', timeframe: '1D' })) ?? {};
      listOf(equity);
      return listOf(timestamp).map((t, i) => ({
        date: new Date(t * 1000).toISOString().slice(0, 10),
        total: equity[i],
      }));
    });
    const balances = history
      .filter(p => p.total != null)
      .map(p => ({
        date: p.date,
        accounts: [
          { currency, total: toAmount(Number(p.total).toFixed(2), currency), cash: null, invested: null, pnl: null },
        ],
      }));
    const rows = await extra('Cash activity', async () =>
      listOf(
        await get('/v2/account/activities', { activity_types: Object.keys(KINDS).join(','), page_size: ACTIVITIES }),
      ),
    );
    if (rows.length === ACTIVITIES) warnings.push(`Only the latest ${ACTIVITIES} cash movements were read.`);
    const activities = rows
      .filter(a => KINDS[a.activity_type] && a.net_amount != null)
      .map(a => ({
        externalId: String(a.id),
        date: new Date(a.date).toISOString(),
        kind: KINDS[a.activity_type],
        description: String(a.description || a.symbol || a.activity_type).slice(0, 200),
        amount: toAmount(a.net_amount, currency),
        currency,
        positionId: null,
        ...(a.symbol ? { symbol: String(a.symbol).slice(0, 40) } : {}),
      }));
    return {
      snapshot: {
        version: 1,
        fetchedAt: now,
        accounts: [
          {
            externalId: `${account.account_number}:${currency}`,
            name: 'Alpaca',
            institution: 'Alpaca',
            kind: 'Investments',
            currency,
            amount,
            asOf: now,
          },
        ],
        warnings: value,
      },
      details: details(ctx, {
        positions,
        balances,
        activities,
        warnings,
      }),
    };
  });
}

export default defineConnector({
  id: 'alpaca',
  version: 1,
  name: 'Alpaca',
  category: 'broker',
  description: 'US stocks, ETFs and crypto: account value, positions, a year of daily equity and dividends.',
  regions: ['United States', 'Global'],
  website: 'https://alpaca.markets',
  docs: 'https://docs.alpaca.markets/docs/authentication',
  provides: ['balances', 'positions', 'activity', 'history'],
  reach: { days: 365 },
  auth: {
    type: 'api-keys',
    steps: [
      'In the Alpaca dashboard (live account), open API Keys and generate a key.',
      'Copy the key ID and secret key. Olvos only calls read endpoints.',
    ],
    fields: [
      { name: 'keyId', label: 'API key ID', type: 'secret' },
      { name: 'secretKey', label: 'Secret key', type: 'secret' },
    ],
  },
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
