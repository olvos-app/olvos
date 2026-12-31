// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What an answer keeps of each read, so its figures can be checked later.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { receiptOf, receiptsKept } from '../../../server/assistant/receipts.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { withStore } from '../../lib/store.mjs';

const readAt = '2026-12-31T10:00:00.000Z';
const words = JSON.parse(readFileSync(new URL('../../../src/i18n/en/assistant.json', import.meta.url), 'utf8')).check
  .figures;

test('every read tool has a receipt: figures that are in its result and have words, never the rows behind them', () =>
  withStore(async store => {
    store.save(demoWorkspace());
    store.cache.put('fx-latest', { date: '2026-12-31', rates: { EUR: 1, USD: 1.1, GBP: 0.85 } });
    const tools = createReadTools(store);
    for (const { name } of tools.list) {
      const result = await tools.call(name, { currency: 'EUR' });
      const receipt = receiptOf(name, { currency: 'EUR' }, result, { readAt });
      assert.ok(receipt.figures.length || receipt.rows.length || !JSON.stringify(result).includes('"name"'), name);
      for (const { key, value } of receipt.figures) {
        assert.ok(Object.hasOwn(words, key), `${name}: ${key} has words`);
        assert.ok(value === null || JSON.stringify(result).includes(value) || /^\d+$/.test(value), `${name}: ${key}`);
      }
      assert.ok(JSON.stringify(receipt).length < 2500, `${name} stays small`);
    }
    const { amount } = await tools.call('net_worth', { currency: 'EUR' });
    const netWorth = receiptOf('net_worth', {}, await tools.call('net_worth', {}), { readAt });
    assert.deepEqual(netWorth.figures, [{ key: 'netWorth', value: amount, unit: 'money' }]);
  }));

test('what was left out names the account, not its id; a missing figure stays unknown', () => {
  const receipt = receiptOf(
    'net_worth',
    {},
    {
      currency: 'EUR',
      amount: null,
      unknown: ['No exchange rate for account a1, account a.', 'Not included: account a has no history.'],
    },
    {
      readAt,
      accounts: [
        { id: 'a', name: 'Savings' },
        { id: 'a1', name: 'Card' },
      ],
    },
  );
  assert.deepEqual(receipt.leftOut, ['No exchange rate for Card, Savings.', 'Not included: Savings has no history.']);
  assert.equal(receipt.figures[0].value, null);
});

test('long lists are cut and say so; a goal keeps its own currency; the same read twice is kept once', () => {
  const goals = Array.from({ length: 8 }, (_, i) => ({ name: `Goal ${i}`, amount: '10.00', currency: 'USD' }));
  const receipt = receiptOf('goals', {}, { currency: 'EUR', goals, unknown: [] }, { readAt });
  assert.deepEqual([receipt.rows.length, receipt.more, receipt.rows[0].currency], [6, 2, 'USD']);
  const spending = from =>
    receiptOf('spending', {}, { currency: 'EUR', from, to: '2026-12-31', categories: [] }, { readAt });
  assert.equal(receiptsKept([spending('2026-12-01'), spending('2026-12-01'), spending('2026-11-01')]).length, 2);
});

test('an amount is shown as what it is: a debt below zero, a category as spent, a limit as what is left', () => {
  const read = (tool, result) => receiptOf(tool, {}, { currency: 'EUR', ...result }, { readAt });
  const accounts = [
    { name: 'Everyday', kind: 'Cash', reportingValue: '10.00' },
    { name: 'Card', kind: 'Debt', reportingValue: '40.00' },
    { name: 'Loan', kind: 'Debt', reportingValue: null },
  ];
  assert.deepEqual(
    read('accounts', { accounts }).rows.map(r => r.value),
    ['-40.00', '10.00', null],
  );
  const categories = [{ category: 'Groceries', amount: '300.00', usual: '310.00', difference: '-10.00' }];
  assert.equal(read('spending_changes', { categories }).rows[0].value, '300.00');
  const limits = [{ name: 'Pension', remaining: '500.00', currency: 'EUR' }];
  assert.equal(read('contribution_limits', { limits }).rowsAre, 'remaining');
  assert.equal(read('contribution_limits', { limits: [] }).rowsAre, undefined);
});
