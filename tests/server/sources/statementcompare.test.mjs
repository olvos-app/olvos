// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A statement’s closing balance beside the one saved for its day: shown, never judged, and nothing written.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCategorization } from '../../../server/cashflow/categorization.mjs';
import { createImporter } from '../../../server/sources/fileimport.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';

// Synthetic statements: invented merchants, references and amounts.
const OFX_V1 = `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260305120000<TRNAMT>-42.50<FITID>F1<NAME>QORVEX &amp; SONS
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260306<TRNAMT>1500.00<FITID>F2<NAME>ACME PAY<MEMO>March
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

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

// A single-account OFX bank statement whose ledger balance closes on 5 March 2026.
const ledgerOfx = (amount, { currency = 'EUR', card = false } = {}) =>
  `OFXHEADER:100\n<OFX><${card ? 'CC' : ''}STMTRS><CURDEF>${currency}<${card ? 'CC' : 'BANK'}ACCTFROM><ACCTID>Q123456</${card ? 'CC' : 'BANK'}ACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260305<TRNAMT>-4.00<FITID>L1<NAME>QORVEX</BANKTRANLIST><LEDGERBAL><BALAMT>${amount}<DTASOF>20260305</LEDGERBAL></${card ? 'CC' : ''}STMTRS></OFX>`;

test('comparing a statement puts it beside the balance saved for its day and never calls it matched or different', () =>
  withImporter((importer, store) => {
    const synced = { source: { connectionId: 'c1', providerId: 'bank', externalAccountId: 'x', asOf: '2026-03-05' } };
    store.save({ ...store.get(), accounts: store.get().accounts.map(a => (a.id === 'a' ? { ...a, ...synced } : a)) });
    // Times where the server is, so the day each falls on doesn't depend on the zone the tests run in.
    const at = (day, hour, minute = 0) => new Date(2026, 2, day, hour, minute).toISOString();
    const valuation = (id, asOf, amount, extra = {}) =>
      store.sources.putValuation({ id, connectionId: 'c1', accountId: 'a', currency: 'EUR', asOf, amount, ...extra });
    valuation('v1', at(5, 8), '120.00');
    valuation('v2', at(5, 18, 30), '120.50');
    valuation('v3', at(6, 9), '90.00');
    valuation('v4', at(5, 23), '1.00', { currency: 'USD' });
    valuation('v5', at(5, 23, 30), '2.00', { accountId: 'b' });
    const before = JSON.stringify(store.get());
    const ask = (text, accountId = 'a') => importer.compare({ name: 's.ofx', text, accountId });
    // Equal or a cent apart, the answer is the same: same day, basis may differ; no difference or verdict.
    for (const amount of ['120.50', '120.49']) {
      const result = ask(ledgerOfx(amount));
      assert.equal(result.status, 'same-day');
      assert.deepEqual(result.statement, { amount, date: '2026-03-05', currency: 'EUR' });
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      assert.deepEqual(result.saved, { amount: '120.50', date: '2026-03-05', time: at(5, 18, 30), zone });
      assert.ok(!('difference' in result) && !('matched' in result));
    }
    assert.equal(ask(ledgerOfx('120.50'), 'b').status, 'no-same-day');
    assert.equal(ask(ledgerOfx('120.50', { currency: 'USD' })).status, 'currency-differs');
    assert.equal(ask(ledgerOfx('120.50'), null).status, 'choose-account');
    assert.equal(ask(ledgerOfx('120.50'), 'hidden').status, 'choose-account');
    assert.equal(ask(ledgerOfx('120.50', { card: true })).status, 'unsupported');
    // More decimals than the currency has is refused, never rounded into a near-equal number.
    assert.equal(ask(ledgerOfx('120.495')).status, 'unsupported');
    assert.equal(ask(ledgerOfx('1e3')).status, 'unsupported');
    assert.equal(
      importer.compare({ name: 'a.csv', text: 'Date,Amount\n2026-03-05,1', accountId: 'a' }).status,
      'unsupported',
    );
    // A statement with no closing balance has nothing to compare.
    assert.equal(ask(OFX_V1).status, 'unsupported');
    assert.equal(JSON.stringify(store.get()), before);
    assert.equal(store.transactions.count(), 0);
  }));

test('a balance saved for a provider reference day keeps its date, with no time made up, in any zone', () =>
  withImporter((importer, store) => {
    const synced = { source: { connectionId: 'c1', providerId: 'bank', externalAccountId: 'x', asOf: '2026-03-05' } };
    store.save({ ...store.get(), accounts: store.get().accounts.map(a => (a.id === 'a' ? { ...a, ...synced } : a)) });
    // A reference day stored at midnight UTC and read that evening: it is the 5th's balance, west of UTC too.
    store.sources.putValuation({
      id: 'r1',
      connectionId: 'c1',
      accountId: 'a',
      currency: 'EUR',
      asOf: '2026-03-05T00:00:00.000Z',
      importedAt: '2026-03-05T18:00:00.000Z',
      amount: '120.50',
    });
    const result = importer.compare({ name: 's.ofx', text: ledgerOfx('120.50'), accountId: 'a' });
    assert.equal(result.status, 'same-day');
    assert.deepEqual(result.saved, { amount: '120.50', date: '2026-03-05', time: null, zone: null });
  }));

test('balances saved for the same moment: the later read is shown, and differing ones that can’t be told apart none', () =>
  withImporter((importer, store) => {
    const synced = { source: { connectionId: 'c1', providerId: 'bank', externalAccountId: 'x', asOf: '2026-03-05' } };
    store.save({ ...store.get(), accounts: store.get().accounts.map(a => (a.id === 'a' ? { ...a, ...synced } : a)) });
    const put = (id, amount, importedAt, asOf = '2026-03-05') =>
      store.sources.putValuation({
        id,
        connectionId: 'c1',
        accountId: 'a',
        currency: 'EUR',
        asOf,
        amount,
        ...(importedAt ? { importedAt } : {}),
      });
    const ask = () => importer.compare({ name: 's.ofx', text: ledgerOfx('120.50'), accountId: 'a' });
    // The newer read was inserted first, so listing order alone would pick the older one.
    put('t2', '110.00', '2026-03-05T19:00:00.000Z');
    put('t1', '100.00', '2026-03-05T18:00:00.000Z');
    assert.equal(ask().saved.amount, '110.00');
    // Two later in that day (where the server is), with no read time and different amounts: which is newer isn't known.
    const noon = new Date(2026, 2, 5, 12).toISOString();
    put('u1', '120.00', null, noon);
    put('u2', '130.00', null, noon);
    const several = ask();
    assert.equal(several.status, 'several-same-day');
    assert.equal(several.count, 2);
    assert.ok(!('saved' in several));
  }));

test('a statement whose closing day is impossible is refused, while real month ends and leap days are read', () =>
  withImporter((importer, store) => {
    const on = day => ledgerOfx('120.50').replace('<DTASOF>20260305', `<DTASOF>${day}`);
    const ask = day => importer.compare({ name: 's.ofx', text: on(day), accountId: 'a' });
    for (const day of ['20260230', '20261301', '20260001', '20270229', '20260100', '20260132', '2026']) {
      assert.equal(ask(day).status, 'unsupported', day);
      assert.equal(
        importer.preview({ name: 's.ofx', text: on(day), accountId: null }).statement?.balance ?? null,
        null,
      );
    }
    for (const [day, date] of [
      ['20280229', '2028-02-29'],
      ['20261231', '2026-12-31'],
      ['20260430120000[-5:EST]', '2026-04-30'],
    ]) {
      assert.equal(ask(day).statement.date, date);
    }
    assert.equal(store.transactions.count(), 0);
  }));

test('a statement compared against an account kept by hand has no sync to put beside it', () =>
  withImporter(importer => {
    assert.equal(importer.compare({ name: 's.ofx', text: ledgerOfx('5.00'), accountId: 'a' }).status, 'no-same-day');
  }));

test('a statement comparison refuses what it cannot read as one statement and writes nothing, not even a key', () =>
  withImporter((importer, store) => {
    const ask = (text, accountId = 'a') => importer.compare({ name: 's.ofx', text, accountId });
    // Two periods of one account in one file: the balance would be the first period's, so it isn't compared.
    const one = ledgerOfx('120.50').replace(/^OFXHEADER:100\n<OFX>|<\/OFX>$/g, '');
    assert.equal(ask(`OFXHEADER:100\n<OFX>${one}${one.replace('120.50', '90.00')}</OFX>`).status, 'unsupported');
    // A comma before three digits could be a thousands group; before two it is the decimal mark.
    assert.equal(ask(ledgerOfx('1,234')).status, 'unsupported');
    assert.equal(ask(ledgerOfx('120,50')).statement.amount, '120.50');
    assert.equal(ask(ledgerOfx('-5.10')).statement.amount, '-5.10');
    assert.equal(ask(ledgerOfx('120.50'), null).status, 'choose-account');
    assert.equal(store.auth.get('statement-link-key'), null);
  }));

test('a statement comparison finds the account the statement was linked to, and reads the sync day locally', () =>
  withImporter((importer, store) => {
    importer.commit({ name: 's.ofx', text: ledgerOfx('120.50'), accountId: 'b' });
    const synced = { source: { connectionId: 'c2', providerId: 'bank', externalAccountId: 'y', asOf: '2026-03-05' } };
    store.save({ ...store.get(), accounts: store.get().accounts.map(a => (a.id === 'b' ? { ...a, ...synced } : a)) });
    // Half past midnight and half past eleven at night where the server is: both on the 5th, the later one kept.
    for (const [id, hour, amount] of [
      ['w1', 0, '100.00'],
      ['w2', 23, '110.00'],
    ]) {
      store.sources.putValuation({
        id,
        connectionId: 'c2',
        accountId: 'b',
        currency: 'EUR',
        asOf: new Date(2026, 2, 5, hour, 30).toISOString(),
        amount,
      });
    }
    const result = importer.compare({ name: 's.ofx', text: ledgerOfx('120.50'), accountId: null });
    assert.equal(result.status, 'same-day');
    assert.equal(result.account.id, 'b');
    assert.equal(result.saved.amount, '110.00');
  }));
