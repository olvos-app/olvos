// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { altered, fakeApi } from './lib/fake-api.mjs';
export const fields = {
  clientId: '0123456789abcdef01234567',
  secret: 'synthetic-plaid-secret-000000',
  countries: 'US, CA',
};
export const callbackQuery = {};
export const { fetch } = fakeApi(
  {
    'POST /link/token/create': {
      link_token: 'link-production-synthetic',
      hosted_link_url: 'https://hosted.plaid.com/link/synthetic',
    },
    'POST /link/token/get': {
      link_sessions: [{ results: { item_add_results: [{ public_token: 'public-production-synthetic' }] } }],
    },
    'POST /item/public_token/exchange': { access_token: 'access-production-synthetic', item_id: 'item-1' },
    'POST /accounts/balance/get': {
      accounts: [
        {
          account_id: 'acc-chk',
          name: 'Plaid Checking',
          mask: '0000',
          type: 'depository',
          balances: { current: 1100.5, available: 1000, iso_currency_code: 'USD' },
        },
        {
          account_id: 'acc-cc',
          name: 'Plaid Credit Card',
          mask: '3333',
          type: 'credit',
          balances: { current: 410, iso_currency_code: 'USD' },
        },
      ],
    },
    'POST /transactions/sync': {
      added: [
        {
          transaction_id: 't-1',
          account_id: 'acc-chk',
          date: '2025-01-10',
          amount: 89.4,
          iso_currency_code: 'USD',
          name: 'SUPERMARKET 123',
          merchant_name: 'Supermarket',
          personal_finance_category: { primary: 'FOOD_AND_DRINK' },
          location: { city: 'Example Town', region: null, country: 'US', lat: 40.7128, lon: -74.006 },
        },
        {
          transaction_id: 't-2',
          account_id: 'acc-chk',
          date: '2025-01-15',
          amount: -2500,
          iso_currency_code: 'USD',
          name: 'PAYROLL',
        },
        {
          transaction_id: 't-3',
          account_id: 'acc-cc',
          date: '2025-01-16',
          amount: 25,
          iso_currency_code: 'USD',
          name: 'Pending coffee',
          pending: true,
        },
      ],
      next_cursor: 'cursor-1',
      has_more: false,
    },
  },
  (h, u, o) => {
    const body = JSON.parse(o.body || '{}');
    return body.client_id === fields.clientId && body.secret === fields.secret;
  },
);
/** The card paid more than it owed. */
export const cardInCredit = altered(fetch, '"current":410', '"current":-50');
