// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { generateKeyPairSync, verify } from 'node:crypto';

import { fakeApi, pub } from './lib/fake-api.mjs';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const fields = {
  keyName: 'organizations/synthetic/apiKeys/synthetic-key',
  privateKey: privateKey.export({ type: 'sec1', format: 'pem' }),
};
export const { fetch } = fakeApi(
  {
    'GET /api/v3/brokerage/accounts': {
      accounts: [
        { uuid: 'w-btc', currency: 'BTC', available_balance: { value: '0.25' }, hold: { value: '0' } },
        { uuid: 'w-usdc', currency: 'USDC', available_balance: { value: '50' }, hold: { value: '0' } },
        { uuid: 'w-usd', currency: 'USD', available_balance: { value: '0' }, hold: { value: '0' } },
      ],
      has_next: false,
    },
    // Each wallet's transactions, newest first; the BTC wallet needs two pages.
    'GET /v2/accounts/w-btc/transactions': u =>
      u.searchParams.get('starting_after') === 'tx-2'
        ? {
            data: [
              {
                id: 'tx-3',
                type: 'receive',
                status: 'completed',
                amount: { amount: '0.05000000', currency: 'BTC' },
                native_amount: { amount: '2000.00', currency: 'USD' },
                created_at: '2025-01-05T10:00:00Z',
              },
            ],
            pagination: { next_uri: null },
          }
        : {
            data: [
              {
                id: 'tx-1',
                type: 'advanced_trade_fill',
                status: 'completed',
                amount: { amount: '0.20000000', currency: 'BTC' },
                native_amount: { amount: '12000.00', currency: 'USD' },
                created_at: '2025-06-01T10:00:00Z',
                advanced_trade_fill: {
                  fill_price: '60000',
                  product_id: 'BTC-USD',
                  order_side: 'BUY',
                  commission: '12.00',
                },
              },
              {
                id: 'tx-2',
                type: 'send',
                status: 'pending',
                amount: { amount: '-0.01000000', currency: 'BTC' },
                native_amount: { amount: '-600.00', currency: 'USD' },
                created_at: '2025-05-01T10:00:00Z',
              },
            ],
            pagination: { next_uri: '/v2/accounts/w-btc/transactions?starting_after=tx-2' },
          },
    // The other leg of a BTC-USDC fill carries the product's price, which isn't the USDC's.
    'GET /v2/accounts/w-usdc/transactions': {
      data: [
        {
          id: 'tx-6',
          type: 'advanced_trade_fill',
          status: 'completed',
          amount: { amount: '-6000.00', currency: 'USDC' },
          native_amount: { amount: '-6000.00', currency: 'USD' },
          created_at: '2025-01-04T10:00:00Z',
          advanced_trade_fill: { fill_price: '60000', product_id: 'BTC-USDC', order_side: 'BUY', commission: '6.00' },
        },
      ],
      pagination: { next_uri: null },
    },
    'GET /v2/accounts/w-usd/transactions': {
      data: [
        {
          id: 'tx-4',
          type: 'advanced_trade_fill',
          status: 'completed',
          amount: { amount: '-12012.00', currency: 'USD' },
          native_amount: { amount: '-12012.00', currency: 'USD' },
          created_at: '2025-06-01T10:00:00Z',
        },
        {
          id: 'tx-5',
          type: 'fiat_deposit',
          status: 'completed',
          amount: { amount: '12012.00', currency: 'USD' },
          native_amount: { amount: '12012.00', currency: 'USD' },
          created_at: '2025-05-20T10:00:00Z',
        },
      ],
      pagination: { next_uri: null },
    },
    'GET /v2/exchange-rates': pub({ data: { currency: 'USD', rates: { BTC: '0.00001666667', ETH: '0.0003333' } } }),
  },
  (h, u) => {
    const [header, claims, signature] = String(h.Authorization)
      .replace(/^Bearer /, '')
      .split('.');
    if (!signature) return false;
    const read = part => JSON.parse(Buffer.from(part, 'base64url').toString());
    const { sub, iss, nbf, exp, uri } = read(claims);
    return (
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url'),
      ) &&
      read(header).kid === fields.keyName &&
      sub === fields.keyName &&
      iss === 'cdp' &&
      exp > nbf &&
      uri === `GET ${u.host}${u.pathname}`
    );
  },
);
/** Where its prices come from. */
export const prices = /\/exchange-rates$/;
