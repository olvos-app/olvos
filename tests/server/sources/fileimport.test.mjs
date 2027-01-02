// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Bank files (CSV, OFX, QIF, CAMT.053): reading them in local styles, and importing without duplicates.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { guessDates, readDate, readFile, readNumber } from '../../../server/sources/fileformats.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

// Synthetic statements: invented merchants, references and amounts.
const OFX_V1 = `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260305120000<TRNAMT>-42.50<FITID>F1<NAME>QORVEX &amp; SONS
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260306<TRNAMT>1500.00<FITID>F2<NAME>ACME PAY<MEMO>March
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const OFX_V2 = `<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><STMTTRN><DTPOSTED>20260305</DTPOSTED><TRNAMT>-7.00</TRNAMT><FITID>X9</FITID><NAME>CORNER CAFE</NAME></STMTTRN></OFX>`;
const QIF = `!Type:Bank
D3/15'26
T-1,250.00
PVELDA RENT
MMarch rent
LHousing
^
D3/16'26
T-200.00
L[Savings]
PTo savings
^
`;
const CAMT = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Ntry><Amt Ccy="EUR">19.99</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-04-01</Dt></BookgDt><AcctSvcrRef>REF1</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>NORVIK STREAM</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">100.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-04-02</Dt></BookgDt><AcctSvcrRef>REF2</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Dbtr><Nm>A FRIEND</Nm></Dbtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2026-04-03</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
const YNAB = `"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"
"Checking","","03/15/2026","QORVEX","Food: Groceries","Food","Groceries","","€30.00","€0.00","Cleared"
"Checking","","03/16/2026","Transfer : Savings","","","","","€100.00","€0.00","Cleared"
"Savings","","03/16/2026","Transfer : Checking","","","","","€0.00","€100.00","Cleared"`;
const ACTUAL = `Account,Date,Payee,Notes,Category,Amount,Split_Amount,Cleared
Main,2026-03-15,QORVEX,weekly,Groceries,-30.00,0,Cleared
Main,2026-03-20,ACME PAY,,Salary,2000.00,0,Cleared`;
const BANK = `Account statement,,,
Generated,2026-05-01,,
Booking date;Details;Money out;Money in
31.03.2026;QORVEX MARKET;1.234,56;
01.04.2026;ACME PAY;;2.000,00`;

const rowsOf = (name, text) => {
  const file = readFile(name, text);
  return file.read ? file.read(file.mapping) : file.rows;
};

test('numbers and dates in every local style', () => {
  assert.equal(readNumber('1.234,56', ','), 1234.56);
  assert.equal(readNumber('1,234.56'), 1234.56);
  assert.equal(readNumber('(12.34)'), -12.34);
  assert.equal(readNumber('12.34-'), -12.34);
  assert.equal(readNumber('-€5.00'), -5);
  for (const minus of ['–12.34', '12.34−', '12.34- €', '12.34 €-']) assert.equal(readNumber(minus), -12.34, minus);
  assert.equal(readNumber('CHF 5.–'), 5, 'a dash after the decimal mark means no cents');
  assert.equal(readNumber(''), null);
  assert.deepEqual(guessDates(['31/03/2026']), { dates: 'dmy', sure: true });
  assert.deepEqual(guessDates(['03/31/2026']), { dates: 'mdy', sure: true });
  assert.equal(guessDates(['03/04/2026']).sure, false);
  assert.equal(readDate('31.03.2026', 'dmy'), '2026-03-31');
  assert.equal(readDate("3/15'26", 'mdy'), '2026-03-15');
  assert.equal(readDate('2026-02-30', 'ymd'), null);
});

test('OFX: old and new styles', () => {
  const rows = rowsOf('a.ofx', OFX_V1);
  assert.deepEqual(rows[0], {
    currency: 'EUR',
    date: '2026-03-05',
    description: 'QORVEX & SONS',
    amount: -42.5,
    externalId: 'F1',
  });
  assert.equal(rows[1].description, 'ACME PAY March');
  assert.equal(readFile('a.ofx', OFX_V1).currency, 'EUR');
  assert.equal(rowsOf('b.qfx', OFX_V2)[0].amount, -7);
});

test('QIF: payee, category and transfers', () => {
  const rows = rowsOf('a.qif', QIF);
  assert.equal(rows[0].date, '2026-03-15');
  assert.equal(rows[0].amount, -1250);
  assert.equal(rows[0].category, 'Housing');
  assert.equal(rows[0].note, 'March rent');
  assert.equal(rows[1].kind, 'Transfer');
});

test('QIF of several accounts: each payment goes where its account was chosen', () =>
  withImporter((importer, store) => {
    // As Quicken writes it: the list of accounts first (their descriptions are no dates), then each with its payments.
    const text = `!Option:AutoSwitch
!Account
NChecking
DEveryday money
TBank
^
NSavings
TBank
^
!Clear:AutoSwitch
!Account
NChecking
TBank
^
!Type:Bank
D12/15'26
T-10.00
PShop
^
!Account
NSavings
TBank
^
!Type:Bank
D12/16'26
T200.00
PSalary
^
!Type:Cat
NFood
D1/1'26
TX
^
`;
    const file = readFile('accounts.qif', text);
    assert.equal(file.statement, undefined, 'no one account’s statement');
    assert.deepEqual(
      file.read(file.mapping).map(r => [r.account, r.description, r.amount]),
      [
        ['Checking', 'Shop', -10],
        ['Savings', 'Salary', 200],
      ],
    );
    const input = { name: 'accounts.qif', text, accountId: 'a' };
    const preview = importer.preview(input);
    assert.deepEqual([preview.fileAccounts, preview.fresh, preview.ignored], [['Checking', 'Savings'], 0, 2]);
    const chosen = { ...input, accounts: { Checking: 'a', Savings: 'b' } };
    assert.equal(importer.commit(chosen).added, 2);
    assert.deepEqual(store.transactions.forAccount('b').map(t => t.description), ['Salary']); // prettier-ignore
    assert.equal(importer.commit(chosen).added, 0);
  }));

test('a QIF of several accounts makes no single new account', () =>
  withImporter(async (importer, store) => {
    const section = (name, payee) => `!Account\nN${name}\nTBank\n^\n!Type:Bank\nD12/15'26\nT-10.00\nP${payee}\n^\n`;
    const text = section('Checking', 'Shop') + section('Savings', 'Bank');
    const create = importer.create({ name: 'a.qif', text, accountName: 'New', currency: 'EUR' });
    await assert.rejects(create, /several accounts/);
    assert.equal(store.accounts().accounts.length, 2);
    // Two sections of one account are still one account, named by its header.
    const one = readFile('b.qif', section('Checking', 'Shop') + section('Checking', 'Bank'));
    assert.deepEqual([one.statement.name, one.read(one.mapping)[1].account], ['Checking', undefined]);
  }));

test('CAMT.053: booked entries only, with the other party’s name', () => {
  const rows = rowsOf('a.xml', CAMT);
  assert.deepEqual(
    rows.map(r => [r.description, r.amount, r.externalId]),
    [
      ['NORVIK STREAM', -19.99, 'REF1'],
      ['A FRIEND', 100, 'REF2'],
    ],
  );
});

test('YNAB and Actual: recognised, with accounts and transfers', () => {
  assert.equal(readFile('x.csv', YNAB).format, 'ynab');
  const rows = rowsOf('x.csv', YNAB);
  assert.deepEqual([rows[0].account, rows[0].amount, rows[0].date], ['Checking', -30, '2026-03-15']);
  assert.equal(rows[1].kind, 'Transfer');
  assert.equal(rows[2].amount, 100);
  assert.equal(readFile('y.csv', ACTUAL).format, 'actual');
  assert.equal(rowsOf('y.csv', ACTUAL)[1].amount, 2000);
});

test('any bank CSV: preamble, semicolons, separate columns, local numbers', () => {
  const file = readFile('bank.csv', BANK);
  assert.equal(file.format, 'csv');
  assert.deepEqual(file.mapping.debit, 'Money out');
  const rows = file.read(file.mapping);
  assert.deepEqual([rows[0].date, rows[0].amount], ['2026-03-31', -1234.56]);
  assert.equal(rows[1].amount, 2000);
});

test('quoted separators and invalid dates: nothing half-read', () => {
  const file = readFile(
    'a.csv',
    'date,description,amount\n2026-10-01,"Lunch, cafe",-12.50\n2026-02-30,Impossible,-1.00',
  );
  const rows = file.read(file.mapping);
  assert.equal(rows[0].description, 'Lunch, cafe');
  assert.equal(rows[1].date, null, 'reported as unreadable, not imported');
});

test('helpful answers for files that can’t be read', () => {
  assert.throws(() => readFile('a.xlsx', 'PK\u0003\u0004'), /CSV first/);
  assert.throws(() => readFile('a.pdf', '%PDF-1.7'), /PDF/);
  assert.throws(() => readFile('a.csv', '  '), /empty/);
});

async function withImporter(run, fx) {
  await withStore(async store => {
    const account = id => ({
      id,
      name: id,
      institution: 'X',
      kind: 'Cash',
      currency: 'EUR',
      amount: '100.00',
      asOf: '2026-01-01',
      fx: '1',
      fxDate: '2026-01-01',
    });
    store.save({ ...emptyWorkspace(), accounts: [account('a'), account('b')], transactions: [] });
    const categories = createCategorization(store);
    await run(createImporter(store, categories, fx), store);
  });
}

test('preview saves nothing; commit adds; importing again adds nothing', () =>
  withImporter((importer, store) => {
    const input = { name: 'a.ofx', text: OFX_V1, accountId: 'a' };
    const preview = importer.preview(input);
    assert.deepEqual([preview.formatName, preview.fresh, preview.existing], ['OFX/QFX statement', 2, 0]);
    // The days the new rows cover, so the page can open on them; none once nothing would be added.
    assert.deepEqual(preview.dates, { from: '2026-03-05', to: '2026-03-06' });
    assert.equal(store.transactions.count(), 0);
    assert.equal(importer.commit(input).added, 2);
    assert.ok(store.transactions.all().every(t => t.sourceEvidence?.origin === 'file'));
    assert.ok(store.backup.snapshot().records.some(r => r.kind === 'ledger'));
    const t = store.transactions.all()[0];
    assert.equal(t.kind, 'Expense');
    assert.ok(t.addedAt, 'new rows join the review queue');
    assert.deepEqual([importer.preview(input).fresh, importer.preview(input).existing], [0, 2]);
    assert.equal(importer.preview(input).dates, null);
    assert.equal(importer.commit(input).added, 0);
    assert.equal(store.transactions.count(), 2);
  }));

test('two equal payments on one day are both kept, even when imported twice', () =>
  withImporter((importer, store) => {
    const text = 'date,description,amount\n2026-03-01,COFFEE,-3.00\n2026-03-01,COFFEE,-3.00';
    const input = { name: 'a.csv', text, accountId: 'a' };
    assert.equal(importer.commit(input).added, 2);
    assert.equal(importer.commit(input).added, 0);
    assert.equal(store.transactions.count(), 2);
  }));

test('several accounts in a file: each goes where chosen, the rest stay out', () =>
  withImporter((importer, store) => {
    const input = { name: 'y.csv', text: YNAB, accountId: 'a' };
    const first = importer.preview(input);
    assert.deepEqual(first.fileAccounts, ['Checking', 'Savings']);
    assert.equal(first.fresh, 0, 'nothing until an account is chosen');
    assert.equal(first.ignored, 3);
    importer.commit({ ...input, accounts: { Checking: 'b' } });
    assert.deepEqual(
      store.transactions.all().map(t => [t.accountId, t.kind]),
      [
        ['b', 'Expense'],
        ['b', 'Transfer'],
      ],
    );
  }));

test('a bank’s column choices are remembered for its next file', () =>
  withImporter(importer => {
    const text = 'Dt,Label,Sum\n31/03/2026,SHOP,-5.00';
    const mapping = { date: 'Dt', description: 'Label', amount: 'Sum' };
    assert.equal(importer.preview({ name: 'a.csv', text, accountId: 'a' }).fresh, 0, 'unknown columns need a choice');
    importer.commit({ name: 'a.csv', text, accountId: 'a', mapping });
    const next = importer.preview({ name: 'b.csv', text: 'Dt,Label,Sum\n30/04/2026,SHOP,-6.00', accountId: 'a' });
    assert.equal(next.fresh, 1);
    assert.equal(next.mapping.amount, 'Sum');
  }));

test('warnings: bad rows are counted, another currency is named', () =>
  withImporter(importer => {
    const bad = importer.preview({
      name: 'a.csv',
      text: 'date,description,amount\nnot a date,X,1.00\n2026-03-01,Y,2.00',
      accountId: 'a',
    });
    assert.equal(bad.fresh, 1);
    assert.equal(bad.problemCount, 1);
    const usd = importer.preview({ name: 'a.ofx', text: OFX_V1.replace('EUR', 'USD'), accountId: 'a' });
    assert.equal(usd.currencyMismatch, 'USD');
  }));

test('amounts with a typo are named, never read as another amount', () =>
  withImporter((importer, store) => {
    const input = {
      name: 'typo.csv',
      text: 'date;description;amount\n2026-12-01;Typo;-1O0.00\n2026-12-02;Doubled;-1..23\n2026-12-03;Normal;-100.00\n',
      accountId: 'a',
    };
    const preview = importer.preview(input);
    assert.deepEqual([preview.fresh, preview.problemCount], [1, 2]);
    assert.equal(importer.commit(input).added, 1);
    assert.deepEqual(
      store.transactions.all().map(t => t.amount),
      ['100.00'],
    );
  }));

test('numbers: grouping only where thousands go, decoration only at the ends', () => {
  for (const bad of ['-1O0.00', '1..23', '1.2.3', '12,34,56', '12 34', '12a', 'O100', '10 k', '2 Mio.', '1,234.5.6']) {
    assert.equal(readNumber(bad), null, bad);
  }
  const good = {
    '1,234,567.89': 1234567.89,
    '1.234.567,89': 1234567.89,
    '1,23,456.78': 123456.78,
    '1 234 567,89': 1234567.89,
    "1'234.50": 1234.5,
    '(12.34)': -12.34,
    '12,00 DR': -12,
    '5.00 CR': 5,
    'EUR -12.00': -12,
    '-€12': -12,
    '12.34 USD': 12.34,
    'US$1,234.56': 1234.56,
    'R$ 1.234,56': 1234.56,
    'Rs. 12': 12,
    'S/ 12': 12,
    '1 234,56 Kč': 1234.56,
    '12,50 zł': 12.5,
    '1.234,56 руб': 1234.56,
    'R1,234.56': 1234.56,
    '1,234円': 1234,
  };
  for (const [text, value] of Object.entries(good)) assert.equal(readNumber(text), value, text);
});

async function withCard(run) {
  await withStore(async store => {
    const card = {
      id: 'card',
      name: 'Card',
      institution: 'X',
      kind: 'Debt',
      currency: 'EUR',
      amount: '100.00',
      asOf: '2026-01-01',
      fx: '1',
      fxDate: '2026-01-01',
    };
    const synced = [
      {
        id: 's1',
        accountId: 'card',
        date: '2026-03-10',
        description: 'POS QORVEX 1234',
        amount: '20.00',
        kind: 'Expense',
        category: 'Groceries',
        externalId: 'bank-1',
      },
      {
        id: 's2',
        accountId: 'card',
        date: '2026-03-12',
        description: 'WAITING',
        amount: '9.00',
        kind: 'Expense',
        category: 'Groceries',
        externalId: 'bank-2',
        pending: true,
      },
    ];
    store.save({ ...emptyWorkspace(), accounts: [card], transactions: synced });
    await run(createImporter(store, createCategorization(store)), store);
  });
}
const statement =
  'Date,Details,Amount\n2026-03-12,QORVEX MARKET,20.00\n2026-03-12,QORVEX MARKET,20.00\n2026-03-20,NORD FUEL,40.00\n2026-03-12,PENDING SHOP,9.00\n2026-03-25,PAYMENT THANK YOU,-69.00';

test('card statement: purchases read as spending, and one already synced isn’t added twice', () =>
  withCard((importer, store) => {
    const input = { name: 'card.csv', text: statement, accountId: 'card' };
    const preview = importer.preview(input);
    assert.equal(preview.flipped, true, 'mostly positive on a card means purchases');
    assert.equal(preview.overlaps, 1, 'one stored row answers for one statement row');
    assert.equal(preview.fresh, 4);
    assert.equal(preview.sample[0].kind, 'Expense');
    assert.equal(preview.sample.filter(r => r.description === 'QORVEX MARKET').length, 1, 'only what will be added');
    const result = importer.commit(input);
    assert.deepEqual([result.added, result.skipped], [4, 1]);
    assert.equal(store.transactions.all().filter(t => t.description === 'QORVEX MARKET').length, 1);
    const paid = store.transactions.all().find(t => t.description === 'PAYMENT THANK YOU');
    assert.deepEqual([paid.kind, paid.category], ['Transfer', 'Card repayment'], 'a repayment is no income');
    assert.equal(importer.preview(input).fresh, 0, 'importing again adds nothing');
  }));

test('card statement: a repayment is a transfer too when the file already shows purchases as negative', () =>
  withCard((importer, store) => {
    const text = 'Date,Details,Amount\n2026-04-02,NORD FUEL,-40.00\n2026-04-03,CAFE,-4.50\n2026-04-20,THANK YOU,44.50';
    const input = { name: 'april.csv', text, accountId: 'card' };
    assert.equal(importer.preview(input).flipped, false);
    importer.commit(input);
    const rows = store.transactions.all().filter(t => t.date.startsWith('2026-04'));
    assert.deepEqual(rows.map(t => [t.amount, t.kind]).sort(), [
      ['4.50', 'Expense'],
      ['40.00', 'Expense'],
      ['44.50', 'Transfer'],
    ]);
    assert.equal(rows.find(t => t.kind === 'Transfer').category, 'Card repayment');
  }));

test('card statement: a repayment an earlier version saved as income isn’t added again', () =>
  withCard((importer, store) => {
    const old = {
      id: 'old',
      accountId: 'card',
      date: '2026-03-25',
      description: 'PAYMENT THANK YOU',
      amount: '69.00',
      kind: 'Income',
      category: 'Uncategorized',
      sourceEvidence: { origin: 'file', date: '2026-03-25', amount: '69.00', currency: 'EUR' },
    };
    store.transactions.insert([old]);
    const repaid = () => store.transactions.all().filter(t => t.amount === '69.00').length;
    importer.commit({ name: 'card.csv', text: statement, accountId: 'card' });
    assert.equal(repaid(), 1, 'the same file');
    const reworded = statement.replace('PAYMENT THANK YOU', 'THANKS FOR PAYING');
    importer.commit({ name: 'card-2.csv', text: reworded, accountId: 'card' });
    assert.equal(repaid(), 1, 'another export of the same weeks');
  }));

test('back-to-back statements keep every payment: last file’s rows aren’t taken as already synced', () =>
  withCard(importer => {
    const first = 'Date,Details,Amount\n2026-09-29,GYM,30.00\n2026-09-30,CAFE,4.50';
    importer.commit({ name: 'sep.csv', text: first, accountId: 'card' });
    const second = 'Date,Details,Amount\n2026-10-01,BOOKSHOP,30.00\n2026-10-02,BAKERY,4.50\n2026-10-03,GROCER,55.00';
    const input = { name: 'oct.csv', text: second, accountId: 'card' };
    assert.deepEqual([importer.preview(input).fresh, importer.preview(input).overlaps], [3, 0]);
    assert.deepEqual([importer.commit(input).added, importer.preview(input).fresh], [3, 0]);
    // The same weeks again, worded differently by another export: overlaps, for the person to decide.
    const again = 'Date,Details,Amount\n2026-10-01,BOOKSHOP LTD,30.00\n2026-10-02,THE BAKERY,4.50';
    assert.equal(importer.preview({ name: 'oct-2.csv', text: again, accountId: 'card' }).overlaps, 2);
  }));

test('card statement: the choices can be overruled', () =>
  withCard((importer, store) => {
    const input = { name: 'card.csv', text: statement, accountId: 'card' };
    assert.equal(importer.preview({ ...input, flip: false }).flipped, false);
    assert.equal(importer.preview({ ...input, keepOverlaps: true }).fresh, 5);
    importer.commit({ ...input, keepOverlaps: true });
    assert.equal(store.transactions.all().filter(t => t.description === 'QORVEX MARKET').length, 2);
  }));

test('card statement: other days, amounts and directions aren’t overlaps', () =>
  withCard(importer => {
    const far = 'Date,Details,Amount\n2026-03-20,X SHOP,20.00\n2026-03-10,Y SHOP,21.00';
    assert.equal(importer.preview({ name: 'a.csv', text: far, accountId: 'card' }).overlaps, 0);
  }));

test('a current account is never flipped, however positive its file', () =>
  withImporter(importer => {
    const preview = importer.preview({
      name: 'a.csv',
      text: 'Date,Details,Amount\n2026-03-20,PAY,20.00\n2026-03-21,PAY TWO,30.00',
      accountId: 'a',
    });
    assert.deepEqual([preview.flipped, preview.flippable], [false, false]);
  }));

const camtIn = (currency, ref) =>
  `<Stmt><Acct><Id><IBAN>XX00TEST${ref}</IBAN></Id><Ccy>${currency}</Ccy></Acct><Ntry><Amt Ccy="${currency}">42.50</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-04-01</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>NORVIK STREAM</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry></Stmt>`;
const camtFile = (...statements) =>
  `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>${statements.join('')}</BkToCstmrStmt></Document>`;

test('a statement in another currency is refused at import, never relabelled, and leaves nothing', () =>
  withImporter((importer, store) => {
    const input = { name: 'usd.xml', text: camtFile(camtIn('USD', 'U1')), accountId: 'a' };
    assert.equal(importer.preview(input).currencyMismatch, 'USD');
    assert.throws(() => importer.commit(input), /amounts are in USD, but a keeps EUR\. Nothing was imported/);
    assert.equal(store.transactions.count(), 0);
    assert.ok(!store.backup.snapshot().records.some(r => r.kind === 'ledger'));
  }));

test('in a file with several accounts, one in another currency refuses the whole import', () =>
  withImporter((importer, store) => {
    const text = camtFile(camtIn('EUR', 'E1'), camtIn('USD', 'U1'));
    const { fileAccounts } = importer.preview({ name: 'two.xml', text, accountId: 'a' });
    assert.equal(fileAccounts.length, 2);
    const input = {
      name: 'two.xml',
      text,
      accountId: 'a',
      accounts: { [fileAccounts[0]]: 'a', [fileAccounts[1]]: 'b' },
    };
    assert.equal(importer.preview(input).currencyMismatch, 'USD');
    assert.throws(() => importer.commit(input), /in USD, but b keeps EUR/);
    assert.equal(store.transactions.count(), 0);
  }));

test('the sample workspace takes no imported statement', () =>
  withImporter((importer, store) => {
    store.save({ ...store.get(), demo: true });
    const input = { name: 'a.ofx', text: OFX_V1, accountId: 'a' };
    assert.throws(() => importer.commit(input), /Start with your own data first/);
    assert.equal(store.transactions.count(), 0);
  }));

const ofxIn = (currency, id) =>
  `<STMTRS><CURDEF>${currency}<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260305<TRNAMT>-42.50<FITID>${id}<NAME>QORVEX</BANKTRANLIST></STMTRS>`;

test('an OFX download with statements in two currencies is refused, and one in a currency Olvos lacks too', () =>
  withImporter((importer, store) => {
    const two = `OFXHEADER:100\n<OFX>${ofxIn('EUR', 'O1')}${ofxIn('USD', 'O2')}</OFX>`;
    assert.throws(() => importer.commit({ name: 'two.ofx', text: two, accountId: 'a' }), /in USD, but a keeps EUR/);
    const odd = `OFXHEADER:100\n<OFX>${ofxIn('AED', 'O3')}</OFX>`;
    assert.equal(importer.preview({ name: 'odd.ofx', text: odd, accountId: 'a' }).currencyMismatch, 'AED');
    assert.throws(() => importer.commit({ name: 'odd.ofx', text: odd, accountId: 'a' }), /in AED, but a keeps EUR/);
    assert.equal(store.transactions.count(), 0);
  }));

test('a new account in a currency with no daily rate: retry only when a rate can come', async () =>
  withImporter(
    async (importer, store) => {
      const statement = currency => ({
        name: `${currency}.xml`,
        text: camtFile(camtIn(currency, `${currency}1`)),
        accountId: '__new',
        accountName: 'X',
        currency,
      });
      await assert.rejects(importer.create(statement('SEK')), error => {
        assert.equal(error.status, 503);
        assert.match(error.message, /No exchange rate for SEK right now\. Nothing was saved\. Try again later\./);
        return true;
      });
      await assert.rejects(importer.create(statement('NGN')), error => {
        assert.notEqual(error.status, 503);
        assert.match(error.message, /There is no daily exchange rate for NGN/);
        assert.doesNotMatch(error.message, /Try again later/);
        return true;
      });
      assert.equal(store.accounts().accounts.length, 2);
      assert.equal(store.transactions.count(), 0);
    },
    {
      toEUR: async currency => {
        throw Object.assign(Error(`No daily reference rate for ${currency}.`), {
          noRate: true,
          ...(currency === 'NGN' ? { never: true } : {}),
        });
      },
    },
  ));

test('a new account from a statement in a currency Olvos lacks, or in the sample, is refused and leaves nothing', async () =>
  withImporter(async (importer, store) => {
    const odd = {
      name: 'odd.xml',
      text: camtFile(camtIn('AED', 'A1')),
      accountId: '__new',
      accountName: 'X',
      currency: 'EUR',
    };
    await assert.rejects(importer.create(odd), /AED, which Olvos can’t keep yet/);
    store.save({ ...store.get(), demo: true });
    await assert.rejects(
      importer.create({ ...odd, text: camtFile(camtIn('EUR', 'E9')) }),
      /Start with your own data first/,
    );
    assert.equal(store.accounts().accounts.length, 2);
    assert.equal(store.transactions.count(), 0);
  }));

test('several accounts each in its own currency import when each goes to an account in it', () =>
  withImporter((importer, store) => {
    store.save({
      ...store.get(),
      accounts: store.get().accounts.map(a => (a.id === 'b' ? { ...a, currency: 'USD' } : a)),
    });
    const text = camtFile(camtIn('EUR', 'E1'), camtIn('USD', 'U1'));
    const { fileAccounts } = importer.preview({ name: 'two.xml', text, accountId: 'a' });
    const input = {
      name: 'two.xml',
      text,
      accountId: 'a',
      accounts: { [fileAccounts[0]]: 'a', [fileAccounts[1]]: 'b' },
    };
    assert.equal(importer.preview(input).currencyMismatch, null);
    assert.equal(importer.commit(input).added, 2);
  }));

test('amounts as banks write them: comma decimals in OFX, whole amounts grouped with dots, DR and CR', () => {
  assert.equal(readNumber('-25,50'), -25.5, 'a lone comma before two digits is a decimal comma');
  assert.equal(readNumber('-15.990', ','), -15990, 'in a decimal-comma file, a dot groups thousands');
  assert.equal(readNumber('1,234'), 1234);
  assert.equal(readNumber("1'234.50"), 1234.5);
  assert.equal(readNumber('1.234.567'), 1234567);
  assert.equal(readNumber('12,00 DR'), -12);
  assert.equal(readNumber('12,00 CR'), 12);
  assert.equal(readNumber('1e15'), null, 'scientific notation is no statement amount');
  const ofx = OFX_V1.replace('-42.50', '-25,50');
  assert.equal(rowsOf('a.ofx', ofx)[0].amount, -25.5);
  const huf = 'Datum;Beschreibung;Betrag\n13.04.2026;SAMPLE RIDE;-15.990\n14.04.2026;SAMPLE RENT;-450.000\n';
  assert.deepEqual(
    rowsOf('h.csv', huf).map(r => r.amount),
    [-15990, -450000],
    'a file of whole amounts groups with its dots',
  );
});

test('CSV: the separator that keeps columns even, a debit/credit column, and a currency column', () => {
  const semi =
    'Datum;Beschreibung;Betrag\n03.04.2026;Rent, May;-800,00\n05.04.2026;Shop, town;-12,50\n06.04.2026;Pay;2500,00\n';
  assert.deepEqual(
    rowsOf('s.csv', semi).map(r => [r.description, r.amount]),
    [
      ['Rent, May', -800],
      ['Shop, town', -12.5],
      ['Pay', 2500],
    ],
  );
  const marked = 'Date,Description,Amount,Type\n2026-03-01,SHOP,12.00,DEBIT\n2026-03-02,PAY,50.00,CREDIT\n';
  assert.deepEqual(
    rowsOf('m.csv', marked).map(r => r.amount),
    [-12, 50],
  );
  const unreadable = 'Date,Description,Amount,Type\n2026-03-01,SHOP,n/a,DEBIT\n2026-03-02,PAY,50.00,CREDIT\n';
  assert.ok(
    Number.isNaN(rowsOf('u.csv', unreadable)[0].amount),
    'an amount that can’t be read stays unreadable, never −0 that passes as an empty line',
  );
  const indicated = 'Date,Description,Amount,Dr/Cr\n2026-03-01,SHOP,12.00,D\n2026-03-02,PAY,50.00,C\n';
  assert.deepEqual(
    rowsOf('i.csv', indicated).map(r => r.amount),
    [-12, 50],
  );
  const mixed = 'Date,Description,Amount,Currency\n2026-03-01,A,-100.00,EUR\n2026-03-02,B,-100.00,USD\n';
  assert.deepEqual(
    rowsOf('c.csv', mixed).map(r => r.currency),
    ['EUR', 'USD'],
  );
  assert.equal(readFile('c.csv', mixed).currency, null, 'two currencies: the file has none of its own');
  assert.equal(readFile('y.csv', mixed.replace('USD', 'EUR')).currency, 'EUR');
});

test('without a header row a reference column is never the amount; a type column never overrules a written sign', () => {
  const file = readFile('r.csv', '01/02/2026,884512,COFFEE SHOP,-12.50\n02/02/2026,884513,SAMPLE PAY,1500.00\n');
  assert.equal(file.mapping.amount, 'Column 4');
  assert.equal(file.guessed, true);
  assert.equal(file.sure, false, 'guessed columns are always shown');
  const typed =
    'Date,Description,Amount,Type\n2026-01-03,Refund,+5.00,S\n2026-01-04,Shop,-7.00,H\n2026-01-05,Fee,2.00,D\n';
  assert.deepEqual(
    rowsOf('t.csv', typed).map(r => r.amount),
    [5, -7, 2],
    'a signed file: the type codes say nothing about direction',
  );
  const codes = 'Date,Description,Amount,Type\n2026-01-02,Shop,12.50,D\n2026-01-03,Refund,5.00,C\n';
  assert.deepEqual(
    rowsOf('c.csv', codes).map(r => r.amount),
    [-12.5, 5],
    'an unsigned file: they do',
  );
  for (const line of ['TX-884512,01/12/2026,COFFEE,-3.50', '8327-91234,01/12/2026,COFFEE,-3.50']) {
    const guessed = readFile('g.csv', `${line}\n${line.replace('COFFEE', 'BAKERY')}\n`);
    assert.equal(guessed.mapping.amount, 'Column 4', `${line}: a reference is never the amount`);
  }
  const whole = readFile('w.csv', '01/12/2026,COFFEE,500\n02/12/2026,RENT,250000\n');
  assert.ok(
    whole.read(whole.mapping).every(r => Number.isNaN(r.amount)),
    'no amount column: none readable, not empty',
  );
  const both = 'Date,Description,Money out,Money in\n2026-01-03,Both,0.07,5.05\n';
  assert.equal(rowsOf('b.csv', both)[0].amount, 4.98, 'credit less debit without float residue');
});

test('a CSV without a header row: columns numbered, their meaning guessed from what they hold', () => {
  const file = readFile(
    'n.csv',
    '2026-10-02,SAMPLE GROCER,-23.40\n2026-10-03,SAMPLE PAY,1500.00\n2026-10-04,SAMPLE CAFE,-3.10\n',
  );
  assert.deepEqual(file.headers, ['Column 1', 'Column 2', 'Column 3']);
  assert.deepEqual(
    [file.mapping.date, file.mapping.description, file.mapping.amount],
    ['Column 1', 'Column 2', 'Column 3'],
  );
  assert.deepEqual(
    file.read(file.mapping).map(r => [r.date, r.amount]),
    [
      ['2026-10-02', -23.4],
      ['2026-10-03', 1500],
      ['2026-10-04', -3.1],
    ],
  );
});

test('QIF number words and padded dates; CAMT entry numbers and OFX downloads of two accounts', () => {
  const qif = `!Type:Bank\nD1/ 5'26\nT-12.00\nNDeposit\nPSHOP\n^\nD1/ 6'26\nT-20.00\nNDeposit\nPOTHER\n^\nD1/ 7'26\nT-9.00\nN100234\nPCHEQUE\n^\n`;
  const rows = rowsOf('q.qif', qif);
  assert.deepEqual(
    rows.map(r => [r.date, r.externalId]),
    [
      ['2026-01-05', undefined],
      ['2026-01-06', undefined],
      ['2026-01-07', '100234'],
    ],
  );
  const numbered = CAMT.replace('<AcctSvcrRef>REF1</AcctSvcrRef>', '<NtryRef>1</NtryRef>').replace(
    '<AcctSvcrRef>REF2</AcctSvcrRef>',
    '<NtryRef>20260402000017</NtryRef>',
  );
  assert.deepEqual(
    rowsOf('c.xml', numbered).map(r => r.externalId),
    [undefined, '20260402000017'],
    'an entry number that restarts each statement is no identity',
  );
  const account = (id, fitid, amount) =>
    `<STMTRS><CURDEF>EUR<BANKACCTFROM><BANKID>1<ACCTID>${id}<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20260305<TRNAMT>${amount}<FITID>${fitid}<NAME>MOVE</BANKTRANLIST></STMTRS>`;
  const two = `OFXHEADER:100\n<OFX>${account('CHECK1234', '1', '-500.00')}${account('SAVE9999', '1', '500.00')}</OFX>`;
  const file = readFile('two.ofx', two);
  assert.deepEqual(
    file.rows.map(r => [r.account, r.amount]),
    [
      ['••1234', -500],
      ['••9999', 500],
    ],
  );
  assert.equal(file.statement, undefined, 'no one account speaks for the file');
});

test('a second payee paying the same twice on one day keeps all four rows; extra decimals are reported', () =>
  withImporter((importer, store) => {
    const text =
      'date,description,amount\n2026-03-01,COFFEE,-3.00\n2026-03-01,COFFEE,-3.00\n2026-03-01,TEA,-3.00\n2026-03-01,TEA,-3.00';
    const input = { name: 'a.csv', text, accountId: 'a' };
    assert.equal(importer.preview(input).fresh, 4);
    assert.equal(importer.commit(input).added, 4);
    assert.equal(importer.commit(input).added, 0);
    assert.equal(store.transactions.count(), 4);
    const odd = { name: 'b.csv', text: 'date,description,amount\n2026-03-02,SHOP,-1.234\n', accountId: 'a' };
    assert.match(importer.preview(odd).problems[0].message, /more decimals than EUR has/);
  }));

test('an unreadable debit or credit makes its row unreadable, never an empty one left out unseen', () => {
  const rows = rowsOf(
    'bank.csv',
    'Date,Description,Debit,Credit\n2026-03-01,Rent,1O00.00,\n2026-03-02,Shop,12.50,-\n2026-03-03,Pay,,2000.00\n',
  );
  assert.deepEqual(
    rows.map(r => r.amount),
    [NaN, -12.5, 2000],
  );
  const camt = CAMT.replace('19.99', '19x99');
  assert.ok(Number.isNaN(rowsOf('statement.xml', camt)[0].amount));
});

test('payments sharing a reference are all kept, and the same file again adds none', async () => {
  await withStore(async store => {
    const account = {
      id: 'a',
      name: 'Bank',
      institution: 'Sample',
      kind: 'Cash',
      currency: 'EUR',
      amount: '10.00',
      fx: '1',
    };
    store.save({ ...emptyWorkspace(), accounts: [{ ...account, asOf: '2026-03-31', fxDate: '2026-03-31' }] });
    const importer = createImporter(store, createCategorization(store));
    const month = n => `2026-0${n}-01,Standing order,-50.00,REF1`;
    const file = (...rows) => ({
      name: 'bank.csv',
      text: `Date,Description,Amount,Reference Number\n${rows.join('\n')}\n`,
      accountId: 'a',
    });
    await importer.commit(file(month(1), month(1), month(2)));
    assert.equal(store.get().transactions.length, 3);
    await importer.commit(file(month(1), month(1), month(2), month(3)));
    assert.equal(store.get().transactions.length, 4);
  });
});

test('a reference longer than a backup accepts is shortened: each payment once, and backups still work', () =>
  withImporter(async (importer, store) => {
    const long = 'R'.repeat(199);
    const fits = 'S'.repeat(160);
    const row = (reference, name) =>
      `<STMTTRN><DTPOSTED>20260305<TRNAMT>-7.00<FITID>${reference}<NAME>${name}</STMTTRN>`;
    const ofx = (...rows) => `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST>${rows.join('')}</BANKTRANLIST></STMTRS></OFX>`;
    const files = [
      // The first two references differ only in their last character.
      { name: 'a.ofx', text: ofx(row(`${long}1`, 'CAFE'), row(`${long}2`, 'CAFE'), row(fits, 'SHOP')), accountId: 'a' },
      { name: 'b.xml', text: CAMT.replace('REF1', long), accountId: 'b' },
    ];
    assert.deepEqual(
      files.map(file => importer.commit(file).added),
      [3, 2],
    );
    const made = await importer.create({
      name: 'c.ofx',
      text: ofx(row(long, 'BOOKS')),
      accountId: '__new',
      accountName: 'New',
    });
    assert.equal(made.added, 1);
    const references = store.transactions.all().map(t => t.externalId);
    assert.ok(references.every(reference => reference.length <= 160));
    assert.ok(references.includes(fits), 'one that fits is kept as written');
    for (const file of files) {
      assert.equal(importer.preview(file).existing, importer.preview(file).total, 'the same file is recognised');
      assert.equal(importer.commit(file).added, 0);
    }
    const password = 'synthetic-archive-backup-password';
    const backups = createBackups(store);
    const backup = await backups.export({ password });
    assert.equal((await backups.inspect({ backup, password })).summary.transactions, 6);
  }));

test('Revolut’s account export: payments that didn’t go through are left out, and a fee is part of what left', () => {
  const rows = rowsOf(
    'account-statement.csv',
    `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
CARD_PAYMENT,Current,2026-03-01 10:00:00,2026-03-02 10:00:00,Synthetic shop,-20.00,0.00,EUR,COMPLETED,80.00
CARD_PAYMENT,Current,2026-03-03 10:00:00,,Synthetic hotel,-500.00,0.00,EUR,REVERTED,
ATM,Current,2026-03-04 10:00:00,2026-03-04 11:00:00,Cash at a machine,-50.00,2.00,EUR,COMPLETED,28.00
TOPUP,Current,2026-03-05 10:00:00,2026-03-05 11:00:00,Top-up,100.00,1.00,EUR,COMPLETED,127.00
`,
  );
  assert.deepEqual(
    rows.map(r => [r.description, r.amount]),
    [
      ['Synthetic shop', -20],
      ['Cash at a machine', -52],
      ['Top-up', 99],
    ],
  );
});

test('after a restore, the same file adds nothing, also when its rows were sorted or marked since', () =>
  withImporter(async (importer, store) => {
    const categories = createCategorization(store);
    const files = [
      { name: 'a.ofx', text: OFX_V1, accountId: 'a' },
      {
        name: 'b.csv',
        text: 'date,description,amount\n2026-03-01,COFFEE,-3.00\n2026-03-01,COFFEE,-3.00\n2026-03-02,VELDA BOOKS,-12.00\n2026-03-02,VELDA BOOKS PLUS,-12.00\n2026-03-04,NORVIK STREAM,-9.99',
        accountId: 'b',
      },
    ];
    for (const file of files) importer.commit(file);
    const before = store.transactions.count();
    const byText = text => store.transactions.all().find(t => t.description === text);
    // What a content signature is made of changes: the category, and the kind with it.
    categories.set({ id: byText('VELDA BOOKS').id, category: 'Shopping' });
    categories.set({ id: byText('NORVIK STREAM').id, category: 'Internal transfer' });
    const password = 'synthetic-archive-backup-password';
    const backups = createBackups(store);
    const backup = await backups.export({ password });
    await backups.restore({ backup, password, ...(await backups.inspect({ backup, password })) });
    for (const file of files) {
      assert.equal(importer.preview(file).fresh, 0, file.name);
      assert.equal(importer.commit(file).added, 0, file.name);
    }
    assert.equal(store.transactions.count(), before);
  }));
