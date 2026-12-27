// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { altered, fakeApi } from './lib/fake-api.mjs';
export const fields = {
  setupToken: Buffer.from('https://bridge.simplefin.example/simplefin/claim/synthetic-claim-token').toString('base64'),
};
const auth = `Basic ${Buffer.from('synthetic-user:synthetic-pass').toString('base64')}`;
const at = s => Math.floor(Date.parse(s) / 1000);
export const { fetch } = fakeApi(
  {
    'POST bridge.simplefin.example/simplefin/claim/synthetic-claim-token':
      'https://synthetic-user:synthetic-pass@bridge.simplefin.example/simplefin',
    'GET bridge.simplefin.example/simplefin/accounts': {
      errors: [],
      accounts: [
        {
          org: { name: 'Example Credit Union' },
          id: 'ACT-checking',
          name: 'Checking',
          currency: 'USD',
          balance: '2500.25',
          'balance-date': at('2025-01-31T00:00:00Z'),
          transactions: [
            {
              id: 'tx-1',
              posted: at('2025-01-15T12:00:00Z'),
              amount: '-45.10',
              description: 'Grocery store',
              payee: 'Grocery store',
            },
            { id: 'tx-2', posted: at('2025-01-25T12:00:00Z'), amount: '3200.00', description: 'Payroll' },
            { id: 'tx-3', posted: 0, amount: '-9.99', description: 'Pending', pending: true },
          ],
        },
        {
          org: { name: 'Example Card' },
          id: 'ACT-card',
          name: 'Visa',
          currency: 'USD',
          balance: '-640.00',
          'balance-date': at('2025-01-31T00:00:00Z'),
          transactions: [
            { id: 'tx-4', posted: at('2025-01-20T12:00:00Z'), amount: '-60.00', description: 'Restaurant' },
          ],
        },
        {
          id: 'ACT-points',
          name: 'Rewards',
          currency: 'https://points.example',
          balance: '1200',
          'balance-date': at('2025-01-31T00:00:00Z'),
        },
      ],
    },
  },
  (h, u) => (u.pathname.includes('/claim/') ? true : h.Authorization === auth),
);
/** The card paid more than it owed. */
export const cardInCredit = altered(fetch, '"-640.00"', '"50.00"');
