// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { altered, fakeApi } from './lib/fake-api.mjs';
export const fields = { secretId: 'synthetic-belvo-id', secretPassword: 'synthetic-belvo-password' };
export const callbackQuery = { link: 'link-0001', institution: 'example_mx_retail' };
const auth = `Basic ${Buffer.from(`${fields.secretId}:${fields.secretPassword}`).toString('base64')}`;
export const { fetch } = fakeApi(
  {
    'POST /api/token/': { access: 'synthetic-widget-token', refresh: 'x' },
    'GET /api/accounts/': {
      results: [
        {
          id: 'acc-mx-1',
          name: 'Cuenta Nómina',
          number: '0123456789',
          category: 'CHECKING_ACCOUNT',
          currency: 'MXN',
          balance: { current: 25400.5 },
          institution: { name: 'Banco Ejemplo' },
        },
        {
          id: 'acc-mx-2',
          name: 'Tarjeta Oro',
          number: '4000123412341234',
          category: 'CREDIT_CARD',
          currency: 'MXN',
          balance: { current: 3800 },
          institution: { name: 'Banco Ejemplo' },
        },
      ],
    },
    'GET /api/transactions/': {
      results: [
        {
          id: 'bt-1',
          account: { id: 'acc-mx-1' },
          value_date: '2025-01-05',
          amount: 18000,
          currency: 'MXN',
          type: 'INFLOW',
          description: 'NOMINA',
          status: 'PROCESSED',
        },
        {
          id: 'bt-2',
          account: { id: 'acc-mx-1' },
          value_date: '2025-01-07',
          amount: 650.25,
          currency: 'MXN',
          type: 'OUTFLOW',
          description: 'SUPERMERCADO',
          category: 'Groceries',
          status: 'PROCESSED',
        },
        {
          id: 'bt-3',
          account: { id: 'acc-mx-2' },
          value_date: '2025-01-08',
          amount: 120,
          currency: 'MXN',
          type: 'OUTFLOW',
          description: 'CAFE',
          status: 'PENDING',
        },
      ],
    },
  },
  h => h.Authorization === auth,
);
/** The card paid more than it owed. */
export const cardInCredit = altered(fetch, '"current":3800', '"current":-50');
