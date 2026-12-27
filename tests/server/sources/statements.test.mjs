// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro statements: reading trades and cash, and importing them once beside what the API gave.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import ExcelJS from 'exceljs';
import { default as JSZip } from 'jszip';

import { normalizeTrades } from '../../../server/connectors/etoro/details.mjs';
import { parseStatementSheets } from '../../../server/connectors/etoro/statement.mjs';
import { readStatementFile, statementDate, statementNumber } from '../../../server/sources/files.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { createStatements } from '../../../server/sources/statements.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { recordsAgree } from '../../../server/storage/history.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { tradeFixture } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
import { until } from '../../lib/until.mjs';

const closedHeaders = [
  'Position ID',
  'Action',
  'Long / Short',
  'Amount',
  'Units / Contracts',
  'Open Date',
  'Close Date',
  'Leverage',
  'Profit(USD)',
  'Spread Fees (USD)',
];
async function statementFixture() {
  const w = new ExcelJS.Workbook(),
    closed = w.addWorksheet('Closed Positions');
  closed.addRow(closedHeaders);
  closed.addRow([300, 'Buy EXMPL', 'Long', 100, 2, '01/01/2026 12:00:00', '01/06/2026 12:00:00', 1, 25, 0.25]);
  closed.addRow([401, 'Buy OLDER', 'Long', 50, 1, '01/01/2020 12:00:00', '15/03/2021 12:00:00', 1, 12.5, 0.1]);
  const activity = w.addWorksheet('Account Activity');
  activity.addRow([
    'Date',
    'Type',
    'Details',
    'Amount',
    'Units',
    'Realized Equity Change',
    'Realized Equity',
    'Balance',
    'Position ID',
  ]);
  activity.addRow(['01/01/2020 12:00:00', 'Deposit', 'Initial funding', 500, '-', 500, 500, 500, '-']);
  activity.addRow(['02/01/2020 12:00:00', 'Dividend', 'OLDER/USD', 1.25, '-', 1.25, 501.25, 501.25, 401]);
  activity.addRow(['03/01/2020 12:00:00', 'Overnight fee', 'Daily', -0.1, '-', -0.1, 501.15, 501.15, 401]);
  const summary = w.addWorksheet('Financial Summary');
  summary.addRow(['Not imported']);
  summary.getCell('A2').value = { formula: 'SUM(1,2)', result: 3 };
  return { fileName: 'synthetic-etoro.xlsx', content: Buffer.from(await w.xlsx.writeBuffer()).toString('base64') };
}
async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'olvos-statement-')),
    store = createStore(dir);
  try {
    await fn(store);
  } finally {
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
}

const empty = { version: 1, demo: false, accounts: [], transactions: [] };
test('English XLSX statements parse trades and cash movements without summing summary tabs', async () => {
  const file = await readStatementFile(await statementFixture()),
    parsed = parseStatementSheets(file);
  assert.equal(parsed.entries.length, 5);
  assert.equal(parsed.errors.length, 0);
  assert.ok(parsed.ignored.includes('Financial Summary'));
  const old = parsed.entries.find(e => e.record.positionId === '401' && e.kind === 'trade');
  assert.equal(old.record.closedAt, '2021-03-15T12:00:00.000Z');
  assert.equal(old.record.pnl, '12.50');
  assert.equal(old.record.feeBreakdown.spread, '0.10');
  assert.equal(parsed.entries.find(e => e.record.kind === 'Fee').record.amount, '-0.10');
  // A file with its Closed Positions table vouches for the positions closed in its period.
  assert.equal(parsed.closedPositions, true);
});
test('the Closed Positions Type column says whether a position held the asset or a CFD', async () => {
  const csv =
    'Position ID,Action,Long / Short,Amount,Units / Contracts,Open Date,Close Date,Leverage,Profit(USD),Type\n' +
    '501,Buy EXMPL,Long,100,2,01/01/2026 12:00:00,01/06/2026 12:00:00,1,25,Stocks\n' +
    '502,Buy GOLD,Long,100,1,01/01/2026 12:00:00,01/06/2026 12:00:00,1,5,CFD';
  const parsed = parseStatementSheets(
    await readStatementFile({ fileName: 'closed.csv', content: Buffer.from(csv).toString('base64'), delimiter: ',' }),
  );
  assert.deepEqual(
    parsed.entries.map(e => [e.record.assetClass, e.record.holding]),
    [
      ['Stocks', 'asset'],
      ['CFD', 'cfd'],
    ],
  );
  assert.equal(parsed.closedPositions, true);
  const activity = parseStatementSheets(
    await readStatementFile({
      fileName: 'activity.csv',
      content: Buffer.from('Date,Type,Details,Amount\n01/01/2020,Deposit,Funding,100').toString('base64'),
      delimiter: ',',
    }),
  );
  assert.equal(activity.closedPositions, false);
});
test('date, decimal and CSV formats are explicit and reject ambiguous invalid values', async () => {
  assert.equal(statementDate('04/03/2020', 'dmy'), '2020-03-04T00:00:00.000Z');
  assert.equal(statementDate('04/03/2020', 'mdy'), '2020-04-03T00:00:00.000Z');
  assert.throws(() => statementDate('31/02/2020'));
  assert.equal(statementNumber('1.234,56', 'comma'), '1234.56');
  assert.equal(statementNumber('(1,234.56)', 'dot'), '-1234.56');
  assert.throws(() => statementNumber('1.234,56', 'dot'));
  const csv = 'Date;Type;Details;Amount;Balance\n01/01/2020;Deposit;Funding;100,50;100,50';
  const parsed = parseStatementSheets(
    await readStatementFile({ fileName: 'activity.csv', content: Buffer.from(csv).toString('base64'), delimiter: ';' }),
    { numberFormat: 'comma' },
  );
  assert.equal(parsed.entries[0].record.amount, '100.50');
});
test('statement import deduplicates API overlap, extends old history and leaves financial snapshots unchanged', async () =>
  setup(async store => {
    const archiveId = store.history.ensure('etoro', 'sample:USD', 'Synthetic');
    store.history.put(
      archiveId,
      'trade',
      { ...normalizeTrades(tradeFixture())[0], name: 'Example Index Fund', symbol: 'EXMPL' },
      { type: 'api' },
    );
    const statements = createStatements(store),
      before = JSON.stringify(store.get()),
      input = { ...(await statementFixture()), archiveId };
    const preview = await statements.preview(input);
    assert.equal(preview.counts.new, 4);
    assert.equal(preview.counts.duplicates, 1);
    const result = statements.apply({ previewId: preview.id });
    assert.equal(result.added, 4);
    assert.equal(result.duplicates, 1);
    assert.equal(store.history.records(archiveId, 'trade').length, 2);
    assert.equal(store.history.records(archiveId, 'activity').length, 3);
    assert.equal(JSON.stringify(store.get()), before);
    const again = await statements.preview(input);
    assert.equal(again.counts.new, 0);
    assert.equal(statements.apply({ previewId: again.id }).added, 0);
    assert.equal(store.history.compose(archiveId).coverage.from, '2020-01-01');
    assert.equal(store.history.compose(archiveId).imports.length, 2);
  }));
test('conflicting and unknown rows require explicit skipping; saved data is never overwritten', async () =>
  setup(async store => {
    const archiveId = store.history.ensure('etoro', 'sample:USD', 'Synthetic'),
      trade = { ...normalizeTrades(tradeFixture())[0], name: 'Example Index Fund', symbol: 'EXMPL' };
    store.history.put(archiveId, 'trade', trade, { type: 'api' });
    const csv = `${closedHeaders.join(
      ',',
    )}\n300,Buy EXMPL,Long,100,2,01/01/2026 12:00:00,01/06/2026 12:00:00,1,99,0.25\n402,Buy OLDER,Long,50,1,01/01/2020,15/03/2021,1,10,0.1`;
    const statements = createStatements(store),
      preview = await statements.preview({
        archiveId,
        fileName: 'conflict.csv',
        content: Buffer.from(csv).toString('base64'),
      });
    assert.equal(preview.counts.conflicts, 1);
    assert.throws(() => statements.apply({ previewId: preview.id }), /explicitly choose/);
    const result = statements.apply({ previewId: preview.id, skipProblems: true });
    assert.equal(result.added, 1);
    assert.equal(result.skipped, 1);
    assert.equal(
      store.history.records(archiveId, 'trade').find(r => r.record.positionId === '300').record.pnl,
      '25.00',
    );
    const invalid = await statements.preview({
      archiveId,
      fileName: 'unknown.csv',
      content: Buffer.from('Date,Type,Details,Amount\n01/01/2020,Mystery event,Unknown,1').toString('base64'),
    });
    assert.equal(invalid.counts.invalid, 1);
    assert.throws(() => statements.apply({ previewId: invalid.id }), /explicitly choose/);
  }));
test('formulas in transaction rows are reported and failed imports roll back the entire batch', async () =>
  setup(async store => {
    const archiveId = store.history.ensure('etoro', 'sample:USD', 'Synthetic'),
      w = new ExcelJS.Workbook(),
      s = w.addWorksheet('Account Activity');
    s.addRow(['Date', 'Type', 'Details', 'Amount']);
    s.addRow(['01/01/2020', 'Deposit', 'Funding', { formula: '1+1', result: 2 }]);
    const parsed = parseStatementSheets(
      await readStatementFile({
        fileName: 'formula.xlsx',
        content: Buffer.from(await w.xlsx.writeBuffer()).toString('base64'),
      }),
    );
    assert.equal(parsed.errors.length, 1);
    assert.equal(parsed.entries.length, 0);
    const statements = createStatements(store),
      p = await statements.preview({ ...(await statementFixture()), archiveId });
    const old = store.history.receipt;
    store.history.receipt = () => {
      throw Error('Disk failure');
    };
    assert.throws(() => statements.apply({ previewId: p.id }), /Disk failure/);
    store.history.receipt = old;
    assert.equal(store.history.records(archiveId, 'trade').length, 0);
    assert.equal(store.history.records(archiveId, 'activity').length, 0);
  }));
// eToro's real exports use x:-prefixed XML, absolute part paths and table parts, which ExcelJS cannot read directly.
async function etoroStyle(fixture) {
  const zip = await JSZip.loadAsync(Buffer.from(fixture.content, 'base64'));
  for (const name of Object.keys(zip.files)) {
    const file = zip.file(name);
    if (!file) continue;
    let xml = await file.async('string');
    if (name.endsWith('.rels')) {
      xml = xml.replace(
        /Target="(?!\/|https?:)([^"]*)"/g,
        (_, t) => `Target="/${name.startsWith('xl/') ? 'xl/' : ''}${t}"`,
      );
    } else if (/^xl\/(workbook|sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) {
      xml = xml
        .replace(/<(\/?)([A-Za-z]\w*)(?=[\s>/])/g, '<$1x:$2')
        .replace(/<x:\?/g, '<?')
        .replace(/xmlns="/, 'xmlns:x="');
    }
    zip.file(name, xml);
  }
  zip.file(
    'xl/tables/table1.xml',
    '<x:table xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T1" ref="A1:B2"/>',
  );
  return { ...fixture, content: (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64') };
}
test('eToro-style workbooks (prefixed XML, absolute paths, tables) parse like plain ones', async () => {
  const fixture = await statementFixture(),
    styled = await etoroStyle(fixture);
  assert.match(Buffer.from(styled.content, 'base64').toString('latin1'), /xl\/tables\/table1\.xml/);
  const plain = parseStatementSheets(await readStatementFile(fixture)),
    parsed = parseStatementSheets(await readStatementFile(styled));
  assert.equal(parsed.entries.length, plain.entries.length);
  assert.deepEqual(
    parsed.entries.map(e => e.record),
    plain.entries.map(e => e.record),
  );
});
test('copy portfolio moves, staking and spread rows are classified instead of rejected', async () => {
  const w = new ExcelJS.Workbook(),
    s = w.addWorksheet('Account Activity');
  s.addRow(['Date', 'Type', 'Details', 'Amount', 'Position ID']);
  for (const [type, amount] of [
    ['Start Copy', -500],
    ['Stop Copy', 480],
    ['Account balance to mirror', -20],
    ['Staking', 1.16],
    ['Opening and Closing Spread', -1],
  ]) {
    s.addRow(['05/10/2026 00:05:00', type, 'Example', amount, '-']);
  }
  const parsed = parseStatementSheets(
    await readStatementFile({
      fileName: 'a.xlsx',
      content: Buffer.from(await w.xlsx.writeBuffer()).toString('base64'),
    }),
  );
  assert.equal(parsed.errors.length, 0);
  assert.deepEqual(
    parsed.entries.map(e => e.record.kind),
    ['CopyTransfer', 'CopyTransfer', 'CopyTransfer', 'Staking', 'Fee'],
  );
});
test('API trades with millisecond timestamps match the same statement trade', async () => {
  const api = {
    positionId: '1',
    invested: '100.00',
    pnl: '-0.67',
    currency: 'USD',
    direction: 'Long',
    openedAt: '2026-10-06T08:29:20.570Z',
    closedAt: '2026-10-19T13:42:07.570Z',
    quantity: '0.460935',
    fees: '0.00',
  };
  const statement = { ...api, openedAt: '2026-10-06T08:29:20.000Z', closedAt: '2026-10-19T13:42:07.000Z', fees: null };
  assert.equal(recordsAgree('trade', api, statement), true);
  assert.equal(recordsAgree('trade', api, { ...statement, openedAt: '2026-10-06T08:29:21.000Z' }), false);
});

test('a statement revaluation waiting on quotes writes nothing once the data is erased', () =>
  withStore(async store => {
    store.save(empty);
    let release;
    const prices = {
      enabled: () => true,
      quotes: () =>
        new Promise(resolve => {
          release = () => resolve({});
        }),
    };
    const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };
    const sources = createSources(store, { fx, prices });
    const c = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'USD' });
    const header = 'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate';
    const rows = [
      header,
      '2026-01-01T09:00:00.000Z,,CASH TOP-UP,,,USD 100,USD,1',
      '2026-01-02T09:00:00.000Z,EXA,BUY - MARKET,1,USD 10,USD 10,USD,1',
    ];
    const statements = createStatements(store);
    const preview = await statements.preview({
      archiveId: c.archiveId,
      fileName: 'synthetic.csv',
      content: Buffer.from(rows.join('\n')).toString('base64'),
    });
    const { archiveId } = statements.apply({ previewId: preview.id });
    const running = sources.rebuild(archiveId);
    await until(() => release, 'the prices asked for');
    store.erase();
    release();
    await running;
    assert.deepEqual(store.get().accounts, []);
    assert.deepEqual(store.sources.list(), []);
    assert.equal(store.sources.details(c.id) ?? null, null);
  }));

test('a statement source with no activity never blocks a backup', () =>
  withStore(async store => {
    store.save(empty);
    const fx = { toEUR: async () => ({ fx: '1', fxDate: '2026-10-28', fxProvider: 'test' }) };
    const sources = createSources(store, { fx });
    const c = await sources.connect({ providerId: 'revolut', label: 'Stocks', currency: 'EUR' });
    await sources.rebuild(c.archiveId);
    const password = 'synthetic-backup-password';
    const backups = createBackups(store);
    const backup = await backups.export({ password });
    assert.equal((await backups.inspect({ backup, password })).summary.connections, 1);
  }));
