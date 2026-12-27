// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { fakeApi } from './lib/fake-api.mjs';
export const fields = {
  customerAppId: 'synthetic-app-id',
  clientId: 'synthetic-client-id',
  clientSecret: 'synthetic-finverse-secret',
};
export const callbackQuery = { code: 'synthetic-code', state: 'state-123' };
export const { fetch } = fakeApi(
  {
    'POST /auth/customer/token': { access_token: 'synthetic-customer-token' },
    'POST /link/token': { link_url: 'https://link.prod.finverse.net/synthetic' },
    'POST /auth/token': { access_token: 'synthetic-login-token', refresh_token: 'synthetic-refresh' },
    'POST /auth/token/refresh': { access_token: 'synthetic-login-token', refresh_token: 'synthetic-refresh' },
    'GET /accounts': {
      accounts: [
        {
          account_id: 'fa-1',
          account_name: 'Savings',
          institution_name: 'Example Bank HK',
          account_type: { type: 'DEPOSIT' },
          balance: { value: 80000, currency: 'HKD' },
        },
        {
          account_id: 'fa-2',
          account_name: 'Visa Signature',
          institution_name: 'Example Bank HK',
          account_type: { type: 'CREDIT_CARD' },
          balance: { value: -2400, currency: 'HKD' },
        },
      ],
    },
    'GET /transactions': {
      transactions: [
        {
          transaction_id: 'ft-1',
          account_id: 'fa-1',
          posted_date: '2025-01-06',
          amount: { value: -320.5, currency: 'HKD' },
          description: 'SAMPLE MARKET',
          status: 'POSTED',
        },
        {
          transaction_id: 'ft-2',
          account_id: 'fa-2',
          posted_date: '2025-01-07',
          amount: { value: -88, currency: 'HKD' },
          description: 'SAMPLE METRO',
        },
      ],
    },
  },
  (h, u) =>
    u.pathname === '/auth/customer/token' || u.pathname === '/auth/token/refresh'
      ? true
      : u.pathname === '/accounts' || u.pathname === '/transactions'
        ? h.Authorization === 'Bearer synthetic-login-token'
        : h.Authorization === 'Bearer synthetic-customer-token',
);
/** Why a card in credit can't be told apart. */
export const creditSignUnknown =
  'Finverse’s documentation is not public, so the sign of a card’s balance is not known.';
