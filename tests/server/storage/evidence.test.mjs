// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Evidence survives user edits and cannot manufacture completeness or merge unrelated instruments.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { holdings } from '../../../server/accounts/accountinsights.mjs';
import { validateSnapshot } from '../../../server/connectors/schema.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { reconcileAccount } from '../../../server/operations/reconciliation.mjs';
import { coveredLedger, ledgerDigest } from '../../../server/storage/evidence.mjs';
import { currencies, minor } from '../../../shared/core/domain.mjs';
import { instrumentIdentity } from '../../../shared/investments/instruments.mjs';
import { withStore } from '../../lib/store.mjs';
const ledger = [
  { externalId: 'purchase', date: '2026-10-02', dateBasis: 'booking', amount: '-10.00', currency: 'EUR' },
  { externalId: 'repayment', date: '2026-10-03', dateBasis: 'booking', amount: '30.00', currency: 'EUR' },
];
const coverage = () => [
  {
    from: '2026-10-02',
    to: '2026-10-03',
    dateBasis: 'booking',
    status: 'complete',
    observedAt: '2026-10-04T00:00:00Z',
    count: 2,
    digest: ledgerDigest(ledger),
    pendingCount: 1,
  },
];
const account = {
  id: 'a',
  name: 'Synthetic card',
  kind: 'Debt',
  currency: 'EUR',
  amount: '80.00',
  asOf: '2026-10-03',
  source: { providerId: 'test', connectionId: 'c', externalAccountId: 'ext', asOf: '2026-10-04T00:00:00Z' },
};
const valuations = [
  {
    accountId: 'a',
    balanceEvidence: [{ basis: 'closing-booked', date: '2026-10-01', amount: '-100.00', currency: 'EUR' }],
  },
  {
    accountId: 'a',
    balanceEvidence: [{ basis: 'closing-booked', date: '2026-10-03', amount: '-80.00', currency: 'EUR' }],
  },
];
const cash = (patch = {}) =>
  reconcileAccount(account, { valuations, ledger, transactionCoverage: coverage(), ...patch }).checks.find(
    c => c.id === 'cash',
  );
test('card cash bridge retains original signs and includes repayments, excluding pending holds', () => {
  assert.equal(cash().status, 'matched');
  assert.equal(cash().opening, '-100.00');
  assert.equal(cash().movements, '20.00');
  const changed = structuredClone(valuations);
  changed[1].balanceEvidence[0].amount = '-79.99';
  assert.equal(cash({ valuations: changed }).difference, '0.01');
});
test('missing pages, gaps, wrong date basis, missing movements and revised responses never reconcile', () => {
  for (const patch of [
    { ledger: ledger.slice(1) },
    { ledger: [...ledger, { ...ledger[0], externalId: 'extra' }] },
    { transactionCoverage: [] },
    { valuations: valuations.slice(1) },
  ]) {
    assert.equal(cash(patch).status, 'unknown');
  }
  for (const patch of [
    { status: 'partial' },
    { status: 'missing' },
    { dateBasis: 'reported' },
    { from: '2026-10-03' },
    { to: '2026-10-02' },
  ]) {
    assert.equal(cash({ transactionCoverage: [{ ...coverage()[0], ...patch }] }).status, 'unknown');
  }
  const newer = { ...coverage()[0], observedAt: '2026-10-05T00:00:00Z', status: 'partial' };
  assert.equal(cash({ transactionCoverage: [...coverage(), newer] }).status, 'unknown');
  const available = structuredClone(valuations);
  available[0].balanceEvidence[0].basis = 'available';
  assert.equal(cash({ valuations: available }).status, 'unknown');
  assert.equal(coveredLedger(ledger, coverage(), '2026-10-02', '2026-10-03', 'USD'), null);
});
test('zero movements can reconcile only with explicit complete empty coverage', () => {
  const balances = structuredClone(valuations);
  balances[1].balanceEvidence[0].amount = '-100.00';
  assert.equal(
    cash({
      valuations: balances,
      ledger: [],
      transactionCoverage: [{ ...coverage()[0], count: 0, digest: ledgerDigest([]) }],
    }).status,
    'matched',
  );
});
test('original ledger is independent of edited and removed workspace transactions and rejects changed provider evidence', async () => {
  await withStore(store => {
    const archive = store.history.ensure('test', 'ext', 'Synthetic');
    assert.equal(store.history.put(archive, 'ledger', ledger[0]), 'new');
    assert.equal(store.history.put(archive, 'ledger', { ...ledger[0], amount: '-11.00' }), 'conflict');
    store.history.put(archive, 'coverage', coverage()[0]);
    const t = {
      id: 't',
      accountId: 'a',
      date: ledger[0].date,
      description: 'Synthetic',
      amount: '10.00',
      kind: 'Expense',
      category: 'Uncategorized',
      sourceEvidence: ledger[0],
    };
    store.transactions.insert([t]);
    store.transactions.update([
      { ...t, kind: 'Transfer', category: 'Repayment', sourceEvidence: { ...ledger[0], amount: '999.00' } },
    ]);
    assert.deepEqual(store.transactions.get('t').sourceEvidence, ledger[0]);
    store.transactions.removeAccounts(['a']);
    assert.deepEqual(store.history.compose(archive).ledger, [ledger[0]]);
    assert.ok(store.backup.snapshot().records.some(r => r.kind === 'ledger'));
    assert.ok(store.backup.snapshot().records.some(r => r.kind === 'coverage'));
  });
});
test('identity merges a shared ISIN but distinguishes asset class, listings, currencies and unresolved tickers', () => {
  const p = { symbol: 'EXAMPLE', name: 'Example', assetClass: 'Stock', instrumentId: '1' };
  const identity = (patch, scope = 'a') => instrumentIdentity({ ...p, ...patch }, scope).key;
  assert.notEqual(identity({}), identity({}, 'b'));
  assert.notEqual(
    identity({ exchange: 'NYSE', quoteCurrency: 'USD' }),
    identity({ exchange: 'LSE', quoteCurrency: 'GBP' }),
  );
  assert.notEqual(
    identity({ exchange: 'LSE', quoteCurrency: 'USD' }),
    identity({ exchange: 'LSE', quoteCurrency: 'GBP' }),
  );
  assert.equal(
    identity({ isin: 'US0378331005', exchange: 'NASDAQ' }),
    identity({ isin: 'US0378331005', symbol: 'DIFFERENT', exchange: 'LSE' }, 'b'),
  );
  assert.notEqual(identity({ isin: 'US0378331005' }), identity({ isin: 'US0378331005', assetClass: 'CFD' }));
  assert.equal(
    identity({ exchange: 'NASDAQ', quoteCurrency: 'USD' }),
    identity({ exchange: 'XNAS', quoteCurrency: 'USD' }, 'b'),
  );
  const rows = holdings(
    {
      positions: [
        { ...p, invested: '10.00', pnl: '1.00', currency: 'USD', isin: 'US0378331005', exchange: 'NASDAQ' },
        {
          ...p,
          invested: '20.00',
          pnl: '2.00',
          currency: 'USD',
          isin: 'US0378331005',
          exchange: 'LSE',
          copyName: 'Example investor',
        },
      ],
    },
    { currency: 'USD', scope: 'a' },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].listings.length, 2);
  assert.equal(rows[0].value, '33.00');
});
test('connector validation actually rejects malformed or contradictory evidence', () => {
  const snapshot = {
    version: 1,
    fetchedAt: '2026-10-01T00:00:00Z',
    accounts: [
      {
        externalId: 'a',
        name: 'Test',
        institution: 'Test',
        kind: 'Cash',
        currency: 'EUR',
        amount: '10.00',
        asOf: '2026-10-01T00:00:00Z',
      },
    ],
    warnings: [],
  };
  assert.equal(validateSnapshot(snapshot), snapshot);
  assert.throws(() => validateSnapshot({ ...snapshot, accounts: [] }), /Nothing was imported/);
  assert.throws(
    () => validateSnapshot({ ...snapshot, transactionCoverage: [{ ...coverage()[0], accountExternalId: 'missing' }] }),
    /coverage/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        accounts: [
          {
            ...snapshot.accounts[0],
            balanceEvidence: [{ basis: 'available', date: '2026-10-01', amount: '10.00', currency: 'EUR' }],
          },
        ],
      }),
    /balance evidence/,
  );
});

test('adjacent independently verified sync windows combine, but a missing day stays a gap', () => {
  const c = coverage()[0];
  const windows = ledger.map(row => ({ ...c, from: row.date, to: row.date, count: 1, digest: ledgerDigest([row]) }));
  assert.ok(coveredLedger(ledger, windows, '2026-10-02', '2026-10-03', 'EUR'));
  assert.equal(coveredLedger(ledger, windows.slice(1), '2026-10-02', '2026-10-03', 'EUR'), null);
});
test('derivatives sharing an underlying ISIN or ticker keep distinct contract identities', () => {
  const p = {
    symbol: 'EXAMPLE',
    name: 'Example option',
    assetClass: 'Option',
    isin: 'US0378331005',
    exchange: 'NASDAQ',
    quoteCurrency: 'USD',
  };
  assert.notEqual(
    instrumentIdentity({ ...p, instrumentId: 'call-100' }, 'a').key,
    instrumentIdentity({ ...p, instrumentId: 'call-110' }, 'a').key,
  );
});
test('NGN is stored at native precision and requests a manual rate without touching a quote service', async () => {
  assert.equal(minor('123.45', currencies.NGN), 12345n);
  const fx = createFX(
    {},
    {
      fetchImpl: () => {
        throw Error('Must not fetch');
      },
    },
  );
  await assert.rejects(fx.toEUR('NGN'), /manual exchange rate/);
});
