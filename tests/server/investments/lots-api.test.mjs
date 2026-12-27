// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Lots over the API: saved methods, input checks, and broker evidence that is compared but never changed.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createLots } from '../../../server/investments/lots.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

test('archived corporate-action metadata survives reopening and reaches the lot API', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-lot-actions-'));
  let store = createStore(directory);
  try {
    const account = {
      ...demoWorkspace().accounts.find(row => row.id === 'ibkr'),
      source: { providerId: 'sample', connectionId: 'saved', externalAccountId: 'one', asOf: '2026-10-01' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('sample', 'one', 'Sample account');
    const activities = [
      { externalId: 'buy', date: '2026-01-01', kind: 'TradeOpen', quantity: '10', price: '20', amount: '-200.00' },
      {
        externalId: 'split',
        date: '2026-02-01',
        kind: 'Adjustment',
        amount: '0.00',
        corporateAction: { type: 'split', numerator: '4', denominator: '1' },
      },
      {
        externalId: 'receipt',
        date: '2026-03-01',
        kind: 'Adjustment',
        symbol: 'NEW',
        quantity: '2',
        amount: '0.00',
        corporateAction: { type: 'spinoff', costBasis: '30.00' },
      },
    ].map(row => ({ description: 'Synthetic corporate-action evidence', symbol: 'ABC', currency: 'USD', ...row }));
    for (const record of activities) store.history.put(archiveId, 'activity', record, { type: 'api' });
    store.close();
    store = createStore(directory);
    const lots = createLots(store);
    const splitHolding = lots.get({ accountId: account.id, symbol: 'ABC' }).holdings[0];
    assert.equal(splitHolding.quantity, '40');
    assert.equal(splitHolding.cost, '200.00');
    assert.equal(splitHolding.corporateActions[0].label, 'Split 4:1');
    assert.equal(
      splitHolding.crossCheck.realisedGain.reason,
      'Nothing sold yet, so there is no realised gain to compare.',
      'no sales: said plainly',
    );
    // The broker reports a sale the saved history lacks: not "nothing sold".
    store.history.put(
      archiveId,
      'trade',
      {
        positionId: 'closed',
        name: 'ABC',
        direction: 'Long',
        symbol: 'ABC',
        openedAt: '2026-01-01',
        closedAt: '2026-05-01',
        quantity: '1',
        invested: '20.00',
        pnl: '5.00',
        currency: 'USD',
      },
      { type: 'api' },
    );
    assert.match(
      lots.get({ accountId: account.id, symbol: 'ABC' }).holdings[0].crossCheck.realisedGain.reason,
      /broker realised history/,
    );
    const receipt = lots.get({ accountId: account.id, symbol: 'NEW' }).holdings[0];
    assert.equal(receipt.cost, '30.00');
    assert.equal(receipt.corporateActions[0].label, 'Spin-off');
    assert.deepEqual(
      store.history.compose(archiveId).activities.find(row => row.externalId === 'split').corporateAction,
      activities[1].corporateAction,
    );
  } finally {
    store.close();
    await rm(directory, { force: true, recursive: true });
  }
});

test('lot API validates input, persists methods and leaves every broker figure untouched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-lots-'));
  const store = createStore(directory);
  const handler = createHandler(store);
  const call = localClient(handler);
  try {
    store.save(demoWorkspace());
    assert.equal((await call('lots', {})).status, 400);
    assert.equal((await call('lots', { accountId: 'absent' })).status, 404);
    for (const symbol of ['', 4, 'x'.repeat(201)]) {
      assert.equal((await call('lots', { accountId: 'ibkr', symbol })).status, 400);
    }
    const before = store.get();
    const response = await call('lots', { accountId: 'ibkr', symbol: 'AAPL' });
    assert.equal(response.status, 200);
    assert.equal(response.json.method, 'fifo');
    assert.equal(response.json.holdings[0].status, 'complete');
    assert.equal(response.json.holdings[0].crossCheck.costBasis.difference, '0.00');
    assert.deepEqual(store.get(), before);
    for (const method of ['fifo', 'lifo', 'hifo', 'average']) {
      const saved = await call('workspace/change', {
        demo: before.demo,
        change: store.accounts().accounts.map(was => ({ was, now: { ...was, costBasisMethod: method } })),
      });
      assert.equal(saved.status, 200);
      assert.equal((await call('lots', { accountId: 'ibkr' })).json.method, method);
      assert.equal(fullExport(store).accounts.find(account => account.id === 'ibkr').costBasisMethod, method);
    }
    for (const costBasisMethod of ['FIFO', '', null, 42]) {
      assert.equal(
        (
          await call('workspace/change', {
            demo: before.demo,
            change: store.accounts().accounts.map(was => ({ was, now: { ...was, costBasisMethod } })),
          })
        ).status,
        400,
      );
    }
    assert.equal((await call('lots', { accountId: 'ibkr', symbol: 'NOT-SAVED' })).json.holdings[0].status, 'unknown');
  } finally {
    store.close();
    await rm(directory, { force: true, recursive: true });
  }
});

test('saved account-scoped evidence reports differences, withholds incomparable broker totals, survives disconnect', async () => {
  await withStore(store => {
    const template = demoWorkspace().accounts.find(account => account.id === 'ibkr');
    const account = {
      ...template,
      costBasisMethod: 'fifo',
      asOf: '2026-10-01',
      source: { providerId: 'sample', connectionId: 'saved', externalAccountId: 'one', asOf: '2026-10-01' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('sample', 'one', 'Sample account');
    const activities = [
      {
        externalId: 'buy',
        symbol: 'ABC',
        kind: 'TradeOpen',
        description: 'Synthetic buy',
        date: '2026-01-01',
        quantity: '10',
        price: '10',
        fees: '1.00',
        amount: '-101.00',
        currency: 'USD',
      },
      {
        externalId: 'sell',
        symbol: 'ABC',
        kind: 'TradeClose',
        description: 'Synthetic sell',
        date: '2026-02-01',
        quantity: '4',
        price: '20',
        fees: '2.00',
        amount: '78.00',
        currency: 'USD',
      },
    ];
    activities.forEach(activity => store.history.put(archiveId, 'activity', activity, { type: 'api' }));
    const details = {
      accountExternalId: 'one',
      positions: [{ symbol: 'ABC', quantity: '6', invested: '60.00', currency: 'USD', direction: 'Long' }],
      trades: [
        { symbol: 'ABC', quantity: '4', pnl: '40.00', currency: 'USD', direction: 'Long', closedAt: '2026-02-01' },
      ],
      coverage: { closedTradesComplete: true },
    };
    store.history.put(
      archiveId,
      'trade',
      {
        ...details.trades[0],
        externalId: 'closed',
        positionId: 'closed',
        name: 'ABC',
        openedAt: '2026-01-01',
        invested: '40.00',
        fees: '0.00',
      },
      { type: 'api' },
    );
    store.sources.putDetails('saved', details);
    const lots = createLots(store);
    let holding = lots.get({ accountId: account.id }).holdings[0];
    assert.equal(holding.crossCheck.costBasis.difference, '0.60');
    assert.equal(holding.crossCheck.realisedGain.difference, '-2.40');
    // A unit's current worth comes from the source's own position, and only when it says enough.
    assert.equal(holding.price, null);
    const priced = positions => {
      store.sources.putDetails('saved', { ...details, positions });
      return lots.get({ accountId: account.id }).holdings[0].price;
    };
    // Six units that cost 60.00 and are 30.00 up are worth 15 each.
    assert.equal(priced([{ ...details.positions[0], pnl: '30.00' }]), 15);
    // Two positions of the same holding count together: (60 + 30 + 20 - 5) over (6 + 2).
    assert.equal(
      priced([
        { ...details.positions[0], pnl: '30.00' },
        { ...details.positions[0], quantity: '2', invested: '20.00', pnl: '-5.00' },
      ]),
      13.125,
    );
    // In another currency, short, leveraged or copied: not a plain unit price, so none.
    for (const odd of [
      { currency: 'EUR' },
      { direction: 'Short' },
      { leverage: 5 },
      { copyName: 'Synthetic trader' },
    ]) {
      assert.equal(priced([{ ...details.positions[0], pnl: '30.00', ...odd }]), null, JSON.stringify(odd));
    }
    store.sources.putDetails('saved', details);
    store.sources.putDetails('saved', { ...details, derived: true });
    assert.equal(lots.get({ accountId: account.id }).holdings[0].crossCheck.costBasis.reported, null);
    store.sources.putDetails('saved', {
      ...details,
      positions: [{ ...details.positions[0], quantity: '7' }],
      coverage: { closedTradesComplete: false },
    });
    holding = lots.get({ accountId: account.id }).holdings[0];
    assert.equal(holding.crossCheck.costBasis.reported, null);
    assert.equal(holding.crossCheck.realisedGain.reported, null);
    store.sources.clearDetails('saved');
    assert.equal(lots.get({ accountId: account.id }).holdings[0].cost, '60.60');
    const other = { ...account, id: 'second', source: { ...account.source, externalAccountId: 'two' } };
    store.saveAccounts({ ...store.accounts(), accounts: [account, other] });
    store.sources.putDetails('saved', { ...details, accountExternalId: undefined, activities });
    assert.equal(lots.get({ accountId: 'second' }).status, 'unknown');
  });
});
