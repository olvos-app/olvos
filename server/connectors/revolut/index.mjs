// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Revolut trading account: file-only. Revolut's open-banking access covers current accounts, not
// investments, so holdings come from the account statement the app exports (CSV).
import { fromHistory } from '../lib/rebuilt.mjs';
import { defineConnector } from '../sdk.mjs';
import { parseRevolutStatement } from './statement.mjs';

export default defineConnector({
  id: 'revolut',
  version: 1,
  status: 'beta',
  name: 'Revolut (trading)',
  category: 'broker',
  description: 'Stocks and ETFs from your Revolut trading account statement.',
  regions: ['Europe', 'United Kingdom', 'United States'],
  website: 'https://www.revolut.com',
  provides: ['positions', 'trades', 'activity'],
  auth: {
    type: 'none',
    steps: [
      'In the Revolut app, open Invest, then More → Documents → Stocks → Account statement.',
      'Choose Excel/CSV and the whole period since you started investing, then save the file.',
      'Import it here. Later statements can overlap: rows already imported are skipped.',
    ],
  },
  importers: [
    {
      id: 'revolut-trading-statement',
      label: 'Trading account statement',
      deposits: true,
      accepts: ['.csv'],
      help: 'Revolut → Invest → More → Documents → Stocks → Account statement (CSV). Import from your first trade so costs are right.',
      formats: false, // ISO dates and plain numbers: no date/number format to choose
      parse: (file, options) => parseRevolutStatement(file, options),
    },
  ],
  // Positions, closed trades and the account value, rebuilt from every imported row.
  fromHistory,
});
