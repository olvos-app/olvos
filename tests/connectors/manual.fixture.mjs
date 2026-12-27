// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic holdings list for the connector conformance suite (made-up assets, not real holdings).
export const fields = {};
export const files = {
  'manual-holdings-list': {
    fingerprint: 'fixture',
    sheets: [
      {
        name: 'CSV',
        rows: [
          ['symbol', 'quantity', 'price', 'date', 'name'],
          ['EXON.DE', '10', '130', '2026-01-03', 'Example Overnight Rate ETF'],
          ['SMPL', '4', '20', '2026-02-01', 'Sample Shares'],
        ],
      },
    ],
  },
};
