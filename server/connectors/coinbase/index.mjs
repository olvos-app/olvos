// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Coinbase: balances and every wallet’s transactions, with a read-only CDP key that signs a short-lived JWT.
// Docs: https://docs.cdp.coinbase.com/coinbase-app
import { createPrivateKey, randomBytes, sign } from 'node:crypto';

import { readInParts } from '../lib/broker.mjs';
import { defineExchange, dollarPriced, listOf, pricesOf, qty, readOnlyStep, valueWith } from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { signingKey } from '../lib/signingkey.mjs';
import { ConnectorError } from '../sdk.mjs';

const HOST = 'api.coinbase.com';
const b64url = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

const badKey = () => new ConnectorError('credentials', 'The Coinbase private key is not in a recognised format.');
function privateKey(secret) {
  const text = secret.replace(/\\n/g, '\n').trim();
  if (text.includes('BEGIN')) {
    try {
      return { key: signingKey(text, 'ec'), alg: 'ES256' };
    } catch {
      throw badKey();
    }
  }
  // Ed25519 keys are given as base64 of the 32-byte seed (+ 32-byte public key).
  const raw = Buffer.from(text, 'base64');
  if (raw.length !== 64 && raw.length !== 32) throw badKey();
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), raw.subarray(0, 32)]);
  return { key: createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }), alg: 'EdDSA' };
}

export function coinbaseJwt({ keyName, privateKey: secret }, method, path, now = new Date()) {
  const { key, alg } = privateKey(secret);
  const iat = Math.floor(now.getTime() / 1000);
  const unsigned = `${b64url({ alg, kid: keyName, nonce: randomBytes(16).toString('hex'), typ: 'JWT' })}.${b64url({ sub: keyName, iss: 'cdp', nbf: iat, exp: iat + 120, uri: `${method} ${HOST}${path}` })}`;
  const signature =
    alg === 'ES256'
      ? sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' })
      : sign(null, Buffer.from(unsigned), key);
  return `${unsigned}.${signature.toString('base64url')}`;
}

const CASH = new Set(['USD']);
const PAGE = 100;
const PAGE_BUDGET = 60; // pages per sync across all wallets
const REWARDS = /^(earn_payout|incentives_rewards_payout|staking_reward|retail_simple_dust|subscription_rebate)$/;
const TRADES = /^(buy|sell|trade|advanced_trade_fill)$/;
const MOVES =
  /^(send|receive|transfer|staking_transfer|unstaking_transfer|intx_deposit|intx_withdrawal|vault_withdrawal|wrap_asset|unwrap_asset)$/;

/** One wallet's transactions as activities: USD wallets give cash movements, other wallets quantity changes. */
export function walletActivities(asset, rows) {
  const out = [];
  for (const t of rows) {
    if (t.status && t.status !== 'completed') continue;
    const amount = Number(t.amount?.amount);
    if (!Number.isFinite(amount) || !t.created_at) continue;
    const type = String(t.type || 'tx');
    const base = {
      externalId: `coinbase:${t.id}`,
      date: new Date(t.created_at).toISOString(),
      currency: 'USD',
      positionId: asset,
    };
    if (CASH.has(asset)) {
      // The USD wallet: every movement is a cash effect; trades funded from it are the cash leg of a trade.
      const kind =
        type === 'fiat_deposit'
          ? 'Deposit'
          : type === 'fiat_withdrawal'
            ? 'Withdrawal'
            : TRADES.test(type)
              ? amount < 0
                ? 'TradeOpen'
                : 'TradeClose'
              : MOVES.test(type)
                ? 'Transfer'
                : REWARDS.test(type)
                  ? 'Interest'
                  : 'Adjustment';
      out.push({
        ...base,
        kind,
        description: `${type.replaceAll('_', ' ')} USD`.slice(0, 200),
        amount: amount.toFixed(2),
      });
      continue;
    }
    const quantity = Math.abs(amount);
    if (!quantity) continue;
    if (TRADES.test(type)) {
      const fee = Number(t.advanced_trade_fill?.commission);
      // The fill's price and fee are for the product's own coin: its other leg, a USDC wallet's, takes neither.
      const inDollars = dollarPriced(asset, t.advanced_trade_fill?.product_id);
      out.push({
        ...base,
        kind: amount > 0 ? 'TradeOpen' : 'TradeClose',
        description: `${amount > 0 ? 'Bought' : 'Sold'} ${quantity} ${asset}${type === 'trade' ? ' (trade)' : ''}`,
        // Cash is counted in the USD wallet's own movements, so the crypto leg carries none.
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(quantity),
        ...(inDollars && Number(t.advanced_trade_fill?.fill_price) > 0
          ? { price: String(t.advanced_trade_fill.fill_price) }
          : {}),
        ...(inDollars && Number.isFinite(fee) && fee > 0 ? { fees: fee.toFixed(2) } : {}),
      });
    } else if (MOVES.test(type)) {
      out.push({
        ...base,
        kind: 'Transfer',
        description: `${type.replaceAll('_', ' ')} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(amount),
      });
    } else if (REWARDS.test(type) && amount > 0) {
      out.push({
        ...base,
        kind: 'TradeOpen',
        description: `${type.replaceAll('_', ' ')} ${asset}`,
        amount: '0.00',
        symbol: asset,
        quantity: plainNumber(quantity),
      });
    } else {
      out.push({
        ...base,
        kind: 'Adjustment',
        description: `${type.replaceAll('_', ' ')} ${asset}`,
        amount: '0.00',
        symbol: asset,
        corporateAction: {
          type: 'unknown',
          reason: `Coinbase ${type.replaceAll('_', ' ')} entries carry no verified basis.`,
        },
      });
    }
  }
  return out;
}

export default defineExchange({
  reach: { all: true },
  activity: true,
  id: 'coinbase',
  name: 'Coinbase',
  description:
    'Balances of every asset in your Coinbase account at Coinbase exchange rates, with each wallet’s transactions for value history.',
  website: 'https://www.coinbase.com',
  docs: 'https://docs.cdp.coinbase.com/coinbase-app/authentication-authorization/api-key-authentication',
  steps: [
    'Open the Coinbase Developer Platform (portal.cdp.coinbase.com) → API keys and create a Secret API key.',
    `${readOnlyStep} (permission “View”).`,
    'Copy the key name (organizations/…/apiKeys/…) and the private key.',
  ],
  fields: [
    { name: 'keyName', label: 'API key name', type: 'text', placeholder: 'organizations/…/apiKeys/…' },
    { name: 'privateKey', label: 'Private key', type: 'textarea' },
  ],
  validate(input) {
    const keyName = String(input?.keyName ?? '').trim();
    const secret = String(input?.privateKey ?? '').trim();
    if (!keyName || !secret) {
      throw new ConnectorError('credentials', 'Enter the Coinbase API key name and private key.');
    }
    privateKey(secret);
    return { keyName, privateKey: secret };
  },
  async holdings(ctx, http) {
    const rows = [];
    const wallets = [];
    let cursor = '';
    const get = (path, query) =>
      http.json(`https://${HOST}${path}`, {
        query,
        headers: { Authorization: `Bearer ${coinbaseJwt(ctx.credentials, 'GET', path, ctx.now())}` },
      });
    for (let page = 0; page < 20; page++) {
      const data = await get('/api/v3/brokerage/accounts', { limit: 250, cursor: cursor || undefined });
      for (const a of listOf(data?.accounts, 'Coinbase')) {
        rows.push({ asset: a.currency, amount: qty(a.available_balance?.value) + qty(a.hold?.value) });
        if (a.uuid) wallets.push({ uuid: a.uuid, asset: a.currency });
      }
      if (!data.has_next || !data.cursor) break;
      cursor = data.cursor;
    }
    // Every wallet's transactions, newest first; a sync that cannot finish them all leaves the window unknown.
    const previous = ctx.previous ?? null;
    const known = new Set((ctx.savedActivities?.() ?? previous?.activities ?? []).map(a => a.externalId));
    // Per wallet: the entry to go on after, or null once its whole history was read.
    const cursors = { ...previous?.coverage?.cursors };
    const budget = { left: PAGE_BUDGET };
    const activities = [];
    const warnings = [];
    let complete = true;
    for (const wallet of wallets) {
      let finished = false;
      try {
        const read = await readInParts({
          page: async after => {
            const path = `/v2/accounts/${wallet.uuid}/transactions`;
            const data = await get(path, { limit: PAGE, starting_after: after || undefined });
            const rows = listOf(data?.data, 'Coinbase');
            return { rows, next: data?.pagination?.next_uri && rows.length ? rows.at(-1).id : null };
          },
          isSaved: t => known.has(`coinbase:${t.id}`),
          resume: cursors[wallet.uuid],
          complete: Boolean(previous?.coverage?.activityFrom) || cursors[wallet.uuid] === null,
          budget,
        });
        activities.push(...walletActivities(wallet.asset, read.items));
        // A wallet the budget didn't get to at all keeps where it was.
        if (read.next !== undefined) cursors[wallet.uuid] = read.next;
        finished = read.next === null && !read.error && !read.unread;
        if (read.error) throw read.error;
      } catch (error) {
        warnings.push(
          `Transactions of the ${wallet.asset} wallet could not be read (${error.message}) Sync again to continue.`,
        );
      }
      if (!finished) complete = false;
    }
    activities.sort((a, b) => b.date.localeCompare(a.date));
    const activityFrom =
      complete && activities.length
        ? [...activities.map(a => a.date.slice(0, 10)), previous?.coverage?.activityFrom].filter(Boolean).sort()[0]
        : (previous?.coverage?.activityFrom ?? null);
    if (!complete) warnings.push('Wallet transactions are being read in parts; sync again to complete them.');
    // Public rates: units of each currency per 1 USD.
    const answer = await http.json('https://api.coinbase.com/v2/exchange-rates', { query: { currency: 'USD' } });
    const prices = pricesOf(
      Object.entries(answer?.data?.rates ?? {}).map(([asset, rate]) => [asset, 1 / Number(rate)]),
      'Coinbase',
    );
    const cash = rows.filter(r => CASH.has(r.asset)).reduce((s, r) => s + r.amount, 0);
    return {
      holdings: rows.filter(r => r.amount > 0).map(r => ({ ...r, usd: valueWith(prices, r.asset, r.amount) })),
      cash,
      activities,
      activityFrom,
      activityTo: complete ? undefined : (previous?.coverage?.activityTo ?? null),
      coverage: { cursors },
      warnings: [
        'Trades are valued from the USD wallet’s own movements; crypto-to-crypto trades and transfers carry no cash effect and no known cost.',
        ...warnings,
      ],
    };
  },
});
