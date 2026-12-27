// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A statement that brings its own account: what it says about the account, the account found again by its identity,
// and the account with its transactions saved together or not at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createSnapshots } from '../../../server/accounts/snapshots.mjs';
import { cardRepayments } from '../../../server/cashflow/cards.mjs';
import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { cashForecast, cashRunway } from '../../../server/cashflow/forecast.mjs';
import { readFile } from '../../../server/sources/fileformats.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { knownValueOn } from '../../../shared/accounts/valuations.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

// Synthetic statements built from the formats' documentation: an IBAN-shaped identifier with no real country code,
// an invented bank, merchants and amounts.
const IBAN = 'XX00 TEST 0000 0000 0012 34';
const camt = ({ iban = IBAN, closing = '1250.40', side = 'CRDT', extra = '' } = {}) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>GBP</Ccy><Svcr><FinInstnId><Nm>Example Bank</Nm></FinInstnId></Svcr></Acct>
<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="GBP">900.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-10-01</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="GBP">${closing}</Amt><CdtDbtInd>${side}</CdtDbtInd><Dt><Dt>2026-10-15</Dt></Dt></Bal>
<Ntry><Amt Ccy="GBP">19.99</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-10-03</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>NORVIK STREAM</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="GBP">400.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-10-05</Dt></BookgDt><AcctSvcrRef>R2</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Dbtr><Nm>ACME PAY</Nm></Dbtr></RltdPties></TxDtls></NtryDtls></Ntry>
${extra}</Stmt></BkToCstmrStmt></Document>`;
const OFX_CARD = `OFXHEADER:100
DATA:OFXSGML

<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>Sample Card Co<FID>9999</FI></SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD<CCACCTFROM><ACCTID>4000000000009876</CCACCTFROM>
<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261004<TRNAMT>-25.00<FITID>C1<NAME>CORNER CAFE
</BANKTRANLIST><LEDGERBAL><BALAMT>-300.00<DTASOF>20261014120000</LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
const OFX_BANK = `<?xml version="1.0"?><?OFX OFXHEADER="200"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR</CURDEF>
<BANKACCTFROM><BANKID>12345678</BANKID><ACCTID>0099 1234</ACCTID><ACCTTYPE>SAVINGS</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><STMTTRN><DTPOSTED>20261002</DTPOSTED><TRNAMT>-7.00</TRNAMT><FITID>X9</FITID><NAME>CORNER CAFE</NAME></STMTTRN></BANKTRANLIST>
<LEDGERBAL><BALAMT>88.00</BALAMT><DTASOF>20261012</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
const CSV = 'Date,Description,Amount\n2026-10-02,SAMPLE SHOP,-12.50\n2026-10-06,SAMPLE SALARY,1500.00\n';

const rate = { toEUR: async currency => ({ fx: currency === 'GBP' ? '1.150000' : '0.900000', fxDate: '2026-10-15' }) };

async function withImporter(run, { accounts = [], fx = rate } = {}) {
  await withStore(async store => {
    store.save({ ...emptyWorkspace(), accounts, transactions: [] });
    await run(createImporter(store, createCategorization(store), fx), store);
  });
}
const camtInput = (text = camt()) => ({ name: 'october.xml', text, accountId: '__new' });

test('identity: an IBAN is the same however it is spaced or written, and differs from another account', () => {
  const one = readFile('a.xml', camt()).statement.identity;
  assert.equal(one, 'iban:XX00TEST00000000001234');
  assert.equal(readFile('a.xml', camt({ iban: 'xx00test00000000001234' })).statement.identity, one);
  assert.notEqual(readFile('a.xml', camt({ iban: 'XX00TEST00000000005678' })).statement.identity, one);
  // An OFX account number is scoped by its bank's number, so two banks' "1234" never meet.
  assert.equal(readFile('a.ofx', OFX_BANK).statement.identity, 'account:12345678:00991234');
  assert.equal(readFile('a.ofx', OFX_CARD).statement.identity, 'account::4000000000009876');
  assert.equal(readFile('a.csv', CSV).statement, undefined);
});

test('currency and balance: the closing booked balance on its day, a card balance as owed', () => {
  const statement = readFile('a.xml', camt());
  assert.equal(statement.currency, 'GBP');
  assert.deepEqual(statement.statement.balance, { amount: 1250.4, date: '2026-10-15' });
  assert.equal(statement.statement.institution, 'Example Bank');
  assert.deepEqual(readFile('a.xml', camt({ side: 'DBIT' })).statement.balance, {
    amount: -1250.4,
    date: '2026-10-15',
  });
  const card = readFile('a.ofx', OFX_CARD);
  assert.deepEqual(
    [card.currency, card.statement.kind, card.statement.type, card.statement.institution],
    ['USD', 'Debt', 'credit_card', 'Sample Card Co'],
  );
  assert.deepEqual(card.statement.balance, { amount: -300, date: '2026-10-14' });
  assert.deepEqual(readFile('a.ofx', OFX_BANK).statement.type, 'savings');
});

test('CAMT with several statements: one account takes its latest balance; two accounts are chosen per account', () => {
  const statement = (iban, closing, day, ref) =>
    camt({ iban, closing })
      .replace(/2026-10-15/, day)
      .replace(/R1/, `${ref}1`)
      .replace(/R2/, `${ref}2`)
      .match(/<Stmt>[\s\S]*<\/Stmt>/)[0];
  const wrap = (...parts) => `<Document><BkToCstmrStmt>${parts.join('')}</BkToCstmrStmt></Document>`;
  const daily = readFile(
    'a.xml',
    wrap(statement(IBAN, '500.00', '2026-10-20', 'B'), statement(IBAN, '400.00', '2026-10-10', 'A')),
  );
  assert.deepEqual(daily.statement.balance, { amount: 500, date: '2026-10-20' });
  assert.equal(daily.rows.length, 4);
  const two = readFile(
    'a.xml',
    wrap(statement(IBAN, '500.00', '2026-10-20', 'A'), statement('XX00TEST00000000005678', '9.00', '2026-10-20', 'B')),
  );
  assert.equal(two.statement, undefined);
  assert.deepEqual([...new Set(two.rows.map(r => r.account))], ['••1234', '••5678']);
});

test('preview of a new account: what the file says, masked, and nothing saved', () =>
  withImporter((importer, store) => {
    const preview = importer.preview(camtInput());
    assert.equal(preview.fresh, 2);
    assert.deepEqual(preview.statement, {
      identity: '••1234',
      institution: 'Example Bank',
      name: null,
      currency: 'GBP',
      kind: 'Cash',
      balance: { amount: '1250.40', date: '2026-10-15' },
      match: null,
      balanceChange: null,
    });
    assert.ok(!JSON.stringify(preview).includes('00000000001234'), 'the full identifier never leaves the server');
    assert.equal(store.accounts().accounts.length, 0);
    assert.equal(store.transactions.count(), 0);
    // A file without a currency still previews, says it has none, and creating asks for one.
    const csv = importer.preview({ name: 'a.csv', text: CSV, accountId: '__new' });
    assert.deepEqual([csv.fresh, csv.statement.currency], [2, null]);
  }));

test('create: the account and its transactions in one step, with identity, currency and dated balance', () =>
  withImporter(async (importer, store) => {
    const result = await importer.create({ ...camtInput(), accountName: 'Everyday ••1234' });
    assert.deepEqual([result.added, result.skipped], [2, 0]);
    const [account] = store.accounts().accounts;
    assert.equal(account.id, result.accountId);
    assert.deepEqual(
      [account.name, account.institution, account.kind, account.currency, account.amount, account.asOf, account.fx],
      ['Everyday ••1234', 'Example Bank', 'Cash', 'GBP', '1250.40', '2026-10-15', '1.150000'],
    );
    assert.equal(account.balanceUnknown, undefined);
    assert.ok(store.transactions.all().every(t => t.accountId === account.id));
    // A card statement makes an owed account.
    const card = await importer.create({ name: 'card.ofx', text: OFX_CARD, accountId: '__new', accountName: 'Card' });
    const owed = store.accounts().accounts.find(a => a.id === card.accountId);
    assert.deepEqual([owed.kind, owed.type, owed.amount, owed.currency], ['Debt', 'credit_card', '300.00', 'USD']);
  }));

test('privacy: the account number is kept nowhere; its link is a keyed hash in no export or workspace', () =>
  withImporter(async (importer, store) => {
    await importer.create({ ...camtInput(), accountName: 'Everyday' });
    const workspace = JSON.stringify(store.getAll());
    const backup = JSON.stringify(store.backup.snapshot());
    for (const text of [workspace, backup]) assert.ok(!/00000000001234|XX00TEST/i.test(text));
    // The accounts carry nothing of it; the link lives beside them, under this installation's own secret.
    assert.ok(!workspace.includes('statement'));
    const links = store.cache.get('statementLinks');
    const [key] = Object.keys(links);
    assert.match(key, /^[\w-]{43}$/);
    assert.ok(!backup.includes('statement-link-key'), 'the secret stays out of backups');
    // Another installation hashes the same account differently: a link can't be matched against a list of numbers.
    await withImporter(async (other, otherStore) => {
      await other.create({ ...camtInput(), accountName: 'Elsewhere' });
      assert.notEqual(Object.keys(otherStore.cache.get('statementLinks'))[0], key);
    });
  }));

test('create from movements only: the balance is unknown, and spending still fills in', () =>
  withImporter(async (importer, store) => {
    await assert.rejects(
      importer.create({ name: 'a.csv', text: CSV, accountId: '__new', accountName: 'W' }),
      /Choose a currency/,
    );
    await importer.create({ name: 'a.csv', text: CSV, accountId: '__new', currency: 'EUR', accountName: 'Wallet' });
    const [account] = store.accounts().accounts;
    assert.deepEqual([account.balanceUnknown, account.amount, account.currency], [true, '0.00', 'EUR']);
    assert.equal(store.transactions.count(), 2);
    // An overdrawn closing balance can't be an account's value: unknown from the statement's day, never wrong.
    await importer.create({ ...camtInput(camt({ side: 'DBIT' })), accountName: 'Overdrawn' });
    const overdrawn = store.accounts().accounts.find(a => a.name === 'Overdrawn');
    assert.deepEqual([overdrawn.balanceUnknown, overdrawn.asOf], [true, '2026-10-15']);
  }));

test('totals: an unknown balance is left out and counted, and growth into the month it is known is unknown', () =>
  withImporter(async (importer, store) => {
    const { accountId } = await importer.create({
      name: 'a.csv',
      text: CSV,
      accountId: '__new',
      currency: 'EUR',
      accountName: 'Wallet',
    });
    const figures = metrics(store.get(), { start: '2026-10-01', end: '2026-10-31' }, { currency: 'EUR' });
    assert.deepEqual([figures.netWorth, figures.unknownBalances, figures.income, figures.spending], [0, 1, 1500, 12.5]);
    // October saved with the balance unknown, November with it known: November's growth is unknown.
    const snapshots = createSnapshots(store, () => ({}));
    snapshots.capture('2026-10-31');
    const known = { ...store.accounts().accounts[0], amount: '2000.00', asOf: '2026-11-30' };
    delete known.balanceUnknown;
    store.saveAccounts({ accounts: [known] });
    const { rows } = snapshots.months({ currency: 'EUR', today: '2026-11-30' });
    const october = rows.find(r => r.month === '2026-10');
    const november = rows.find(r => r.month === '2026-11');
    assert.equal(october.netWorth, 0);
    assert.equal(november.netWorth, 2000);
    assert.equal(november.growth, null, 'no growth from a balance that only became known');
    assert.equal(accountId, known.id);
  }));

test('create refuses: no name, nothing to import, no exchange rate; each leaves nothing', () =>
  withImporter(
    async (importer, store) => {
      await assert.rejects(importer.create({ ...camtInput(), accountName: '  ' }), /name/);
      const empty = camt().replace(/<Ntry>[\s\S]*<\/Ntry>\n/, '');
      await assert.rejects(importer.create({ ...camtInput(empty), accountName: 'Empty' }), /Nothing to import/);
      await assert.rejects(importer.create({ ...camtInput(), accountName: 'Pounds' }), /No exchange rate for GBP/);
      assert.equal(store.accounts().accounts.length, 0);
      assert.equal(store.transactions.count(), 0);
    },
    { fx: { toEUR: async () => Promise.reject(Error('offline')) } },
  ));

test('create is atomic: a failure while saving the transactions leaves no account', () =>
  withImporter(async (importer, store) => {
    const insert = store.transactions.insert;
    store.transactions.insert = () => {
      throw Error('Disk full');
    };
    await assert.rejects(importer.create({ ...camtInput(), accountName: 'Everyday' }), /Disk full/);
    store.transactions.insert = insert;
    assert.equal(store.accounts().accounts.length, 0);
    assert.equal(store.transactions.count(), 0);
    assert.equal(store.cache.get('statementLinks'), null, 'no link to an account that was never made');
    // The same file then works, once.
    assert.equal((await importer.create({ ...camtInput(), accountName: 'Everyday' })).added, 2);
    assert.equal(store.accounts().accounts.length, 1);
  }));

test('a file naming no account, sent twice at once (a double press, two tabs), makes one account', () =>
  withImporter(async (importer, store) => {
    const input = { name: 'a.csv', text: CSV, accountId: '__new', currency: 'EUR', accountName: 'Wallet' };
    const [one, two] = await Promise.all([importer.create(input), importer.create(input)]);
    assert.equal(one.accountId, two.accountId);
    assert.deepEqual([one.added + two.added, store.accounts().accounts.length, store.transactions.count()], [2, 1, 2]);
    // The same file again is offered into that account.
    assert.equal(importer.preview({ ...input }).statement.match, one.accountId);
    // Sent again later, it says where it already went rather than skipping in silence.
    assert.equal([one, two].filter(r => r.alreadyIn === 'Wallet').length, 1);
    assert.deepEqual(await importer.create(input).then(r => [r.added, r.alreadyIn]), [0, 'Wallet']);
  }));

test('a household member whose statement belongs to an account they can’t see is refused, not given a second', () =>
  withImporter(async (importer, store) => {
    await importer.create({ ...camtInput(), accountName: 'Admin’s' });
    const member = { id: 'm1', role: 'member', mode: 'me' };
    await asViewer(member, async () => {
      assert.equal(importer.preview(camtInput()).statement.match, null, 'nothing about it is shown');
      await assert.rejects(importer.create({ ...camtInput(), accountName: 'Mine' }), /someone else in the household/);
    });
    assert.equal(store.accounts().accounts.length, 1);
    assert.equal(store.transactions.count(), 2);
  }));

test('repeat import: the same identity is matched, adds no duplicates, and a newer balance is kept with the old', () =>
  withImporter(async (importer, store) => {
    const { accountId } = await importer.create({ ...camtInput(), accountName: 'Everyday' });
    const again = camt({
      closing: '1400.00',
      extra:
        '<Ntry><Amt Ccy="GBP">150.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-10-14</Dt></BookgDt><AcctSvcrRef>R3</AcctSvcrRef></Ntry>\n',
    }).replace(/2026-10-15/, '2026-10-20');
    const preview = importer.preview({ name: 'later.xml', text: again, accountId });
    assert.equal(preview.statement.match, accountId);
    assert.deepEqual(preview.statement.balanceChange, { amount: '1400.00', date: '2026-10-20' });
    assert.deepEqual([preview.fresh, preview.existing], [1, 2]);
    // Even asked to create again (a second press), the matching account takes the rows and no account is added.
    const second = await importer.create({ ...camtInput(again), accountName: 'Everyday again' });
    assert.deepEqual([second.accountId, second.added, second.skipped], [accountId, 1, 2]);
    assert.equal(store.accounts().accounts.length, 1);
    assert.equal(store.transactions.count(), 3);
    assert.equal(importer.commit({ name: 'later.xml', text: again, accountId }).added, 0);
    assert.equal(store.transactions.count(), 3);
    const [account] = store.accounts().accounts;
    assert.deepEqual([account.amount, account.asOf], ['1400.00', '2026-10-20']);
    assert.deepEqual(account.valuations, [
      { date: '2026-10-15', amount: '1250.40' },
      { date: '2026-10-20', amount: '1400.00' },
    ]);
    // A same-day statement doesn't overwrite it; a later overdrawn one makes it unknown, never leaves it looking current.
    importer.commit({ name: 'same.xml', text: again.replace('1400.00', '1.00'), accountId });
    assert.equal(store.accounts().accounts[0].amount, '1400.00');
    const overdrawn = again.replace(/2026-10-20/, '2026-10-25').replace(/(CLBD[\s\S]*?)CRDT/, '$1DBIT');
    assert.equal(importer.preview({ name: 'o.xml', text: overdrawn, accountId }).statement.balanceChange.amount, null);
    importer.commit({ name: 'o.xml', text: overdrawn, accountId });
    const unknown = store.accounts().accounts[0];
    assert.deepEqual([unknown.balanceUnknown, unknown.asOf], [true, '2026-10-25']);
    assert.equal(unknown.valuations.at(-1).amount, '1400.00', 'the last known value stays in its history');
    // Unknown since the 25th: an older statement's balance can't make it known again; a newer one can.
    const before = again.replace(/2026-10-20/, '2026-10-22');
    assert.equal(importer.preview({ name: 'b.xml', text: before, accountId }).statement.balanceChange, null);
    const after = again.replace(/2026-10-20/, '2026-10-28');
    importer.commit({ name: 'a.xml', text: after, accountId });
    assert.deepEqual(
      [store.accounts().accounts[0].balanceUnknown, store.accounts().accounts[0].amount],
      [undefined, '1400.00'],
    );
  }));

test('an unknown balance takes an older statement’s real closing balance', () =>
  withImporter(async (importer, store) => {
    const { accountId } = await importer.create({ ...camtInput(camt({ side: 'DBIT' })), accountName: 'Everyday' });
    const older = camt({ closing: '80.00' }).replace(/2026-10-15/, '2026-10-12');
    importer.commit({ name: 'older.xml', text: older, accountId });
    const [account] = store.accounts().accounts;
    assert.deepEqual([account.balanceUnknown, account.amount, account.asOf], [undefined, '80.00', '2026-10-12']);
  }));

test('an account chosen by hand learns the identity, without its balance being replaced', () =>
  withImporter(
    async (importer, store) => {
      const input = { name: 'a.ofx', text: OFX_BANK, accountId: 'mine' };
      const preview = importer.preview(input);
      assert.deepEqual([preview.statement.match, preview.statement.balanceChange], [null, null]);
      importer.commit(input);
      const [account] = store.accounts().accounts;
      assert.deepEqual([account.amount, account.asOf], ['50.00', '2026-09-30']);
      assert.equal(importer.preview({ ...input, accountId: '__new' }).statement.match, 'mine');
    },
    {
      accounts: [
        {
          id: 'mine',
          name: 'Savings',
          institution: 'Manual',
          kind: 'Cash',
          currency: 'EUR',
          amount: '50.00',
          asOf: '2026-09-30',
          fx: '1',
          fxDate: '2026-09-30',
        },
      ],
    },
  ));

const cashAccount = (id, name, extra = {}) => ({
  id,
  name,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '1000.00',
  asOf: '2026-10-09',
  fx: '1',
  fxDate: '2026-10-09',
  ...extra,
});

test('forecast and runway leave an unknown balance out and name it, never start it at nothing', () => {
  const wallet = cashAccount('w', 'Wallet', { amount: '0.00', balanceUnknown: true });
  const meta = { accounts: [cashAccount('a', 'Bank'), wallet] };
  const transactions = ['2026-07', '2026-08', '2026-09'].map((month, i) => ({
    id: `s${i}`,
    accountId: 'w',
    date: `${month}-10`,
    description: 'SAMPLE SHOP',
    amount: '500.00',
    kind: 'Expense',
    category: 'Groceries',
  }));
  const empty = { items: [], monthly: 0, yearly: 0 };
  const runway = cashRunway({ meta, transactions, recurring: empty, currency: 'EUR', today: '2026-10-10' });
  assert.deepEqual([runway.cash, runway.months, runway.unknown], [1000, 2, ['Wallet']]);
  const forecast = cashForecast({ meta, transactions, recurring: empty, currency: 'EUR', today: '2026-10-10' });
  assert.deepEqual([forecast.start, forecast.unknown, forecast.left], [1000, ['Wallet'], []]);
  assert.ok(!forecast.accounts.some(a => a.name === 'Wallet'), 'no account line starting from a made-up zero');
});

test('a card whose balance is unknown is listed as unknown, not as owing nothing', () => {
  const card = cashAccount('c', 'Card', { kind: 'Debt', amount: '0.00', balanceUnknown: true, repaymentDay: 5 });
  const { cards, unknown } = cardRepayments({
    meta: { accounts: [card] },
    transactions: [],
    currency: 'EUR',
    today: '2026-10-20',
    until: '2026-11-30',
  });
  assert.deepEqual([cards.length, unknown.map(c => c.name)], [0, ['Card']]);
});

test('an account that became unknown keeps its known past, in the chart and the monthly records alike', () =>
  withImporter(async (importer, store) => {
    const account = cashAccount('w', 'Wallet', {
      amount: '0.00',
      asOf: '2026-10-05',
      balanceUnknown: true,
      valuations: [{ date: '2026-08-31', amount: '500.00' }],
    });
    assert.equal(knownValueOn(account, '2026-09-15'), '500.00');
    assert.equal(knownValueOn(account, '2026-10-05'), null);
    // Never known: nothing on any day.
    assert.equal(knownValueOn({ ...account, valuations: undefined }, '2026-09-15'), null);
    store.saveAccounts({ accounts: [account] });
    store.transactions.insert([
      {
        id: 't1',
        accountId: 'w',
        date: '2026-08-10',
        description: 'SAMPLE SHOP',
        amount: '5.00',
        kind: 'Expense',
        category: 'Groceries',
      },
    ]);
    const { rows } = createSnapshots(store, () => ({})).months({ currency: 'EUR', today: '2026-10-20' });
    const september = rows.find(r => r.month === '2026-09');
    const october = rows.find(r => r.month === '2026-10');
    assert.deepEqual([september.netWorth, october.netWorth, october.growth], [500, 0, null]);
  }));

test('import keeps working when the matching secret can’t be opened (a data folder moved without its key)', () =>
  withImporter(async (importer, store) => {
    store.auth.put('statement-link-key', { sealed: 'AAAA.AAAA.AAAA' });
    const csv = { name: 'a.csv', text: CSV, accountId: '__new', currency: 'EUR' };
    assert.equal(importer.preview(csv).fresh, 2);
    assert.equal(importer.preview(camtInput()).statement.match, null);
    const made = await importer.create({ ...camtInput(), accountName: 'Everyday' });
    assert.equal(made.added, 2);
    assert.equal(importer.commit({ name: 'a.xml', text: camt(), accountId: made.accountId }).added, 0);
    assert.equal(store.cache.get('statementLinks'), null, 'no matching without the secret, and no failure');
  }));

test('unknown stays unknown from its first day, through later overdrawn statements, until a known value', () =>
  withImporter(async (importer, store) => {
    const dated = (day, closing, side = 'CRDT', ref = day) =>
      camt({ closing, side }).replaceAll('2026-10-15', day).replace(/R1/, `${ref}a`).replace(/R2/, `${ref}b`);
    const { accountId } = await importer.create({ ...camtInput(dated('2026-03-31', '1200.00')), accountName: 'Main' });
    const later = (day, closing, side) =>
      importer.commit({ name: `${day}.xml`, text: dated(day, closing, side), accountId });
    later('2026-04-30', '50.00', 'DBIT');
    later('2026-05-31', '80.00', 'DBIT');
    let [account] = store.accounts().accounts;
    assert.deepEqual([account.balanceUnknown, account.unknownFrom, account.asOf], [true, ['2026-04-30'], '2026-05-31']);
    assert.equal(knownValueOn(account, '2026-04-15'), '1200.00');
    assert.equal(knownValueOn(account, '2026-04-30'), null, 'April’s end is already unknown, not the stale value');
    assert.equal(knownValueOn(account, '2026-05-15'), null);
    // Known again at the end of June: the unknown months in between stay unknown.
    later('2026-06-30', '2000.00', 'CRDT');
    [account] = store.accounts().accounts;
    assert.deepEqual([account.balanceUnknown, account.amount], [undefined, '2000.00']);
    assert.equal(knownValueOn(account, '2026-05-15'), null);
    assert.equal(knownValueOn(account, '2026-03-31'), '1200.00');
    assert.equal(knownValueOn(account, '2026-07-01'), '2000.00');
    // The rebuilt monthly records agree: no April or May at the old value.
    const { rows } = createSnapshots(store, () => ({})).months({ currency: 'GBP', rates: null, today: '2026-07-20' });
    const at = month => rows.find(r => r.month === month)?.netWorth;
    assert.deepEqual([at('2026-03'), at('2026-04'), at('2026-05'), at('2026-06')], [1200, 0, 0, 2000]);
  }));
