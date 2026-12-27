// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// __NAME__ connector. Start here, then delete the comments you no longer need.
// Guide: docs/connectors.md. Contract: server/connectors/sdk.mjs. Tests: tests/connectors/__ID__.fixture.mjs
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://api.example.com';

/** The list the provider answers with; anything else is no answer, never an empty account. */
function listOf(value) {
  if (!Array.isArray(value)) {
    throw new ConnectorError('invalid_response', '__NAME__ returned data Olvos could not read. Nothing was changed.');
  }
  return value;
}

export default defineConnector({
  id: '__ID__',
  version: 1,
  name: '__NAME__',
  category: '__CATEGORY__', // broker | bank | card | crypto | aggregator | file
  description: 'One sentence users see in the source catalog.',
  regions: ['Global'],
  website: 'https://example.com',
  docs: 'https://example.com/api-docs',
  provides: ['balances', 'transactions'], // + positions, trades, activity, history (then add details())

  auth: {
    // api-keys | public (addresses, no secret) | redirect (add authorize() and complete()) | none (file import only)
    type: 'api-keys',
    steps: ['Where to create a read-only key, in plain language.', 'Which permissions to choose (read only).'],
    fields: [{ name: 'apiKey', label: 'API key', type: 'secret' }],
  },

  // Optional: validate(fields) → credentials. The default trims and requires every field not marked optional.

  async read(ctx) {
    const http = createHttp({ provider: '__NAME__', fetchImpl: ctx.fetch });
    const data = await http.json(`${API}/accounts`, { headers: { Authorization: `Bearer ${ctx.credentials.apiKey}` } });
    const accounts = listOf(data?.accounts).map(a => ({
      externalId: String(a.id), // stable for this account, forever
      name: a.name,
      institution: '__NAME__',
      kind: 'Cash', // Cash | Investments | Crypto | Debt (amount = what is owed) | Other
      currency: a.currency,
      amount: toAmount(a.balance, a.currency),
      asOf: ctx.now().toISOString(),
    }));
    const transactions = listOf(data?.transactions).map(t => ({
      externalId: String(t.id), // used to skip duplicates on every sync
      accountExternalId: String(t.accountId),
      date: t.date, // YYYY-MM-DD
      amount: toAmount(t.amount, t.currency), // signed: money out is negative
      currency: t.currency,
      description: t.description,
    }));
    return { version: 1, fetchedAt: ctx.now().toISOString(), accounts, transactions, warnings: [] };
  },
});
