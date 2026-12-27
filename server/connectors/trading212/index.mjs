// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Trading 212: Invest/ISA cash, positions and full history, so value history rebuilds to the first movement.
// Docs: https://docs.trading212.com/ (historical events: 20 requests a minute, pages of up to 50 with nextPagePath).
import {
  accountValue,
  costAndGain,
  details,
  figure,
  position,
  readInParts,
  valuePoint,
  withoutCurrency,
} from '../lib/broker.mjs';
import { memo } from '../lib/memo.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://live.trading212.com/api/v0';

function client(ctx) {
  const http = createHttp({ provider: 'Trading 212', fetchImpl: ctx.fetch });
  const { apiKey, apiSecret } = ctx.credentials;
  // Newer keys come as key + secret (HTTP Basic); older keys are sent as-is.
  const authorization = apiSecret ? `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}` : apiKey;
  return path => http.json(API + path, { headers: { Authorization: authorization } });
}

// History pages come newest first. A page budget keeps a sync inside the 20-a-minute limit; a read cut short resumes
// next sync, since every item read stays in the history archive.
const PAGE_BUDGET = 12;
const PAGE = 50;
const ORDERS = '/equity/history/orders';

/** The address of the next page, as the provider gave it: a path under its own history and nothing else. */
const pagePath = path => (typeof path === 'string' && /^\/api\/v0\/equity\/history\//.test(path) ? path : null);

const TRANSACTION_KINDS = {
  DEPOSIT: 'Deposit',
  WITHDRAW: 'Withdrawal',
  FEE: 'Fee',
  TRANSFER: 'Transfer',
  INTEREST_ON_FREE_CASH: 'Interest',
  LENDING_INTEREST: 'Interest',
};

async function load(ctx) {
  return memo(ctx, 'trading212', async () => {
    const get = client(ctx);
    const info = await get('/equity/account/info');
    const cash = await get('/equity/account/cash');
    const portfolio = await get('/equity/portfolio');
    const currency = info?.currencyCode;
    if (!currency) throw new ConnectorError('invalid_response', 'Trading 212 did not report the account currency.');
    // Each instrument's currency (USD, EUR, GBX…) as listed; its list is limited to a read a minute, so what it said of
    // the holdings before is kept. One it never listed has no currency: the account's may not be its own.
    const listed = await get('/equity/metadata/instruments').catch(() => []);
    const instruments = new Map([
      ...Object.entries(ctx.previous?.coverage?.instruments ?? {}),
      ...(Array.isArray(listed) ? listed : []).map(i => [i.ticker, i]),
    ]);
    const now = ctx.now().toISOString();
    const value = [];
    const amount = accountValue(cash?.total, currency, 'Trading 212', value);
    if (amount === null || !Array.isArray(portfolio)) {
      throw new ConnectorError('invalid_response', 'Trading 212 returned no account value. Nothing was changed.');
    }
    const positions = portfolio.map(p => {
      const meta = instruments.get(p.ticker);
      return position({
        id: p.ticker,
        symbol: meta?.shortName || String(p.ticker).split('_')[0],
        name: meta?.name,
        quantity: p.quantity,
        ...costAndGain({
          cost: p.quantity * figure(p.averagePrice),
          worth: p.quantity * figure(p.currentPrice),
        }),
        currency: meta?.currencyCode,
        openedAt: p.initialFillDate ? new Date(p.initialFillDate).toISOString() : now,
        assetClass: meta?.type || null,
      });
    });
    const heldInstruments = Object.fromEntries(
      portfolio
        .map(p => instruments.get(p.ticker))
        .filter(meta => meta?.currencyCode)
        .map(({ ticker, shortName, name, currencyCode, type }) => [
          ticker,
          { ticker, shortName, name, currencyCode, type },
        ]),
    );
    const activities = [];
    const warnings = withoutCurrency('Trading 212', positions);
    // Earlier syncs' complete reads let this one stop at the first page of known items.
    const previous = ctx.previous ?? null;
    const saved = ctx.savedActivities?.() ?? previous?.activities ?? [];
    const known = new Set(saved.map(a => a.externalId));
    // Per endpoint: the page to go on from, or null once its whole history was read.
    const cursors = { ...previous?.coverage?.cursors };
    const wasComplete = Boolean(previous?.coverage?.activityFrom);
    // A history without a single sale is read once more from the top: it may miss sales sent with a negative quantity.
    const again =
      cursors[ORDERS] !== undefined &&
      !previous?.coverage?.salesRead &&
      saved.some(a => a.kind === 'TradeOpen') &&
      !saved.some(a => a.kind === 'TradeClose');
    if (again) delete cursors[ORDERS];
    let reachedEnd = true;
    const read = async (path, key) => {
      try {
        const read = await readInParts({
          page: async cursor => {
            const data = await get((cursor ?? `${path}?limit=${PAGE}`).replace(/^\/api\/v0/, ''));
            const rows = (Array.isArray(data?.items) ? data.items : []).map(row =>
              Object.assign(row, { key: key(row) }),
            );
            return { rows, next: pagePath(data?.nextPagePath) };
          },
          isSaved: row => known.has(row.key),
          resume: pagePath(cursors[path]),
          complete: (wasComplete || cursors[path] === null) && !(again && path === ORDERS),
          budget: { left: PAGE_BUDGET },
        });
        if (read.next !== undefined) cursors[path] = read.next;
        if (read.next !== null) reachedEnd = false;
        if (read.error) throw Object.assign(read.error, { items: read.items });
        return read.items;
      } catch (error) {
        // A rate limit or outage leaves the window unknown for this sync; what was saved before still stands.
        reachedEnd = false;
        warnings.push(`History could not be read completely (${error.message}). Sync again in a minute to continue.`);
        return error.items ?? [];
      }
    };
    for (const d of await read(
      '/equity/history/dividends',
      d => `dividend:${d.reference || `${d.ticker}:${d.paidOn}`}`,
    )) {
      activities.push({
        externalId: d.key,
        date: new Date(d.paidOn).toISOString(),
        kind: String(d.type || '').includes('INTEREST') ? 'Interest' : 'Dividend',
        description: `${d.ticker} ${String(d.type || 'dividend')
          .toLowerCase()
          .replaceAll('_', ' ')}`,
        amount: toAmount(d.amount, currency),
        currency: d.currency || currency,
        positionId: d.ticker ? String(d.ticker) : null,
        symbol: instruments.get(d.ticker)?.shortName || String(d.ticker || '').split('_')[0] || null,
      });
    }
    for (const t of await read('/equity/history/transactions', t => `transaction:${t.reference}`)) {
      const kind = TRANSACTION_KINDS[t.type];
      if (!kind) continue;
      activities.push({
        externalId: t.key,
        date: new Date(t.dateTime).toISOString(),
        kind,
        description: String(t.type).toLowerCase().replaceAll('_', ' '),
        // The provider signs movements: money in positive, money out negative.
        amount: toAmount(t.amount, t.currency || currency),
        currency: t.currency || currency,
        positionId: null,
      });
    }
    // Each fill is one trade, cash being the net wallet impact; corporate-action fills are unknown adjustments.
    for (const row of await read(ORDERS, r => `order:${r.order?.id}:${r.fill?.id ?? 'none'}`)) {
      const order = row.order || {};
      const fill = row.fill;
      // Trading 212 orders a sale with a negative quantity; whether its fill is signed too isn't documented.
      const signed = Number(fill?.quantity);
      if (!signed) continue;
      const meta = instruments.get(order.ticker);
      const symbol = meta?.shortName || String(order.ticker || '').split('_')[0] || null;
      const impact = fill.walletImpact || {};
      const walletCurrency = impact.currency || currency;
      const magnitude = Math.abs(Number(impact.netValue));
      const trade = fill.type === 'TRADE';
      const buy = order.side ? order.side === 'BUY' : signed > 0 && !(Number(order.quantity) < 0);
      const taxes = (impact.taxes || []).reduce((sum, tax) => sum + (Number(tax.quantity) || 0), 0);
      // The fill's price is in the instrument's currency (pence for a London ETF, dollars for a US share): it is the
      // wallet's own price only when the two match. Otherwise the wallet's side of the trade gives it, before its taxes.
      const units = Math.abs(signed);
      const principal = buy ? magnitude - taxes : magnitude + taxes;
      const price =
        meta?.currencyCode === walletCurrency && Number(fill.price) > 0
          ? String(fill.price)
          : Number.isFinite(principal) && principal > 0 && units > 0
            ? plainNumber((principal / units).toFixed(10))
            : null;
      activities.push({
        externalId: row.key,
        date: new Date(fill.filledAt || order.createdAt).toISOString(),
        kind: trade ? (buy ? 'TradeOpen' : 'TradeClose') : 'Adjustment',
        description: `${buy ? 'Bought' : 'Sold'} ${plainNumber(units)} ${symbol ?? order.ticker}${trade ? '' : ` (${String(fill.type).toLowerCase().replaceAll('_', ' ')})`}`,
        amount: Number.isFinite(magnitude)
          ? toAmount((buy ? -magnitude : magnitude).toFixed(2), walletCurrency)
          : toAmount('0.00', walletCurrency),
        currency: walletCurrency,
        positionId: order.ticker ? String(order.ticker) : null,
        symbol,
        quantity: plainNumber(units),
        ...(price ? { price } : {}),
        ...(taxes > 0 ? { fees: toAmount(taxes.toFixed(2), walletCurrency) } : {}),
        ...(trade
          ? {}
          : {
              corporateAction: {
                type: 'unknown',
                reason: `Trading 212 reports a ${String(fill.type).toLowerCase().replaceAll('_', ' ')} fill without a verified ratio or basis.`,
              },
            }),
      });
    }
    activities.sort((a, b) => b.date.localeCompare(a.date));
    // Complete from the earliest movement read, once every endpoint has been read to its end at least once.
    const earliest =
      [...[...activities, ...saved].map(a => a.date.slice(0, 10)), previous?.coverage?.activityFrom]
        .filter(Boolean)
        .sort()[0] ?? null;
    const activityFrom = reachedEnd && earliest ? earliest : null;
    if (!activityFrom) warnings.push('History is being read in parts; sync again in a minute to complete it.');
    return {
      snapshot: {
        version: 1,
        fetchedAt: now,
        accounts: [
          {
            externalId: `${info.id}:${currency}`,
            name: 'Trading 212',
            institution: 'Trading 212',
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
        activities: activities.map(({ key: _key, ...activity }) => activity),
        balances: [valuePoint(ctx, currency, cash.total, cash.free)],
        activityFrom,
        coverage: { cursors, salesRead: cursors[ORDERS] !== undefined, instruments: heldInstruments },
        warnings,
      }),
    };
  });
}

export default defineConnector({
  id: 'trading212',
  version: 1,
  name: 'Trading 212',
  category: 'broker',
  description:
    'Invest and Stocks ISA accounts: cash, positions, and the history of orders, dividends and cash movements.',
  regions: ['Europe', 'United Kingdom'],
  website: 'https://www.trading212.com',
  docs: 'https://helpcentre.trading212.com/hc/en-us/articles/14584770928157-Trading-212-API-key',
  provides: ['balances', 'positions', 'activity', 'history'],
  reach: { all: true },
  auth: {
    type: 'api-keys',
    steps: [
      'In the Trading 212 app, open Settings → API (Beta) and generate a key for your Invest or ISA account.',
      'Allow only the read permissions (account data, portfolio, history). Never enable order placement.',
      'Copy the API key (and the secret, if shown).',
    ],
    fields: [
      { name: 'apiKey', label: 'API key', type: 'secret' },
      { name: 'apiSecret', label: 'API secret', type: 'secret', optional: true },
    ],
  },
  read: async ctx => (await load(ctx)).snapshot,
  details: async ctx => (await load(ctx)).details,
});
