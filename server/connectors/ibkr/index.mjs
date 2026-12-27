// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interactive Brokers via the read-only Flex Web Service (no gateway or login session needed).
import { ConnectorError, defineConnector } from '../sdk.mjs';
import { fetchStatements, toDetails, toSnapshotAccount } from './flex.mjs';

export default defineConnector({
  id: 'ibkr',
  version: 1,
  status: 'stable', // verified with a real account
  name: 'Interactive Brokers',
  category: 'broker',
  description:
    'Stocks, ETFs, options, bonds and cash across all markets, with daily account value, trades, dividends and fees.',
  regions: ['Global'],
  website: 'https://www.interactivebrokers.com',
  docs: 'https://www.interactivebrokers.com/campus/ibkr-api-page/flex-web-service',
  provides: ['balances', 'positions', 'trades', 'activity', 'history'],
  // Values are those of the report's own day, however often it is fetched.
  datedBalances: true,
  auth: {
    type: 'api-keys',
    steps: [
      'In the IBKR Portal, open Performance & Reports → Flex Queries and create an Activity Flex Query.',
      'Include Account Information, Net Asset Value (NAV) in Base, Open Positions (Summary), Trades (Executions), Cash Transactions and Corporate Actions, including identifiers, quantities, descriptions and cost basis. Period: Last 365 Calendar Days. Format: XML.',
      'Save it and copy its Query ID. For several accounts, create one query per account and add each as its own source.',
      'Open Flex Web Service Configuration, enable it, and generate a token (read-only; it can’t place trades). Choose the longest validity.',
    ],
    fields: [
      { name: 'token', label: 'Flex Web Service token', type: 'secret' },
      { name: 'queryId', label: 'Flex Query ID', type: 'text', placeholder: 'e.g. 123456' },
    ],
  },

  validate(input) {
    const token = String(input?.token ?? '').trim();
    const queryId = String(input?.queryId ?? '').trim();
    if (!/^\d{10,40}$/.test(token)) {
      throw new ConnectorError('credentials', 'Enter the Flex Web Service token (digits only).');
    }
    if (!/^\d{3,20}$/.test(queryId)) throw new ConnectorError('credentials', 'Enter the Flex Query ID (digits only).');
    return { token, queryId };
  },

  async read(ctx) {
    const statements = await fetchStatements(ctx);
    return {
      version: 1,
      fetchedAt: ctx.now().toISOString(),
      accounts: statements.map(s => toSnapshotAccount(s)),
      warnings: ['Interactive Brokers statements are end-of-day, so today’s moves appear tomorrow.'],
    };
  },

  async details(ctx) {
    const statements = await fetchStatements(ctx);
    if (statements.length !== 1) {
      throw new ConnectorError(
        'setup',
        'This Flex Query covers several accounts. Create one query per account to see holdings and history.',
      );
    }
    return toDetails(statements[0], ctx);
  },
});
