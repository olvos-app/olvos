// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Fake provider responses for the conformance suite. Copied to tests/connectors/__ID__.fixture.mjs.
// Keep it synthetic: never paste real account data or real keys here.
export const fields = { apiKey: 'synthetic-api-key-123456' };

// A bank or card source also exports cardInCredit (a fetch where a card was paid more than it owes: no debt, and a
// warning says so). Until the provider's sign for that is known, this says why it isn't.
export const creditSignUnknown = 'This example has no card.';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

export async function fetch(url, options = {}) {
  if (options.headers?.Authorization !== `Bearer ${fields.apiKey}`) return json({ error: 'unauthorized' }, 401);
  return json({
    accounts: [{ id: 'acc-1', name: 'Everyday account', currency: 'EUR', balance: '1520.40' }],
    transactions: [
      { id: 'tx-1', accountId: 'acc-1', date: '2026-10-01', amount: '2500.00', currency: 'EUR', description: 'Salary' },
      {
        id: 'tx-2',
        accountId: 'acc-1',
        date: '2026-10-02',
        amount: '-42.30',
        currency: 'EUR',
        description: 'Groceries',
      },
    ],
  });
}
