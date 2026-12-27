// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Facts, exposure and reconstructed lots preserve totals, privacy, unknowns and reversible edits.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { holdings } from '../../../server/accounts/accountinsights.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import { createDerivedHistory } from '../../../server/investments/derivedhistory.mjs';
import { createInstruments, validateFacts } from '../../../server/investments/instruments.mjs';
import { PROVIDER_FACTS_KEY } from '../../../server/investments/providerfacts.mjs';
import { createBackups } from '../../../server/storage/backup.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { countryCode } from '../../../shared/core/countries.mjs';
import { parseCSV } from '../../../shared/core/domain.mjs';
import {
  announcedPayments,
  exposureOf,
  factGaps,
  paymentAmount,
  quantityAtShare,
  quantitySum,
} from '../../../shared/investments/exposure.mjs';
import {
  constituentsFromCSV,
  FUND_ROW_LIMIT,
  fundColumns,
  guessColumns,
  keepLargest,
  reviewConstituents,
} from '../../../shared/investments/fundlists.mjs';
import { instrumentIdentity } from '../../../shared/investments/instruments.mjs';
import { withStore } from '../../lib/store.mjs';

const facts = patch => ({
  name: 'Sample security',
  sector: 'Technology',
  country: 'US',
  asOf: '2026-10-31',
  reference: 'Synthetic issuer factsheet',
  annualCharge: null,
  constituents: [],
  payments: [],
  ...patch,
});
async function setup(fn) {
  await withStore(async store => {
    await fn(store);
  });
}
test('facts reject overweight funds, duplicates, ambiguous payments and invalid rates', () => {
  assert.equal(validateFacts(facts()).country, 'US');
  for (const patch of [
    { reference: '' },
    { country: 'USA' },
    { annualCharge: '-1' },
    { annualCharge: '21' },
    { asOf: '2026-02-30' },
    { payments: [{ exDate: '2026-10-31', payDate: '2026-10-30', currency: 'USD', perShare: '1' }] },
    { constituents: [{ name: 'A', isin: '', sector: '', country: '', weight: '101' }] },
    {
      constituents: [
        { name: 'A', isin: '', sector: '', country: '', weight: '60' },
        { name: 'B', isin: '', sector: '', country: '', weight: '41' },
      ],
    },
    {
      constituents: [
        { name: 'A', isin: '', sector: '', country: '', weight: '5' },
        { name: 'A', isin: '', sector: '', country: '', weight: '5' },
      ],
    },
  ]) {
    assert.throws(() => validateFacts(facts(patch)));
  }
});
test('source-scoped corrections update analytics without changing provider positions or account values', () =>
  setup(store => {
    store.save(demoWorkspace(new Date('2026-10-31T12:00:00Z')));
    const analytics = createAnalytics(store, { today: () => '2026-10-31' });
    const query = { from: '2026-10-01', to: '2026-10-31' };
    const account = store.accounts().accounts.find(a => a.kind === 'Investments');
    const original = analytics.insights(query).accounts[account.id].holdings.find(h => h.symbol === 'AAPL');
    const before = store.get();
    const registry = createInstruments(store);
    const result = registry.save({
      keys: original.metadataKeys,
      facts: facts({ isin: 'US0378331005', name: 'Corrected example' }),
      expectedRevision: registry.get().revision,
    });
    const corrected = analytics.insights(query).accounts[account.id].holdings.find(h => h.symbol === 'AAPL');
    assert.notEqual(corrected.key, original.key);
    assert.equal(corrected.name, 'Corrected example');
    assert.equal(corrected.value, original.value);
    assert.deepEqual(store.get(), before);
    registry.undo({ ...result, expectedRevision: result.revision });
    assert.equal(
      analytics.insights(query).accounts[account.id].holdings.find(h => h.symbol === 'AAPL').key,
      original.key,
    );
  }));
test('facts use revision checks for save and undo and survive encrypted backup restoration', () =>
  setup(async store => {
    store.save(demoWorkspace());
    const registry = createInstruments(store),
      initial = registry.get();
    const result = registry.save({ keys: ['source-a'], facts: facts(), expectedRevision: initial.revision });
    assert.throws(
      () => registry.save({ keys: ['source-a'], facts: null, expectedRevision: initial.revision }),
      /changed/,
    );
    registry.save({ keys: ['source-b'], facts: facts(), expectedRevision: result.revision });
    assert.throws(() => registry.undo({ ...result, expectedRevision: result.revision }), /changed/);
    const malicious = JSON.parse('{"__proto__":null}');
    assert.throws(() => registry.undo({ previous: malicious, expectedRevision: registry.get().revision }), /identity/);
    const password = 'synthetic-backup-facts-pass';
    const backup = await createBackups(store).export({ password, preferences: {} });
    await setup(async target => {
      const service = createBackups(target),
        review = await service.inspect({ backup, password });
      await service.restore({ backup, password, ...review });
      assert.deepEqual(createInstruments(target).get().entries, registry.get().entries);
    });
  }));
test('fund look-through replaces wrapper exposure, keeps missing weights unknown and detects direct overlap', () => {
  const data = exposureOf(
    [
      {
        key: 'fund',
        name: 'Example fund',
        assetClass: 'ETF',
        value: 1000,
        facts: facts({
          annualCharge: '0.2',
          constituents: [
            { name: 'Example shares', isin: 'US0378331005', sector: 'Technology', country: 'US', weight: '30' },
          ],
        }),
      },
      { key: 'direct', name: 'Example shares', isin: 'US0378331005', assetClass: 'Stock', value: 500, facts: facts() },
    ],
    1600,
  );
  assert.equal(
    data.sectors.reduce((s, r) => s + r.value, 0),
    1600,
  );
  assert.equal(data.sectors.find(r => r.name === 'Technology').value, 800);
  assert.equal(data.sectors.find(r => r.name === 'Unknown').value, 700);
  assert.equal(data.sectors.find(r => r.name === 'Not itemised').value, 100);
  assert.equal(data.overlaps[0].value, 800);
  assert.equal(data.annualCost, 2);
  assert.equal(exposureOf([], 100).annualCost, null);
});
test('payment math keeps fractional shares and per-share precision and rounds once in native currency', () => {
  assert.equal(paymentAmount('0.12345678', '10.5', 2), '1.30');
  assert.equal(paymentAmount('1.25', '3', 0), '4');
  assert.equal(paymentAmount('1.25', null, 2), null);
  assert.equal(quantitySum(['0.1', '0.2']), '0.3');
  assert.equal(quantitySum(['1', null]), null);
});

test('CSV drafts handle quoted issuer names and fractional weights, with explicit size and heading limits', async () => {
  const rows = constituentsFromCSV(
    parseCSV('Name,Weight (%),ISIN,Sector,Country\n"Example, Inc.",12.34%,US0378331005,Technology,US'),
  );
  assert.equal(rows[0].name, 'Example, Inc.');
  assert.equal(rows[0].weight, '12.34');
  assert.throws(() => constituentsFromCSV([['Unknown'], ['one']]), /name and weight/);
  assert.throws(() => constituentsFromCSV([['Name,Weight']]), /at least one holding/);
  assert.equal(quantityAtShare('1.5', 50), '0.75');
});
test('funds with the same display name still contribute independently to an overlap', () => {
  const fund = key => ({
    key,
    name: 'Same name',
    assetClass: 'ETF',
    value: 100,
    facts: facts({
      constituents: [{ name: 'Shares', isin: 'US0378331005', sector: 'Technology', country: 'US', weight: '20' }],
    }),
  });
  assert.equal(exposureOf([fund('one'), fund('two')], 200).overlaps[0].value, 40);
});

test('a display classification override cannot turn a derivative into a globally merged share', async () => {
  const share = { assetClass: 'Stock', isin: 'US0378331005', symbol: 'EXAMPLE' };
  assert.notEqual(
    instrumentIdentity({ ...share, sourceAssetClass: 'CFD', instrumentId: 'contract' }, 'a').key,
    instrumentIdentity(share, 'a').key,
  );
});

test('manual accounts have no derived statement history and do not query an undefined connection', () =>
  setup(async store => {
    store.save(demoWorkspace());
    assert.equal(
      createDerivedHistory(store).get({ accountId: 'home', from: '2026-10-01', to: '2026-10-31' }).status,
      'unknown',
    );
  }));

/** A connected file source holding these positions, read through analytics. */
function analyticsFor(store, positions) {
  store.save({ version: 1, demo: false, accounts: [], transactions: [] });
  const accountId = 'a';
  const details = {
    version: 1,
    positions,
    copies: [],
    trades: [],
    activities: [],
    balances: [],
    coverage: {},
    warnings: [],
  };
  store.sources.details = () => details;
  store.sources.get = () => null;
  const accounts = [
    {
      id: accountId,
      name: 'Broker',
      kind: 'Investments',
      currency: 'EUR',
      amount: '500.00',
      source: { connectionId: 'c', externalAccountId: 'x' },
    },
  ];
  store.accounts = () => ({ version: 1, demo: false, accounts });
  const analytics = createAnalytics(store);
  return {
    analytics,
    details: () => ({
      holdings: analytics.insights({ from: '2026-01-01', to: '2026-12-31' }).accounts[accountId].holdings,
    }),
  };
}

const fundHolding = (key, value, facts) => ({ key, name: key, assetClass: 'ETF', value, isin: null, facts });
const stockHolding = (key, value, facts = null, assetClass = 'Stock') => ({
  key,
  name: key,
  assetClass,
  value,
  isin: null,
  facts,
});
const noFacts = { constituents: [], payments: [] };

test('fund cost coverage counts funds only: others are not applicable, unknown stays unknown, zero stays zero', () => {
  const data = exposureOf(
    [
      fundHolding('rated', 100, { ...noFacts, annualCharge: '0.5' }),
      fundHolding('free', 100, { ...noFacts, annualCharge: '0' }),
      fundHolding('unrated', 300, { ...noFacts, annualCharge: null }),
      stockHolding('stock', 500),
    ],
    1000,
  );
  assert.deepEqual([data.fundValue, data.charged, data.unrated, data.annualCost], [500, 200, 300, 0.5]);
  const free = exposureOf([fundHolding('free', 100, { ...noFacts, annualCharge: '0' })], 100);
  assert.equal(free.annualCost, 0);
  assert.equal(exposureOf([stockHolding('stock', 100)], 100).annualCost, null);
});

test('unrelated holdings sharing a wrong ISIN can be separated, and reset restores the source', async () => {
  await withStore(store => {
    const wrong = 'US0378331005';
    const position = (symbol, name) => ({
      externalId: symbol,
      symbol,
      name,
      isin: wrong,
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'Stock',
    });
    const { details } = analyticsFor(store, [position('AAA', 'Alpha'), position('BBB', 'Beta')]);
    const scope = details().holdings;
    assert.equal(scope.length, 1, 'the wrong ISIN merges them');
    const instruments = createInstruments(store);
    const facts = {
      isin: null,
      asOf: '2026-10-01',
      reference: 'Synthetic note',
      annualCharge: null,
      constituents: [],
      payments: [],
    };
    const target = scope[0].scopes.find(s => s.label === 'BBB').key;
    const edit = instruments.save({ keys: [target], facts, expectedRevision: instruments.get().revision });
    const split = details().holdings;
    assert.equal(split.length, 2, 'marked unknown, one no longer matches by ISIN');
    assert.deepEqual(split.map(h => h.isin).sort(), [wrong, null]);
    assert.equal(split.find(h => h.isin === null).factsScoped, true);
    assert.ok(
      store.sources.details().positions.every(p => p.isin === wrong),
      'source records are untouched',
    );
    instruments.save({ keys: [target], facts: null, expectedRevision: edit.revision });
    assert.equal(details().holdings.length, 1, 'reset goes back to the source');
  });
});

test('a blank ISIN uses the source, a correction replaces it, and a derivative stays source-scoped', async () => {
  await withStore(store => {
    const source = 'US0378331005';
    const position = {
      externalId: 'AAA',
      symbol: 'AAA',
      name: 'Alpha',
      isin: source,
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'Stock',
    };
    const cfd = { ...position, externalId: 'CCC', symbol: 'CCC', name: 'Gamma', assetClass: 'CFD', leverage: 5 };
    const { details } = analyticsFor(store, [position, cfd]);
    const instruments = createInstruments(store);
    const base = {
      asOf: '2026-10-01',
      reference: 'Synthetic note',
      annualCharge: null,
      constituents: [],
      payments: [],
    };
    const key = details().holdings.find(h => h.symbol === 'AAA').metadataKeys[0];
    const first = instruments.save({
      keys: [key],
      facts: { ...base, isin: '' },
      expectedRevision: instruments.get().revision,
    });
    assert.equal(details().holdings.find(h => h.symbol === 'AAA').isin, source);
    instruments.save({
      keys: [key],
      facts: { ...base, isin: 'IE00B4L5Y983', assetClass: 'ETF' },
      expectedRevision: first.revision,
    });
    const corrected = details().holdings;
    assert.equal(corrected.find(h => h.symbol === 'AAA').isin, 'IE00B4L5Y983');
    assert.match(corrected.find(h => h.symbol === 'CCC').key, /^\["source"/);
  });
});

test('a merged holding takes its name from the facts it chose', () => {
  const later = { asOf: '2026-10-01', reference: 'x', annualCharge: null, constituents: [], payments: [] };
  const key = '["isin","Stock","US0378331005"]';
  const positions = [
    { name: 'Old label', symbol: 'A', isin: 'US0378331005', invested: '1', pnl: '0', currency: 'EUR' },
    {
      name: 'Chosen name',
      symbol: 'A',
      isin: 'US0378331005',
      invested: '1',
      pnl: '0',
      currency: 'EUR',
      userFacts: later,
      metadataKey: key,
    },
  ];
  assert.equal(holdings({ positions }, { currency: 'EUR', scope: 'a' })[0].name, 'Chosen name');
});

test('a merged holding says which position owns its facts', async () => {
  await withStore(store => {
    const position = symbol => ({
      externalId: symbol,
      symbol,
      name: symbol,
      isin: 'US0378331005',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'Stock',
    });
    const { details } = analyticsFor(store, [position('AAA'), position('BBB')]);
    const instruments = createInstruments(store);
    const owner = details().holdings[0].scopes.find(s => s.label === 'BBB');
    const note = {
      sector: 'Energy',
      asOf: '2026-10-01',
      reference: 'Synthetic note',
      annualCharge: null,
      constituents: [],
      payments: [],
    };
    instruments.save({ keys: [owner.key], facts: note, expectedRevision: instruments.get().revision });
    const [merged] = details().holdings;
    assert.deepEqual(
      merged.scopes.map(s => [s.label, s.overridden]),
      [
        ['AAA', false],
        ['BBB', true],
      ],
    );
  });
});

test('the biggest gap is the largest holding facts would help, not cash or crypto', () => {
  const held = (key, value, assetClass, facts = null) => ({ key, value, assetClass, facts, positions: 1 });
  const rows = [
    held('coin', 900, 'Crypto'),
    held('done', 800, 'Stock', {}),
    held('small', 100, 'Stock'),
    held('big', 500, 'ETF'),
  ];
  assert.deepEqual(
    factGaps(rows).map(h => h.key),
    ['big', 'small'],
  );
  assert.deepEqual(factGaps([{ ...held('manual', 100, 'Other'), positions: 0 }]), []);
});

test('a source value stays available after facts change it', async () => {
  await withStore(store => {
    const position = {
      externalId: 'AAA',
      symbol: 'AAA',
      name: 'Alpha',
      isin: 'US0378331005',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'Stock',
    };
    const { details } = analyticsFor(store, [position]);
    const instruments = createInstruments(store);
    const key = details().holdings[0].metadataKeys[0];
    const note = {
      name: 'Corrected',
      isin: 'IE00B4L5Y983',
      assetClass: 'ETF',
      asOf: '2026-10-01',
      reference: 'Synthetic note',
      annualCharge: null,
      constituents: [],
      payments: [],
    };
    instruments.save({ keys: [key], facts: note, expectedRevision: instruments.get().revision });
    const [holding] = details().holdings;
    assert.equal(holding.name, 'Corrected');
    assert.deepEqual(holding.provided, { name: 'Alpha', isin: 'US0378331005', assetClass: 'Stock' });
  });
});

test('announced income says what it knows: amount, passed ex-date, or unknown quantity', () => {
  const today = '2026-10-20';
  const payment = (exDate, payDate) => ({ exDate, payDate, currency: 'USD', perShare: '0.25' });
  const held = (name, quantity, payments, assetClass = 'Stock') => ({
    key: name,
    name,
    quantity,
    assetClass,
    facts: { payments },
  });
  const rows = announcedPayments(
    [
      held('fractional', '2.5', [payment('2026-11-01', '2026-11-10')]),
      held('passed', '10', [payment('2026-10-01', '2026-10-25')]),
      held('unknown', null, [payment('2026-11-01', '2026-11-05')]),
      held('contract', '10', [payment('2026-11-01', '2026-11-06')], 'CFD'),
      held('gone', '10', [payment('2026-01-01', '2026-02-01')]),
    ],
    today,
    { USD: 2 },
  );
  assert.deepEqual(
    rows.map(r => [r.name, r.amount]),
    [
      ['passed', null],
      ['unknown', null],
      ['contract', null],
      ['fractional', '0.63'],
    ],
  );
  assert.match(rows[0].unknown, /Ex-date has passed/);
  assert.match(rows[1].unknown, /Quantity/);
  assert.equal(rows[3].unknown, null);
});

test('each position keeps its own source values in a merged holding', async () => {
  await withStore(store => {
    const position = (symbol, name) => ({
      externalId: symbol,
      symbol,
      name,
      isin: 'US0378331005',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'Stock',
    });
    const { details } = analyticsFor(store, [position('AAA', 'First name'), position('BBB', 'Second name')]);
    const [merged] = details().holdings;
    assert.deepEqual(
      merged.scopes.map(s => s.provided.name),
      ['First name', 'Second name'],
    );
  });
});

test('one security held directly and through two funds is counted once, with three routes', () => {
  const isin = 'US0378331005';
  const fund = (key, weight) =>
    fundHolding(key, 1000, {
      ...noFacts,
      asOf: '2026-09-01',
      annualCharge: null,
      constituents: [{ name: 'Example', isin, sector: 'Tech', country: 'US', weight }],
    });
  const direct = { ...stockHolding('direct', 100), isin };
  const lookalike = { ...stockHolding('Example', 50), isin: null };
  const data = exposureOf([direct, fund('one', '10'), fund('two', '5'), lookalike], 2150);
  const [row] = data.overlaps;
  assert.equal(row.value, 250);
  assert.deepEqual(
    row.routes.map(r => [r.kind, r.name, r.value]),
    [
      ['direct', 'direct', 100],
      ['fund', 'one', 100],
      ['fund', 'two', 50],
    ],
  );
  assert.equal(data.overlaps.length, 1, 'a similar name without the ISIN does not merge');
  assert.equal(
    data.sectors.reduce((s, r) => s + r.value, 0),
    2150,
    'wealth is counted once',
  );
});

test('finding no overlap says what was compared, so it is never proof of none', () => {
  const data = exposureOf(
    [
      fundHolding('blank', 100, null),
      fundHolding('listed', 100, {
        ...noFacts,
        annualCharge: null,
        constituents: [{ name: 'A', isin: '', sector: '', country: '', weight: '10' }],
      }),
    ],
    200,
  );
  assert.deepEqual(data.overlaps, []);
  assert.deepEqual(data.overlapCoverage, { funds: 1, unchecked: 1 });
});

test('a fund file is reviewed: each bad row has a reason and a line, and nothing is dropped silently', () => {
  const row = patch => ({ name: 'A', weight: '10', isin: '', sector: '', country: '', ...patch });
  const review = reviewConstituents([
    row({ name: 'Good' }),
    row({ name: '' }),
    row({ name: 'NoWeight', weight: '' }),
    row({ name: 'Text', weight: 'n/a' }),
    row({ name: 'Zero', weight: '0' }),
    row({ name: 'BadIsin', isin: 'NOPE' }),
    row({ name: 'good' }),
    { name: '', weight: '', isin: '', sector: '', country: '' },
  ]);
  assert.deepEqual(
    review.accepted.map(r => r.name),
    ['Good'],
  );
  assert.deepEqual(
    review.rejected.map(r => r.line),
    [3, 4, 5, 6, 7, 8],
  );
  assert.equal(review.rejected.at(-1).reason, 'Listed twice');
  assert.deepEqual([review.weight, review.unreported, review.overweight], [10, 90, false]);
  assert.equal(
    reviewConstituents([row({ name: 'X', weight: '60' }), row({ name: 'Y', weight: '60' })]).overweight,
    true,
  );
});

test('issuer headings are recognised, lines above the heading are skipped, and countries by name become codes', () => {
  const at = heading => {
    const m = guessColumns(heading);
    return Object.fromEntries(
      Object.entries(m)
        .filter(([, i]) => i >= 0)
        .map(([f, i]) => [f, heading[i]]),
    );
  };
  assert.deepEqual(at(['Holding', '% of Net Assets', 'Location', 'ISIN Code', 'GICS Sector']), {
    name: 'Holding',
    weight: '% of Net Assets',
    isin: 'ISIN Code',
    sector: 'GICS Sector',
    country: 'Location',
  });
  assert.deepEqual(at(['Ticker', 'Security Name', 'Market Value', 'Market Value Weight', 'Country of Risk']), {
    name: 'Security Name',
    weight: 'Market Value Weight',
    country: 'Country of Risk',
  });
  assert.deepEqual(at(['Industry', 'Name', 'Sector', 'Weighting (%)']), {
    name: 'Name',
    weight: 'Weighting (%)',
    sector: 'Sector',
  });
  assert.deepEqual(at(['Issuer Full Name', 'Weight of holding (pct)']), {
    name: 'Issuer Full Name',
    weight: 'Weight of holding (pct)',
  });
  assert.deepEqual(at(['Col A', 'Col B']), {});

  const file = [
    'Example World Equity ETF',
    'Fund Holdings as of,"Oct 31, 2026"',
    '',
    'Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Location',
    'AAA,Example One,Technology,Equity,"1,000.00",6.512399,United States',
    'BBB,Example Two,Financials,Equity,500.00,3,Germany',
    'CSH,USD Cash,Cash,Cash,10.00,0.5,-',
    'CCC,Example Three,Energy,Equity,5.00,1,Atlantis',
    'The content contained herein is synthetic.',
  ].join('\n');
  const lines = [];
  const rows = parseCSV(file, ',', lines);
  const columns = fundColumns(rows);
  assert.equal(columns.header, 2, 'the two lines about the fund are skipped (the blank line is not a row)');
  const review = reviewConstituents(constituentsFromCSV(rows, columns), lines.slice(columns.header + 1));
  assert.deepEqual(
    review.accepted.map(r => [r.name, r.weight, r.country]),
    [
      ['Example One', '6.5123', 'US'],
      ['Example Two', '3', 'DE'],
      ['USD Cash', '0.5', ''],
      ['Example Three', '1', ''],
    ],
    'extra places are cut, not rounded up, and a dash means no country',
  );
  assert.deepEqual(
    review.unplaced,
    [{ line: 8, name: 'Example Three', country: 'Atlantis' }],
    'the line in the file, blank lines included',
  );
  // A quoted name across two lines still leaves later rows on their own line.
  const quoted = [];
  parseCSV('Name,Weight\r\n"Two\nlines",1\r\n\r\nNext,2', ',', quoted);
  assert.deepEqual(quoted, [1, 2, 5]);
  assert.deepEqual(review.rejected, [], 'the closing note has no name column, so it is not a row');
  for (const [text, code] of [
    ['us', 'US'],
    ['UK', 'GB'],
    ['Korea (South)', 'KR'],
    ['Côte d’Ivoire', 'CI'],
    ['Czech Republic', 'CZ'],
    ['Kosovo', 'XK'],
    ['Narnia', null],
    ['XX', null],
  ]) {
    assert.equal(countryCode(text), code, text);
  }
});

test('columns the guess misses are chosen by hand; without a name and weight nothing is read', () => {
  const rows = parseCSV('Col A;Col B;Col C\nExample;12,5;IE\n', ';');
  const columns = fundColumns(rows);
  assert.deepEqual([columns.header, columns.columns], [0, ['Col A', 'Col B', 'Col C']]);
  assert.throws(() => constituentsFromCSV(rows, columns), /name and weight/);
  const chosen = { ...columns, mapping: { ...columns.mapping, name: 0, weight: 1, country: 2 } };
  assert.deepEqual(reviewConstituents(constituentsFromCSV(rows, chosen)).accepted, [
    { name: 'Example', weight: '12.5', isin: '', sector: '', country: 'IE' },
  ]);
});

test('a fund over the limit can keep its largest holdings, and the rest is counted, never dropped silently', () => {
  assert.equal(FUND_ROW_LIMIT, 5000);
  const rows = Array.from({ length: 6 }, (_, i) => ({
    name: `H${i}`,
    weight: String(10 + (i % 3)),
    isin: '',
    sector: '',
    country: '',
  }));
  const review = reviewConstituents(rows);
  assert.equal(keepLargest(review, 6).left, null);
  const kept = keepLargest(review, 4);
  assert.deepEqual(
    kept.accepted.map(r => r.name),
    ['H1', 'H2', 'H4', 'H5'],
    'largest by weight, in file order',
  );
  assert.deepEqual(kept.left, { count: 2, weight: 20 });
  assert.deepEqual([kept.weight, kept.unreported], [46, 54]);

  // A synthetic 6,000-row file: reviewing it is quick, and what is kept saves.
  const big = Array.from({ length: 6000 }, (_, i) => ({
    name: `Synthetic ${i}`,
    weight: i < 100 ? '0.5' : '0.0085',
    isin: '',
    sector: '',
    country: '',
  }));
  const started = performance.now();
  const offer = keepLargest(reviewConstituents(big));
  assert.ok(performance.now() - started < 10_000, 'reviewing 6,000 rows stays fast');
  assert.equal(offer.accepted.length, FUND_ROW_LIMIT);
  assert.equal(offer.left.count, 1000);
  assert.doesNotThrow(() => validateFacts(facts({ constituents: offer.accepted })));
  assert.throws(() => validateFacts(facts({ constituents: big })), /up to 5,000 holdings/);
  // One full fund stays well inside the 4 MB save request.
  assert.ok(Buffer.byteLength(JSON.stringify(facts({ constituents: offer.accepted }))) < 1_000_000);
});

test('a fund’s full name found by ISIN replaces the broker’s terse one, but a name you set still wins', async () => {
  await withStore(store => {
    const position = {
      externalId: 'EXFW',
      symbol: 'EXFW',
      name: 'EXMPL FTSE AW USDA',
      isin: 'IE0000000001',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    };
    store.cache.put('isin-name:v1:IE0000000001', {
      name: 'Example All-World UCITS ETF USD Acc',
      at: '2026-11-04T00:00:00.000Z',
    });
    const { details } = analyticsFor(store, [position]);
    assert.equal(details().holdings[0].name, 'Example All-World UCITS ETF USD Acc');
    assert.equal(details().holdings[0].provided.name, 'EXMPL FTSE AW USDA', 'the broker’s name stays available');
    const instruments = createInstruments(store);
    const key = details().holdings[0].metadataKeys[0];
    const base = {
      isin: 'IE0000000001',
      assetClass: 'ETF',
      asOf: '2026-10-01',
      reference: 'Synthetic',
      annualCharge: null,
      constituents: [],
      payments: [],
    };
    instruments.save({ keys: [key], facts: { ...base, name: '' }, expectedRevision: instruments.get().revision });
    assert.equal(details().holdings[0].name, 'Example All-World UCITS ETF USD Acc');
    instruments.save({
      keys: [key],
      facts: { ...base, name: 'My world fund' },
      expectedRevision: instruments.get().revision,
    });
    assert.equal(details().holdings[0].name, 'My world fund');
  });
});

test('two funds sharing a wrong ISIN stay two funds for overlap once one has its own facts', async () => {
  await withStore(store => {
    const wrong = 'IE00B4L5Y983';
    const fund = (symbol, name) => ({
      externalId: symbol,
      symbol,
      name,
      isin: wrong,
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    });
    const { analytics, details } = analyticsFor(store, [fund('AAA', 'Alpha fund'), fund('BBB', 'Beta fund')]);
    assert.equal(analytics.heldFunds().length, 1, 'the wrong ISIN merges them');
    const instruments = createInstruments(store);
    const scope = details().holdings[0].scopes.find(s => s.label === 'BBB').key;
    instruments.save({
      keys: [scope],
      facts: {
        isin: null,
        asOf: '2026-10-01',
        reference: 'Synthetic note',
        annualCharge: null,
        constituents: [
          { name: 'Synthetic stock', isin: 'US0378331005', sector: 'Technology', country: 'US', weight: '10' },
        ],
        payments: [],
      },
      expectedRevision: instruments.get().revision,
    });
    const held = analytics.heldFunds();
    assert.equal(held.length, 2, 'each fund is held under its own key');
    const holdings = details().holdings;
    const corrected = holdings.find(h => h.scopes.some(s => s.key === scope));
    const other = holdings.find(h => h !== corrected);
    // Each holding is known by its own fund alone, never by the ISIN they once shared.
    assert.equal(corrected.fundKeys.length, 1);
    assert.deepEqual(other.fundKeys, other.metadataKeys);
    assert.ok(!corrected.fundKeys.includes(other.fundKeys[0]));
    assert.deepEqual([...held].sort(), [...corrected.fundKeys, ...other.fundKeys].sort());
    const saved = analytics.savedFundLines();
    assert.deepEqual(Object.keys(saved), corrected.fundKeys, 'saved holdings belong to the corrected fund alone');
    assert.deepEqual(
      analytics.instrumentsToDescribe().map(i => i.key),
      other.fundKeys,
      'only the other fund is looked up: the corrected one has its own holdings',
    );
  });
});

test('a corrected fund reads its own overlap lines, not those of the ISIN it once shared', () => {
  const holding = { ...fundHolding('group', 100, null), metadataKeys: ['shared'], fundKeys: ['own'] };
  const data = exposureOf([holding], 100, {
    funds: {
      shared: { lines: [['US0378331005', 50]], currencies: [['USD', 100]] },
      own: { lines: [['US5949181045', 10]], currencies: [['EUR', 100]] },
    },
    names: {},
  });
  assert.equal(data.overlapCoverage.funds, 1);
  assert.ok(
    data.currencies.some(r => r.name === 'EUR'),
    'its own currency mix',
  );
  assert.ok(!data.currencies.some(r => r.name === 'USD'), 'not the shared one');
});

test('a fact for one position that leaves the fund as it is does not split the fund', async () => {
  await withStore(store => {
    const isin = 'IE00B4L5Y983';
    const fund = symbol => ({
      externalId: symbol,
      symbol,
      name: 'Same fund',
      isin,
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    });
    const { analytics, details } = analyticsFor(store, [fund('AAA'), fund('BBB')]);
    const instruments = createInstruments(store);
    const scope = details().holdings[0].scopes.find(s => s.label === 'BBB').key;
    instruments.save({
      keys: [scope],
      facts: { asOf: '2026-10-01', reference: 'Synthetic note', annualCharge: '0.2', constituents: [], payments: [] },
      expectedRevision: instruments.get().revision,
    });
    assert.equal(analytics.heldFunds().length, 1, 'still one fund');
    assert.equal(details().holdings.length, 1);
    assert.equal(details().holdings[0].fundKeys.length, 1);
  });
});

test('facts for one position that repeat the shared correction keep one fund', async () => {
  await withStore(store => {
    const fund = symbol => ({
      externalId: symbol,
      symbol,
      name: 'Same fund',
      isin: 'IE00B4L5Y983',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    });
    const { analytics, details } = analyticsFor(store, [fund('AAA'), fund('BBB')]);
    const instruments = createInstruments(store);
    const holding = details().holdings[0];
    const base = { asOf: '2026-10-01', reference: 'Synthetic note', constituents: [], payments: [] };
    const first = instruments.save({
      keys: holding.metadataKeys,
      facts: { ...base, isin: 'IE00B5BMR087' },
      expectedRevision: instruments.get().revision,
    });
    const scope = details().holdings[0].scopes.find(s => s.label === 'BBB').key;
    instruments.save({
      keys: [scope],
      facts: { ...base, isin: 'IE00B5BMR087', annualCharge: '0.07' },
      expectedRevision: first.revision,
    });
    assert.equal(analytics.heldFunds().length, 1, 'both are the corrected fund');
    assert.equal(new Set(details().holdings.flatMap(h => h.fundKeys)).size, 1);
  });
});

test('looked-up facts read for another ISIN are not used', async () => {
  await withStore(store => {
    const position = {
      externalId: 'AAA',
      symbol: 'AAA',
      name: 'Alpha fund',
      isin: 'IE00B4L5Y983',
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    };
    const { analytics, details } = analyticsFor(store, [position]);
    const [key] = details().holdings[0].fundKeys;
    const facts = { sector: 'Synthetic', countryWeights: [{ name: 'Ireland', weight: 100 }] };
    store.cache.put(PROVIDER_FACTS_KEY, { entries: { [key]: { facts, isin: 'IE00B5BMR087' } }, lines: {} });
    assert.equal(details().holdings[0].facts ?? null, null, 'read for another ISIN');
    store.cache.put(PROVIDER_FACTS_KEY, { entries: { [key]: { facts, isin: 'IE00B4L5Y983' } }, lines: {} });
    assert.deepEqual(details().holdings[0].facts, facts, 'read for this ISIN');
    assert.equal(analytics.fundIsins()[key], 'IE00B4L5Y983');
  });
});

test('a fund corrected to what another fund was listed as stays apart from that one', async () => {
  await withStore(store => {
    const fund = (symbol, isin) => ({
      externalId: symbol,
      symbol,
      name: `Fund ${symbol}`,
      isin,
      invested: '100',
      pnl: '0',
      currency: 'EUR',
      quantity: '1',
      assetClass: 'ETF',
    });
    const [x, y, z] = ['IE00B4L5Y983', 'IE00B5BMR087', 'IE00BK5BQT80'];
    const { analytics, details } = analyticsFor(store, [fund('AAA', x), fund('BBB', y)]);
    const instruments = createInstruments(store);
    const base = { asOf: '2026-10-01', reference: 'Synthetic note', constituents: [], payments: [] };
    const listedY = details().holdings.find(h => h.isin === y);
    const first = instruments.save({
      keys: listedY.metadataKeys,
      facts: { ...base, isin: z },
      expectedRevision: instruments.get().revision,
    });
    const scope = details().holdings.find(h => h.isin === x).scopes[0].key;
    instruments.save({ keys: [scope], facts: { ...base, isin: y }, expectedRevision: first.revision });
    const held = analytics.heldFunds();
    assert.equal(held.length, 2, 'two funds, not one');
    const isins = analytics.fundIsins();
    assert.deepEqual(Object.values(isins).sort(), [y, z].sort());
  });
});
