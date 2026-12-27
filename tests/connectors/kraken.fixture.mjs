// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { digest, fakeApi, mac, pub } from './lib/fake-api.mjs';
export const fields = {
  apiKey: 'synthetic-kraken-key-123456',
  apiSecret: Buffer.from('synthetic-kraken-secret').toString('base64'),
};
export const { fetch } = fakeApi(
  {
    'POST /0/private/BalanceEx': {
      error: [],
      result: {
        XXBT: { balance: '0.3', hold_trade: '0' },
        'ETH.S': { balance: '1.5' },
        'DOT28.S': { balance: '10' },
        XTZ: { balance: '100' },
        ZUSD: { balance: '200' },
      },
    },
    'GET /0/public/Ticker': pub({
      error: [],
      result: {
        XXBTZUSD: { c: ['60000', '1'] },
        XETHZUSD: { c: ['3000', '1'] },
        DOTUSD: { c: ['5', '1'] },
        XTZUSD: { c: ['1', '1'] },
      },
    }),
    // The ledger, newest first, two pages over the cursor: a staking reward, a BTC buy against USD (two legs with
    // one refid), a BTC transfer in and a USD deposit; each entry carries the asset balance after it.
    'POST /0/private/Ledgers': (u, o) =>
      /cursor=next-1/.test(String(o.body))
        ? {
            error: [],
            result: {
              ledger: {
                L4: {
                  refid: 'R2',
                  time: 1761600000,
                  type: 'deposit',
                  subtype: '',
                  aclass: 'currency',
                  asset: 'XXBT',
                  amount: '0.1000',
                  fee: '0.0000',
                  balance: '0.1000',
                },
                L5: {
                  refid: 'R1',
                  time: 1761500000,
                  type: 'deposit',
                  subtype: '',
                  aclass: 'currency',
                  asset: 'ZUSD',
                  amount: '12200.0000',
                  fee: '0.0000',
                  balance: '12200.0000',
                },
              },
              count: 5,
              cursor: {},
            },
          }
        : {
            error: [],
            result: {
              ledger: {
                L1: {
                  refid: 'R4',
                  time: 1761800000,
                  type: 'staking',
                  subtype: '',
                  aclass: 'currency',
                  asset: 'ETH.S',
                  amount: '0.0100',
                  fee: '0.0000',
                  balance: '1.5100',
                },
                L2: {
                  refid: 'R3',
                  time: 1761700000,
                  type: 'trade',
                  subtype: '',
                  aclass: 'currency',
                  asset: 'XXBT',
                  amount: '0.2000',
                  fee: '0.0000',
                  balance: '0.3000',
                },
                L3: {
                  refid: 'R3',
                  time: 1761700000,
                  type: 'trade',
                  subtype: '',
                  aclass: 'currency',
                  asset: 'ZUSD',
                  amount: '-12000.0000',
                  fee: '12.0000',
                  balance: '188.0000',
                },
              },
              count: 5,
              cursor: { next: 'next-1' },
            },
          },
  },
  (h, u, o) => {
    const form = String(o.body);
    const signed = Buffer.concat([
      Buffer.from(u.pathname),
      digest('sha256', new URLSearchParams(form).get('nonce') + form),
    ]);
    return (
      h['API-Key'] === fields.apiKey &&
      h['API-Sign'] === mac('sha512', Buffer.from(fields.apiSecret, 'base64'), signed, 'base64')
    );
  },
);
/** Where its prices come from. */
export const prices = /\/Ticker$/;
/** Errors it sends with HTTP 200. */
export const errors = [{ error: ['EAPI:Invalid key'] }, { error: ['EAPI:Rate limit exceeded'] }];
