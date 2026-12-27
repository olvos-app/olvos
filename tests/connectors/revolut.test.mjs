// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Revolut's investing statements: reading rows, and rebuilding holdings, cash and coverage from them.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { fromHistory } from '../../server/connectors/lib/rebuilt.mjs';
import { parseRevolutStatement, revolutNumber } from '../../server/connectors/revolut/statement.mjs';
import { createScheduler } from '../../server/scheduler.mjs';
import { readStatementFile } from '../../server/sources/files.mjs';
import { createSources } from '../../server/sources/sources.mjs';
import { createStatements } from '../../server/sources/statements.mjs';
import { createStore } from '../../server/storage/store.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';
import { emptyWorkspace } from '../fixtures/providers.mjs';

// Synthetic statement: amounts in the formats Revolut has used over time.
const HEADER = 'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate';
const ROWS = [
  '2026-01-02T09:00:00.000Z,,CASH TOP-UP,,,"USD 1,000",USD,1.10',
  '2026-01-03T14:30:00.000Z,EXMPL,BUY - MARKET,10,USD 10,USD 100,USD,1.10',
  '2026-01-04T14:30:00.000Z,EXMPL,BUY - LIMIT,10,$20,$200,USD,1.10',
  '2026-02-01T10:00:00.000Z,EXMPL,DIVIDEND,,,USD 3,USD,1.10',
  '2026-02-01T10:00:00.000Z,EXMPL,DIVIDEND TAX (CORRECTION),,,USD 0.45,USD,1.10',
  '2026-03-01T15:00:00.000Z,EXMPL,SELL - MARKET,15,USD 20,USD 300,USD,1.10',
  '2026-04-01T09:00:00.000Z,EXMPL,STOCK SPLIT,5,,,USD,1.10',
  '2026-04-02T09:00:00.000Z,,CUSTODY FEE,,,USD -1.20,USD,1.10',
  '2026-04-03T09:00:00.000Z,,CASH WITHDRAWAL,,,USD 50,USD,1.10',
];
const csv = rows => ({
  fileName: 'synthetic-revolut.csv',
  content: Buffer.from([HEADER, ...rows].join('\n')).toString('base64'),
});
const archive = { externalAccountId: 'test:USD' };
const fx = { toEUR: async () => ({ fx: '0.900000', fxDate: '2026-10-28' }) };

async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-revolut-')),
    store = createStore(dir);
  try {
    await fn(store);
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
}

test('Revolut amounts: codes, symbols, separators and empty markers', () => {
  assert.equal(revolutNumber('USD 1,234.56'), 1234.56);
  assert.equal(revolutNumber('$1,234.56'), 1234.56);
  assert.equal(revolutNumber('-12.5'), -12.5);
  assert.equal(revolutNumber('1234,56'), 1234.56);
  assert.equal(revolutNumber('1.234,56'), 1234.56);
  assert.equal(revolutNumber('0,12345678'), 0.12345678);
  assert.equal(revolutNumber('0,123'), 0.123);
  assert.equal(revolutNumber('1,234'), 1234);
  assert.equal(revolutNumber('1,2,3'), null);
  assert.equal(revolutNumber('—'), null);
  assert.equal(revolutNumber(''), null);
});

test('Revolut explicitly labelled reinvestment and cash-in-lieu rows reach the exact lot ledger', async () => {
  const file = await readStatementFile(
    csv([
      '2026-01-01T09:00:00.000Z,EXMPL,BUY - MARKET,15,USD 20,USD 300,USD,1',
      '2026-02-01T09:00:00.000Z,EXMPL,REVERSE SPLIT,-13.5,,,USD,1',
      '2026-02-02T09:00:00.000Z,EXMPL,CASH IN LIEU,0.5,,USD 110,USD,1',
      '2026-03-01T09:00:00.000Z,EXMPL,DIVIDEND REINVESTMENT,0.1,USD 200,USD 20,USD,1',
    ]),
  );
  const parsed = parseRevolutStatement(file, { archive });
  assert.deepEqual(parsed.errors, []);
  const events = parsed.entries.map(entry => entry.record);
  assert.equal(events.at(-1).kind, 'Dividend');
  assert.equal(events.at(-1).amount, '20.00');
  const result = buildLots(events, { currency: 'USD' })[0];
  assert.equal(result.quantity, '1.1');
  assert.equal(result.cost, '220.00');
  assert.equal(result.disposals[0].realisedGain, '10.00');
  assert.deepEqual(
    result.corporateActions.map(row => row.label),
    ['Split 1:10', 'Cash in lieu', 'Dividend reinvestment'],
  );
  const rebuilt = fromHistory({ activities: events }, { currency: 'USD' });
  assert.equal(rebuilt.details.positions[0].quantity, '1.1');
  assert.equal(rebuilt.details.positions[0].invested, '220.00');
  assert.equal(rebuilt.cash, '-190.00');
  const paired = fromHistory(
    {
      activities: [
        ...events,
        {
          ...events.at(-1),
          externalId: 'paired-buy',
          kind: 'TradeOpen',
          amount: '-20.00',
          corporateAction: undefined,
        },
      ],
    },
    { currency: 'USD' },
  );
  assert.equal(paired.details.positions[0].quantity, '1.1');
  assert.equal(paired.details.positions[0].invested, '220.00');
  assert.equal(paired.cash, '-190.00');
});

test('Revolut statements become signed cash activity with quantities, and odd rows are reported', async () => {
  const file = await readStatementFile(
    csv([
      ...ROWS,
      '2026-05-01T09:00:00.000Z,EXMPL,MYSTERY,,,USD 1,USD,1',
      '2026-05-02T09:00:00.000Z,,CASH TOP-UP,,,EUR 5,EUR,1',
    ]),
  );
  const parsed = parseRevolutStatement(file, { archive });
  assert.equal(parsed.entries.length, ROWS.length);
  const by = kind => parsed.entries.filter(e => e.record.kind === kind).map(e => e.record);
  assert.equal(by('Deposit')[0].amount, '1000.00');
  assert.deepEqual(
    by('TradeOpen').map(r => [r.amount, r.symbol, r.quantity]),
    [
      ['-100.00', 'EXMPL', '10'],
      ['-200.00', 'EXMPL', '10'],
    ],
  );
  assert.equal(by('TradeClose')[0].amount, '300.00');
  assert.equal(by('Tax')[0].amount, '-0.45');
  assert.equal(by('Fee')[0].amount, '-1.20');
  assert.equal(by('Withdrawal')[0].amount, '-50.00');
  assert.equal(by('Adjustment')[0].split, true);
  const lots = buildLots(
    parsed.entries.map(entry => entry.record),
    { currency: 'USD' },
  )[0];
  assert.equal(lots.status, 'complete');
  assert.equal(lots.quantity, '10');
  assert.equal(lots.cost, '100.00');
  assert.equal(lots.openLots[0].unitCost, '10');
  assert.equal(lots.corporateActions[0].label, 'Split 2:1');
  assert.equal(parsed.errors.length, 2);
  assert.match(parsed.errors[0].message, /MYSTERY/);
  assert.match(parsed.errors[1].message, /EUR/);
  // The same row parsed twice gets the same identity; two identical rows stay two rows.
  const again = parseRevolutStatement(file, { archive });
  assert.deepEqual(
    again.entries.map(e => e.record.externalId),
    parsed.entries.map(e => e.record.externalId),
  );
  const twice = parseRevolutStatement(await readStatementFile(csv([ROWS[1], ROWS[1]])), { archive });
  assert.notEqual(twice.entries[0].record.externalId, twice.entries[1].record.externalId);
});

test('holdings are rebuilt first-in-first-out, with splits and cash', async () => {
  const parsed = parseRevolutStatement(await readStatementFile(csv(ROWS)), { archive });
  const { details, cash, value } = fromHistory({ activities: parsed.entries.map(e => e.record) }, { currency: 'USD' });
  // Sold 15: all 10 from the first buy (100) and 5 of the second (100) → cost 200, gain 100.
  assert.equal(details.trades.length, 1);
  assert.equal(details.trades[0].invested, '200.00');
  assert.equal(details.trades[0].pnl, '100.00');
  assert.equal(details.trades[0].openedAt, '2026-01-03T14:30:00.000Z');
  // 5 left at cost 100; a split adding 5 shares makes 10, same cost.
  assert.equal(details.positions.length, 1);
  assert.equal(details.positions[0].quantity, '10');
  assert.equal(details.positions[0].invested, '100.00');
  assert.equal(details.positions[0].pnl, null);
  // Cash: 1000 − 100 − 200 + 3 − 0.45 + 300 − 1.20 − 50.
  assert.equal(cash, '951.35');
  assert.equal(value, '1051.35');
});

test('splits of any size scale holdings at the same cost; sells without buys are reported', async () => {
  const rows = [
    '2026-01-02T09:00:00.000Z,,CASH TOP-UP,,,USD 1000,USD,1',
    '2026-01-03T14:30:00.000Z,EXMPL,BUY - MARKET,1,USD 500,USD 500,USD,1',
    '2026-02-01T09:00:00.000Z,EXMPL,STOCK SPLIT,9,,,USD,1', // 10-for-1: more shares added than were held
    '2026-02-02T14:30:00.000Z,REVRS,BUY - MARKET,10,USD 10,USD 100,USD,1',
    '2026-02-03T09:00:00.000Z,REVRS,STOCK SPLIT,-8,,,USD,1', // 1-for-5
    '2026-02-04T14:30:00.000Z,GHOST,SELL - MARKET,2,USD 10,USD 20,USD,1',
  ];
  const parsed = parseRevolutStatement(await readStatementFile(csv(rows)), { archive });
  assert.equal(parsed.errors.length, 0);
  const { details } = fromHistory({ activities: parsed.entries.map(e => e.record) }, { currency: 'USD' });
  const held = symbol => details.positions.find(p => p.symbol === symbol);
  assert.deepEqual([held('EXMPL').quantity, held('EXMPL').invested], ['10', '500.00']);
  assert.deepEqual([held('REVRS').quantity, held('REVRS').invested], ['2', '100.00']);
  assert.equal(held('GHOST'), undefined);
  assert.match(details.warnings.join(' '), /Sold more than was bought for GHOST/);
});

test('a file-only Revolut source: create, import, re-import, never sync', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const sources = createSources(store, { fx });
    const statements = createStatements(store);
    const c = await sources.connect({ providerId: 'revolut', label: 'Revolut Invest', currency: 'USD' });
    assert.equal(c.next, 'import');
    assert.equal(c.fileOnly, true);
    const account = () => store.accounts().accounts.find(a => a.source?.connectionId === c.id);
    assert.equal(account().amount, '0.00');
    assert.equal(account().kind, 'Investments');

    const importFile = async rows => {
      const preview = await statements.preview({ archiveId: c.archiveId, ...csv(rows) });
      const result = statements.apply({ previewId: preview.id });
      await sources.rebuild(result.archiveId);
      return result;
    };
    // Two overlapping statements, imported newest first.
    const later = await importFile(ROWS.slice(3));
    assert.equal(later.added, ROWS.length - 3);
    const all = await importFile(ROWS);
    assert.equal(all.added, 3);
    assert.equal(all.duplicates, ROWS.length - 3);
    assert.equal(account().amount, '1051.35');

    const details = await sources.details({ connectionId: c.id });
    assert.equal(details.positions[0].invested, '100.00');
    assert.equal(details.trades.length, 1);
    assert.equal(details.activities.length, ROWS.length);

    await assert.rejects(sources.sync({ connectionId: c.id }), /importing statements/);
    const scheduler = createScheduler({ store, sources });
    assert.equal(scheduler.nextSync(store.sources.get(c.id)), null);

    // Renaming follows everywhere, like any source.
    sources.configure({ connectionId: c.id, label: 'Stocks' });
    assert.equal(account().name, 'Stocks');
  }));

test('importing a statement asks for price history from each symbol’s first trade, without waiting for it', async () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const tracked = [];
    let synced = 0;
    const priceHistory = {
      track: (...args) => tracked.push(args),
      sync: async () => void synced++,
      summary: () => null,
    };
    const sources = createSources(store, { fx, priceHistory });
    const statements = createStatements(store);
    const c = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'USD' });
    const preview = await statements.preview({ archiveId: c.archiveId, ...csv(ROWS) });
    await sources.rebuild(statements.apply({ previewId: preview.id }).archiveId);
    assert.ok(
      tracked.some(t => t[0] === 'EXMPL' && t[2] === '2026-01-03'),
      'from the first trade',
    );
    assert.equal(synced, 1);
  }));

test('file-only sources need an empty workspace and a known currency', async () =>
  setup(async store => {
    const sources = createSources(store, { fx });
    await assert.rejects(sources.connect({ providerId: 'revolut', label: 'R', currency: 'USD' }), /empty workspace/);
    store.save(emptyWorkspace());
    await assert.rejects(sources.connect({ providerId: 'revolut', label: 'R', currency: 'XXX' }), /currency/);
  }));

test('a dividend taken back lowers income and cash, and yen have no decimals', () => {
  const rows = [
    ['Date', 'Ticker', 'Type', 'Quantity', 'Price per share', 'Total Amount', 'Currency'],
    ['2026-01-02T10:00:00Z', '', 'CASH TOP-UP', '', '', '¥1000', 'JPY'],
    ['2026-01-03T10:00:00Z', 'EXA', 'DIVIDEND', '', '', '¥50', 'JPY'],
    ['2026-01-04T10:00:00Z', 'EXA', 'DIVIDEND', '', '', '-¥50', 'JPY'],
  ];
  const file = { fingerprint: 'x', sheets: [{ name: 'a', rows }] };
  const { entries, errors } = parseRevolutStatement(file, { archive: { externalAccountId: 'x:JPY' } });
  assert.deepEqual(errors, []);
  assert.deepEqual(
    entries.map(e => e.record.amount),
    ['1000', '50', '-50'],
  );
  assert.equal(fromHistory({ activities: entries.map(e => e.record) }, { currency: 'JPY' }).cash, '1000');
});

test('a dividend taken back but saved as received is put right by importing the statement again', () =>
  setup(async store => {
    store.save(emptyWorkspace());
    const sources = createSources(store, { fx });
    const statements = createStatements(store);
    const c = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'USD' });
    const file = csv(['2026-02-01T10:00:00.000Z,EXMPL,DIVIDEND,,,USD -3,USD,1.10']);
    const first = await statements.preview({ archiveId: c.archiveId, ...file });
    const { record } = first.rows[0];
    assert.equal(record.amount, '-3.00');
    store.history.put(c.archiveId, 'activity', { ...record, amount: '3.00' }, { type: 'statement' });
    const again = await statements.preview({ archiveId: c.archiveId, ...file });
    assert.deepEqual([again.counts.conflicts, again.counts.duplicates], [0, 1]);
    statements.apply({ previewId: again.id });
    const amounts = () => store.history.records(c.archiveId, 'activity').map(r => r.record.amount);
    assert.deepEqual(amounts(), ['-3.00']);
    // The other way round, or another amount, still asks.
    assert.equal(store.history.put(c.archiveId, 'activity', { ...record, amount: '3.00' }), 'conflict');
    assert.equal(store.history.put(c.archiveId, 'activity', { ...record, amount: '-4.00' }), 'conflict');
  }));

test('holdings are valued exactly, so a fractional quote keeps its cent', () => {
  const activities = [
    { kind: 'Deposit', date: '2026-01-01', amount: '10.00' },
    { kind: 'TradeOpen', date: '2026-01-02', symbol: 'EXA', quantity: '1', amount: '-1.00' },
  ];
  const { value, details } = fromHistory(
    { activities },
    { currency: 'USD', prices: { EXA: { price: '1.005', date: '2026-01-03' } } },
  );
  assert.equal(value, '10.01');
  assert.equal(details.positions[0].pnl, '0.01');
});

test('a sale without its purchase means closed trades are not complete', () => {
  const sale = {
    kind: 'TradeClose',
    date: '2026-01-02',
    symbol: 'EXA',
    quantity: '1',
    amount: '10.00',
    externalId: 's',
  };
  const incomplete = fromHistory({ activities: [sale] }, { currency: 'USD' });
  assert.equal(incomplete.details.coverage.closedTradesComplete, false);
  const buy = { kind: 'TradeOpen', date: '2026-01-01', symbol: 'EXA', quantity: '1', amount: '-5.00' };
  assert.equal(
    fromHistory({ activities: [buy, sale] }, { currency: 'USD' }).details.coverage.closedTradesComplete,
    true,
  );
});

test('a split larger than the holding keeps every share', () => {
  const activities = [
    { kind: 'TradeOpen', date: '2026-01-01', symbol: 'EXA', quantity: '10', amount: '-100.00' },
    { kind: 'Adjustment', split: true, date: '2026-01-02', symbol: 'EXA', quantity: '30', amount: '0' },
  ];
  assert.equal(fromHistory({ activities }, { currency: 'USD' }).details.positions[0].quantity, '40');
});
