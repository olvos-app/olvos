// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import { altered, fakeApi } from './lib/fake-api.mjs';
export const fields = { apiKey: 'c3ludGhldGljLWJhc2lxLWFwaS1rZXk=', email: 'someone@example.com' };
export const callbackQuery = { state: 'state-123', jobId: 'job-1' };
export const { fetch } = fakeApi(
  {
    'POST /token': (u, o) => ({
      access_token:
        new URLSearchParams(o.body).get('scope') === 'SERVER_ACCESS'
          ? 'synthetic-server-token'
          : 'synthetic-client-token',
      expires_in: 3600,
    }),
    'POST /users': { id: 'user-0001' },
    'GET /users/user-0001/accounts': {
      data: [
        {
          id: 'ba-1',
          name: 'Everyday',
          accountNo: '062000123456',
          balance: '3200.40',
          currency: 'AUD',
          class: { type: 'transaction' },
          institution: { shortName: 'Example Bank' },
        },
        {
          id: 'ba-2',
          name: 'Platinum Card',
          accountNo: '4000000000001234',
          balance: '-950.00',
          currency: 'AUD',
          class: { type: 'credit-card' },
          institution: { shortName: 'Example Bank' },
        },
      ],
    },
    'GET /users/user-0001/transactions': {
      data: [
        {
          id: 'bt-1',
          account: 'ba-1',
          status: 'posted',
          postDate: '2025-01-09T00:00:00Z',
          amount: '-80.00',
          description: 'SAMPLE GROCER',
          subClass: { title: 'Supermarkets' },
          direction: 'debit',
          class: 'payment',
          enrich: {
            merchant: { id: 'm-1', businessName: 'Example Grocer' },
            location: {
              country: 'Australia',
              suburb: 'Example Suburb',
              geometry: { lat: '-33.8688', lng: '151.2093' },
            },
          },
        },
        {
          id: 'bt-2',
          account: 'ba-2',
          status: 'posted',
          postDate: '2025-01-11T00:00:00Z',
          amount: '-40.00',
          description: 'CAFE',
        },
        {
          id: 'bt-3',
          account: 'ba-1',
          status: 'pending',
          postDate: '2025-01-12T00:00:00Z',
          amount: '-10.00',
          description: 'PENDING',
        },
      ],
      // A next page on another host: never followed, so the token never leaves Basiq.
      links: { next: 'https://elsewhere.example/users/user-0001/transactions?page=2' },
    },
  },
  (h, u) =>
    u.pathname === '/token'
      ? h.Authorization === `Basic ${fields.apiKey}`
      : h.Authorization === 'Bearer synthetic-server-token',
);
/** The card paid more than it owed. */
export const cardInCredit = altered(fetch, '"-950.00"', '"50.00"');
