// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic archived trades exercise tax report validation, persistence and safe CSV output.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { brokerTrades, createTax } from '../../../server/investments/tax.mjs';
import { fullExport, taxCsv } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { localClient } from '../../lib/http.mjs';

test('tax API validates requests, reads archived evidence and retains workspace settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-tax-'));
  let store = createStore(directory);
  try {
    const account = {
      ...demoWorkspace().accounts.find(row => row.id === 'ibkr'),
      name: '=Synthetic broker',
      currency: 'USD',
      source: { providerId: 'sample', connectionId: 'saved', externalAccountId: 'one', asOf: '2026-10-01' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archive = store.history.ensure('sample', 'one', 'Synthetic account');
    for (const row of [
      { externalId: 'buy', kind: 'TradeOpen', date: '2025-01-01', quantity: '2', price: '10', amount: '-20.00' },
      { externalId: 'sell', kind: 'TradeClose', date: '2026-05-01', quantity: '1', price: '30', amount: '30.00' },
      { externalId: 'dividend', kind: 'Dividend', date: '2026-06-01', amount: '4.00' },
    ]) {
      store.history.put(
        archive,
        'activity',
        { ...row, symbol: 'ABC', currency: 'USD', description: row.kind },
        { type: 'api' },
      );
    }
    const handler = createHandler(store, null, undefined, { history: async () => null });
    const call = localClient(handler);
    for (const body of [null, [], { year: '2026' }, { year: 2026.5 }, { year: 9999 }, { currency: 'BAD' }]) {
      assert.equal((await call('reports/tax', body)).status, 400);
    }
    for (const query of ['year=2026junk', 'year=2026.5', 'currency=BAD']) {
      assert.equal((await call(`reports/tax?${query}`)).status, 400);
    }
    for (const body of [
      { yearStart: '02-29', holdingDays: 365 },
      { yearStart: '04-31', holdingDays: 365 },
      { yearStart: '04-06', holdingDays: 0 },
      { yearStart: '04-06', holdingDays: 1.5 },
      { yearStart: '04-06', holdingDays: 36501 },
    ]) {
      assert.equal((await call('reports/tax/settings', body)).status, 400);
    }
    const before = store.get();
    const response = await call('reports/tax?year=2026&currency=USD');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json.years, [2026, 2025]);
    assert.equal(response.json.disposals[0].realisedGain, '20.00');
    assert.equal(response.json.total.known.dividends, '4.00');
    assert.equal(response.json.total.net, null, 'archive endpoints do not prove full-year coverage');
    assert.ok(response.json.unknowns.some(row => /cover/.test(row.reason)));
    assert.deepEqual(store.get(), before, 'reports never mutate broker records');
    const exported = await call('export/tax', { year: 2026, currency: 'USD' });
    assert.equal(exported.status, 200);
    assert.match(exported.json.csv, /disposal,'=Synthetic broker,ABC/);
    assert.match(exported.json.csv, /dividends,'=Synthetic broker,ABC/);
    const settings = { yearStart: '04-06', holdingDays: null };
    assert.deepEqual((await call('reports/tax/settings', settings)).json, settings);
    assert.equal((await call('reports/tax', { year: 2026, currency: 'USD' })).json.yearTo, '2027-04-05');
    assert.deepEqual(fullExport(store).taxReportSettings, settings);
    store.close();
    store = createStore(directory);
    assert.deepEqual(createTax(store).settings(), settings);
    // A source that pairs its own closed positions is read by them, never by its trades.
    const paired = createTax(store, { connectors: new Map([['sample', { pairedTrades: true }]]) });
    assert.equal((await paired.report({ year: 2026, currency: 'USD' })).disposals.length, 0);
    assert.equal((await createTax(store).report({ year: 2026, currency: 'USD' })).disposals.length, 1);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('tax CSV escapes formulas, quotes and newlines while leaving unknown amounts blank', () => {
  for (const account of ['=SUM(1)', '+formula', '-formula', '@formula', '\tformula', '\rformula']) {
    const csv = taxCsv({
      currency: 'EUR',
      disposals: [],
      income: [
        {
          account,
          symbol: 'A,"B',
          date: '2026-01-01',
          kind: 'dividends',
          currency: 'USD',
          amount: null,
          reportingAmount: null,
        },
      ],
      unknowns: [{ account, symbol: 'ABC', date: null, reason: 'Missing\nquantity' }],
    });
    assert.ok(csv.includes(`'${account}`));
    assert.ok(csv.includes('"A,""B"'));
    assert.ok(csv.includes('"Missing\nquantity"'));
    assert.ok(csv.includes('USD,,,,,EUR,,,,,Unknown amount or currency'));
    assert.ok(!csv.includes('undefined'));
  }
});

test("eToro's closed positions are known for its last complete read and each statement imported whole", () => {
  const details = {
    trades: [{ positionId: '1' }],
    coverage: { windowFrom: '2025-12-05', apiTo: '2026-12-04', closedTradesComplete: true },
    imports: [
      { period: { from: '2025-01-01', to: '2025-12-31' }, partial: false, closedPositions: true },
      { period: { from: '2024-01-01', to: '2024-12-31' }, partial: true, closedPositions: true },
      // Account activity alone says nothing about positions closed in its period.
      { period: { from: '2023-01-01', to: '2023-12-31' }, partial: false, closedPositions: false },
      { period: null, partial: false, closedPositions: true },
    ],
  };
  assert.deepEqual(brokerTrades(details).covered, [
    { from: '2025-12-05', to: '2026-12-04' },
    { from: '2025-01-01', to: '2025-12-31' },
  ]);
  // A read that stopped part way vouches for nothing.
  assert.deepEqual(
    brokerTrades({ ...details, coverage: { ...details.coverage, closedTradesComplete: false } }).covered,
    [{ from: '2025-01-01', to: '2025-12-31' }],
  );
  assert.deepEqual(brokerTrades(null), { trades: [], covered: [] });
});

test('a loss is a number in the tax CSV, and a reason that reads as a formula is text', () => {
  const csv = taxCsv({
    currency: 'EUR',
    disposals: [
      {
        account: 'Broker',
        symbol: 'ABC',
        date: '2026-02-01',
        currency: 'USD',
        quantity: '1',
        proceeds: '80.00',
        costBasis: '100.00',
        realisedGain: '-20.00',
        reporting: { costBasis: '90.00', proceeds: '72.00', realisedGain: '-18.00' },
      },
    ],
    income: [],
    unknowns: [{ account: 'Broker', symbol: 'ABC', date: null, reason: '=1+1' }],
  });
  assert.match(csv, /,-18\.00/);
  assert.ok(!csv.includes("'-"), csv);
  assert.ok(csv.includes("'=1+1"));
});
