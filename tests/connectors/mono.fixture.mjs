// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = { secretKey: 'test_sk_synthetic00000000', email: 'someone@example.com' };
export const callbackQuery = { code: 'synthetic-code', reference: 'state-123' };
export const { fetch } = fakeApi(
  {
    'POST /v2/accounts/initiate': { status: 'successful', data: { mono_url: 'https://link.mono.co/synthetic' } },
    'POST /v2/accounts/auth': { status: 'successful', data: { id: 'mono-acc-1' } },
    'GET /v2/accounts/mono-acc-1': {
      data: {
        account: {
          name: 'Savings',
          account_number: '0123456789',
          type: 'SAVINGS_ACCOUNT',
          currency: 'NGN',
          balance: 125000050,
          institution: { name: 'Example Bank' },
        },
      },
    },
    'GET /v2/accounts/mono-acc-1/transactions': {
      data: [
        {
          id: 'm-1',
          date: '2025-01-03T09:00:00.000Z',
          amount: 1500000,
          type: 'debit',
          narration: 'POS PURCHASE',
          category: 'shopping',
        },
        { id: 'm-2', date: '2025-01-28T09:00:00.000Z', amount: 45000000, type: 'credit', narration: 'SALARY' },
      ],
      meta: { paging: { next: null } },
    },
  },
  h => h['mono-sec-key'] === fields.secretKey,
);
/** Why a card in credit can't be told apart. */
export const creditSignUnknown = 'Mono’s public documentation gives no sign for a card’s balance.';
