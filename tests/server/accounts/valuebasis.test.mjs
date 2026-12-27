// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// When a holding is shown at cost rather than at a price, and how each reader is told.

// A holding with no price since its buy says so wherever its value goes: the insights row (whole or in part, and
// since when) and the safe read answer that feeds the API, MCP and the assistant.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { holdings } from '../../../server/accounts/accountinsights.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createPrices } from '../../../server/markets/prices.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore as inStore } from '../../lib/store.mjs';

async function withStore(run) {
  await inStore(async store => {
    store.save(emptyWorkspace());
    const now = () => new Date('2026-12-22T12:00:00Z');
    // The price service finds nothing, so a fund stands at what was paid until a price is typed.
    const prices = createPrices(store, { fetchImpl: async () => new Response('{}', { status: 404 }), now });
    const sources = createSources(store, {
      prices,
      fx: { toEUR: async () => ({ fx: '1', fxDate: '2026-12-22' }) },
      now,
    });
    await run({ store, sources });
  });
}

const insightsOf = store => {
  const account = store.accounts().accounts[0];
  const analytics = createAnalytics(store, { today: () => '2026-12-22' });
  return holdings(analytics.fundingHistory(account), { currency: 'EUR', scope: account.id });
};
const read = store => createReadTools(store).call('holdings', { currency: 'EUR' });

test('a fund with no price since its buy: at cost in full, since its buy day, and said in the read answer', async () => {
  await withStore(async ({ store, sources }) => {
    await sources.holdings.add({
      symbol: 'XS00EXCOSTONLY',
      name: 'Example cost-only bond',
      assetClass: 'Bond',
      currency: 'EUR',
      quantity: 10,
      price: 100,
      date: '2026-09-21',
    });
    const [row] = insightsOf(store);
    assert.equal(row.atCost, true);
    assert.equal(row.costOnly, true);
    assert.equal(row.costSince, '2026-09-21');
    const answer = read(store);
    // Counted at what was paid, and labelled so: never a current value by silence.
    assert.equal(answer.knownTotal, '1000.00');
    assert.equal(answer.holdings[0].value, '1000.00');
    assert.equal(answer.holdings[0].basis, 'cost');
    assert.equal(answer.holdings[0].costSince, '2026-09-21');
    assert.ok(answer.unknown.some(line => /XS00EXCOSTONLY.*counted at what was paid.*2026-09-21/.test(line)));
  });
});

test('a typed price makes it a priced holding: no cost marks, nothing unknown', async () => {
  await withStore(async ({ store, sources }) => {
    await sources.holdings.add({
      symbol: 'XS00EXPRICED',
      name: 'Example priced fund',
      assetClass: 'Fund',
      currency: 'EUR',
      quantity: 10,
      price: 100,
      date: '2026-09-21',
    });
    await sources.holdings.setPrice({ symbol: 'XS00EXPRICED', currency: 'EUR', price: 110, date: '2026-12-20' });
    const [row] = insightsOf(store);
    assert.equal(row.atCost, undefined);
    assert.equal(row.costOnly, undefined);
    const answer = read(store);
    assert.equal(answer.holdings[0].value, '1100.00');
    assert.equal(answer.holdings[0].basis, 'price');
    assert.equal(answer.holdings[0].costSince, null);
    assert.deepEqual(answer.unknown, []);
  });
});

test('one holding with a priced lot and a lot at its buy: at cost in part, so "mixed", from that lot\'s buy day', () => {
  const position = (invested, pnl, extra = {}) => ({
    symbol: 'SAME',
    currency: 'GBP',
    invested,
    pnl,
    copyName: null,
    ...extra,
  });
  const [row] = holdings(
    {
      positions: [
        position('70.00', '6.00', { openedAt: '2026-03-01T10:00:00Z' }),
        position('30.00', null, { valueUnknown: true, openedAt: '2026-09-21T10:00:00Z' }),
      ],
    },
    { currency: 'GBP' },
  );
  assert.equal(row.value, '106.00');
  assert.equal(row.atCost, true);
  assert.equal(row.costOnly, undefined);
  assert.equal(row.costSince, '2026-09-21');
});

test('a lot with no value of its own decides nothing: beside a lot at its buy the holding is at cost in full', () => {
  const position = (invested, pnl, extra = {}) => ({
    symbol: 'ONE',
    currency: 'GBP',
    invested,
    pnl,
    copyName: null,
    ...extra,
  });
  // A lot at its buy, and one with no gain and nothing saying its worth: the value (unknown) has no basis to name.
  const [unknown] = holdings(
    { positions: [position('30.00', null, { valueUnknown: true, openedAt: '2026-09-21' }), position('50.00', null)] },
    { currency: 'GBP' },
  );
  assert.equal(unknown.value, null);
  // A priced lot beside one at its buy whose rate is missing: the buy adds nothing, so the value is all priced.
  const [priced] = holdings(
    {
      positions: [
        position('70.00', '6.00'),
        { ...position('30.00', null, { valueUnknown: true, openedAt: '2026-09-21' }), currency: 'USD' },
      ],
    },
    { currency: 'GBP', rates: { GBP: '1' } },
  );
  assert.equal(priced.atCost, undefined);
  assert.equal(priced.costOnly, undefined);
});
