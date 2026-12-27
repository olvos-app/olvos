// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro: read-only API keys → portfolio value, positions, closed trades and daily value history.
// Statements (XLSX) add older trades and cash activity the API does not return.
import { ConnectorError, defineConnector } from '../sdk.mjs';
import { getEtoro } from './api.mjs';
import { readEtoroDetails } from './details.mjs';
import { normalizeEtoro } from './snapshot.mjs';
import { parseStatementSheets } from './statement.mjs';

export default defineConnector({
  id: 'etoro',
  version: 1,
  status: 'stable', // verified with a real account
  name: 'eToro',
  category: 'broker',
  description: 'Stocks, ETFs, crypto and copy-trading portfolios.',
  regions: ['Global'],
  website: 'https://www.etoro.com',
  docs: 'https://api-portal.etoro.com/core/getting-started/authentication',
  provides: ['balances', 'positions', 'trades', 'activity', 'history'],
  reach: { days: 364 },
  // Its API gives copy totals and trades but no dated deposits; the account statement has them.
  datesDeposits: false,
  pairedTrades: true,
  auth: {
    type: 'api-keys',
    steps: [
      'In eToro, open Settings → Trading → API Key Management.',
      'Create a key for the Real environment with Read permission only.',
      'Copy the public key and the private key (called “User Key” in eToro’s docs) from the same key pair.',
    ],
    fields: [
      { name: 'apiKey', label: 'Public key', type: 'secret' },
      { name: 'userKey', label: 'Private key (user key)', type: 'secret' },
    ],
  },
  importers: [
    {
      id: 'account-statement',
      label: 'Account statement',
      // Its rows date each deposit, which the connection doesn't: the plan review points here for them.
      deposits: true,
      accepts: ['.xlsx', '.csv'],
      help: 'eToro → Portfolio → History → Account Statement. In English, for a USD account: the Excel file, or a CSV of its Closed Positions or Account Activity. Balances and spending reports stay unchanged.',
      confirm: 'Its amounts are in USD and its times in UTC.',
      check(archive) {
        if (!archive.externalAccountId.endsWith(':USD')) {
          throw Error('This importer supports eToro USD trading accounts.');
        }
      },
      parse: (file, options) => parseStatementSheets(file, options),
    },
  ],

  validate(input) {
    const result = {};
    for (const name of ['apiKey', 'userKey']) {
      const value = typeof input?.[name] === 'string' ? input[name].trim() : '';
      if (!value || value.length > 4096 || /[^\x21-\x7E]/.test(value)) {
        throw new ConnectorError('credentials', 'Enter both eToro API keys, without spaces or line breaks.');
      }
      result[name] = value;
    }
    return result;
  },
  async read(ctx) {
    const data = await getEtoro('/trading/info/aggregate-portfolio?conversionMode=eToroApp', ctx);
    return normalizeEtoro(data, (ctx.now?.() ?? new Date()).toISOString());
  },
  details: ctx => readEtoroDetails(ctx),
});
