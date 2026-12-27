// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic eToro responses for the connector conformance suite (not real account data).
import { syntheticFetch } from '../fixtures/providers.mjs';

export const fields = { apiKey: 'synthetic-public-key-123', userKey: 'synthetic-user-key-456' };
export const fetch = syntheticFetch;
export const files = {
  'account-statement': {
    fingerprint: 'fixture',
    sheets: [
      {
        name: 'Closed Positions',
        rows: [
          [
            'Position ID',
            'Action',
            'Long / Short',
            'Amount',
            'Units / Contracts',
            'Open Date',
            'Close Date',
            'Leverage',
            'Profit(USD)',
          ],
          [300, 'Buy EXMPL', 'Long', 100, 2, '01/01/2026 12:00:00', '01/06/2026 12:00:00', 1, 25],
        ],
      },
      {
        name: 'Account Activity',
        rows: [
          ['Date', 'Type', 'Details', 'Amount', 'Position ID'],
          ['01/01/2026 10:00:00', 'Deposit', 'Card', 500, '-'],
        ],
      },
    ],
  },
};
