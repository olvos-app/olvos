// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic Revolut trading statement for the connector conformance suite (not real account data).
export const fields = {};
export const files = {
  'revolut-trading-statement': {
    fingerprint: 'fixture',
    sheets: [
      {
        name: 'CSV',
        rows: [
          ['Date', 'Ticker', 'Type', 'Quantity', 'Price per share', 'Total Amount', 'Currency', 'FX Rate'],
          ['2026-01-02T09:00:00.000Z', '', 'CASH TOP-UP', '', '', 'USD 1,000', 'USD', '1.10'],
          ['2026-01-03T14:30:00.000Z', 'EXMPL', 'BUY - MARKET', '4', 'USD 100', 'USD 400', 'USD', '1.10'],
          ['2026-02-01T10:00:00.000Z', 'EXMPL', 'DIVIDEND', '', '', 'USD 2.50', 'USD', '1.10'],
        ],
      },
    ],
  },
};
