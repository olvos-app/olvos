// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Values read by the broker and bank-aggregator connectors from their synthetic fixtures.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { portfolios } from '../../server/accounts/accountinsights.mjs';
import { connectors } from '../../server/connectors/index.mjs';
import { recordIdentity, recordsAgree } from '../../server/storage/history.mjs';
import { buildLots } from '../../shared/investments/lots.mjs';
import * as fixture from './trading212.fixture.mjs';

const now = () => new Date('2025-02-01T00:00:00Z');

async function run(id, { credentials, details: extraDetails = {} } = {}) {
  const connector = connectors.get(id);
  const fixture = await import(`./${id}.fixture.mjs`);
  let creds = credentials ?? connector.validate(fixture.fields);
  const updates = [];
  const ctx = extra => ({
    credentials: creds,
    fetch: fixture.fetch,
    now,
    previous: {},
    updateCredentials: next => updates.push(next),
    ...extra,
  });
  if (connector.manifest.auth.type === 'redirect') {
    const started = await connector.authorize(
      ctx({ state: 'state-123', redirectUrl: 'https://olvos.example/api/sources/callback' }),
    );
    creds = (
      await connector.complete(
        ctx({ pending: started.pending, redirectUrl: 'https://olvos.example/api/sources/callback' }),
        fixture.callbackQuery,
      )
    ).credentials;
  }
  const snapshot = await connector.read(ctx());
  const details = connector.details ? await connector.details(ctx(extraDetails)) : null;
  return { snapshot, details, updates, creds };
}
const amounts = snapshot =>
  Object.fromEntries(snapshot.accounts.map(a => [a.name, `${a.kind} ${a.amount} ${a.currency}`]));
const txs = snapshot => snapshot.transactions.map(t => `${t.date} ${t.amount} ${t.description}`);

test('Trading 212: account value, and positions in their own currency (pence → pounds)', async () => {
  const { snapshot, details } = await run('trading212');
  assert.deepEqual(amounts(snapshot), { 'Trading 212': 'Investments 10500.00 EUR' });
  const vusa = details.positions.find(p => p.symbol === 'VUSA');
  assert.equal(vusa.currency, 'GBP');
  assert.equal(vusa.invested, '6000.00');
  assert.equal(vusa.pnl, '500.00');
  // Full history, newest first, across pages: trades carry the provider's signed net wallet impact and the quantity.
  assert.deepEqual(
    details.activities.map(a => `${a.date.slice(0, 10)} ${a.kind} ${a.amount}`),
    [
      '2025-04-01 TradeClose 1505.88',
      '2025-03-01 Withdrawal -100.00',
      '2025-02-14 Dividend 2.10',
      '2025-01-31 Interest 0.30',
      '2024-05-01 TradeOpen -8470.59',
      '2024-03-01 TradeOpen -1388.89',
      '2024-02-28 Deposit 9000.00',
    ],
  );
  const buy = details.activities.find(a => a.externalId === 'order:1:11');
  assert.equal(buy.symbol, 'AAPL');
  assert.equal(buy.quantity, '10');
  // The fill's 150 is in dollars: the euro wallet's side of the trade, before its taxes, gives the price lots use.
  assert.equal(buy.price, '138.681');
  assert.equal(buy.fees, '2.08');
  const vusaLots = buildLots(details.activities, { currency: 'EUR' }).find(h => h.symbol === 'VUSA');
  assert.equal(vusaLots.disposals[0].realisedGain, '94.11', 'a sale in pence is gained in euros, not 8,000');
  assert.equal(details.coverage.activityFrom, '2024-02-28', 'every endpoint was read to its end');
  assert.equal(details.coverage.activityTo, details.fetchedAt.slice(0, 10));
  assert.ok(!details.warnings.some(w => /being read in parts/.test(w)));
});

test('Trading 212: a later sync stops at the first page of known items when an earlier read was complete', async () => {
  const first = (await run('trading212')).details;
  const connector = (await import('../../server/connectors/trading212/index.mjs')).default;
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(new URL(url).pathname + new URL(url).search);
    return fixture.fetch(url, options);
  };
  const ctx = {
    credentials: fixture.fields,
    fetch: fetchImpl,
    now: () => new Date('2026-06-01T12:00:00Z'),
    previous: first,
    state: {},
  };
  const again = await connector.details(ctx);
  assert.equal(again.coverage.activityFrom, '2024-02-28', 'the earlier complete read carries the window forward');
  assert.ok(!calls.some(path => path.includes('cursor=2')), 'the second page of orders is not read again');
});

test('Alpaca: equity, positions and a daily equity history', async () => {
  const { snapshot, details } = await run('alpaca');
  assert.deepEqual(amounts(snapshot), { Alpaca: 'Investments 25250.50 USD' });
  assert.equal(details.positions.length, 2);
  assert.deepEqual(
    details.balances.map(b => b.accounts[0].total),
    ['24000.00', '25250.50'],
  );
});

test('tastytrade: net liquidating value; short options count gains when they fall', async () => {
  const { snapshot, details } = await run('tastytrade');
  assert.deepEqual(amounts(snapshot), { 'tastytrade Individual': 'Investments 30400.00 USD' });
  const put = details.positions.find(p => p.direction === 'Short');
  // The put is its own listing, as its trades are, not part of SPY.
  assert.equal(put.symbol, 'SPY 250620P500');
  assert.equal(details.positions.find(p => p.direction !== 'Short').symbol, 'MSFT');
  assert.equal(put.invested, '1000.00');
  assert.equal(put.pnl, '400.00');
  // Full transaction history across pages: signed net cash effects after fees; the written put is its own listing.
  assert.deepEqual(
    details.activities.map(a => `${a.date.slice(0, 10)} ${a.kind} ${a.amount}`),
    [
      '2025-01-10 TradeClose 998.70',
      '2024-09-12 Dividend 37.50',
      '2024-06-01 TradeOpen -20001.00',
      '2024-05-01 Deposit 25000.00',
    ],
  );
  const buy = details.activities.find(a => a.externalId === 'tasty:2');
  assert.equal(buy.symbol, 'MSFT');
  assert.equal(buy.quantity, '50');
  assert.equal(buy.fees, '1.00');
  assert.equal(details.coverage.activityFrom, '2024-05-01');
  const written = details.activities.find(a => a.externalId === 'tasty:4');
  assert.deepEqual(
    [written.symbol, written.price, written.direction, written.positionEffect],
    ['SPY 250620P500', '500', 'Short', 'open'],
  );
});

test('Questrade: saves the rotated token and reads CAD equity', async () => {
  const { snapshot, updates, details } = await run('questrade');
  assert.deepEqual(amounts(snapshot), { 'Questrade TFSA 51000001': 'Investments 41000.00 CAD' });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].refreshToken, 'synthetic-questrade-refresh');
  // Activity history in 31-day windows: trades with Questrade's signed net amounts and commission, dividends, deposits.
  assert.deepEqual(
    details.activities.map(a => `${a.date.slice(0, 10)} ${a.kind} ${a.amount}`),
    ['2025-01-15 TradeOpen -3005.01', '2024-12-30 Dividend 42.50', '2024-10-02 Deposit 5000.00'],
  );
  const buy = details.activities.find(a => a.kind === 'TradeOpen');
  assert.equal(buy.symbol, 'XEQT.TO');
  assert.equal(buy.quantity, '100');
  assert.equal(buy.fees, '5.01');
  assert.ok(details.coverage.activityFrom < '2024-03-01', 'the walk goes on past the last activity');
});

test('SnapTrade: signs requests, connects a user and reads holdings', async () => {
  const { snapshot, details, creds } = await run('snaptrade');
  assert.equal(creds.userSecret, 'synthetic-snaptrade-user-secret');
  assert.deepEqual(amounts(snapshot), { 'Charles Schwab Individual': 'Investments 52000.75 USD' });
  assert.deepEqual(
    details.positions.map(p => `${p.symbol} ${p.currency} ${p.pnl}`),
    ['VOO USD 8000.00', 'SHOP.TO CAD 500.00'],
  );
  // Activity across pages, newest first, signed as the brokerage reports it; shares moved in are a transfer.
  assert.deepEqual(
    details.activities.map(a => `${a.date.slice(0, 10)} ${a.kind} ${a.amount} ${a.currency}`),
    [
      '2025-01-05 Dividend 120.50 USD',
      '2024-06-01 Transfer 0.00 CAD',
      '2024-02-01 TradeOpen -32000.00 USD',
      '2024-01-15 Deposit 40000.00 USD',
    ],
  );
  assert.equal(details.activities.find(a => a.kind === 'Transfer').quantity, '10');
  assert.equal(details.activities.find(a => a.kind === 'TradeOpen').quantity, '80');
  assert.equal(details.coverage.activityFrom, '2024-01-15');
  assert.equal(details.balances[0].accounts[0].cash, '2000.75');
});

test('SnapTrade: rows saved from its older activities list are found again, so switching lists adds none', async () => {
  const first = await run('snaptrade');
  // The same four rows as the activities list saved them, under its own ids.
  const legacy = first.details.activities.map((a, i) => ({ ...a, externalId: `snaptrade:act-${i + 1}` }));
  const { details } = await run('snaptrade', { details: { savedActivities: () => legacy } });
  assert.deepEqual(
    details.activities.map(a => recordIdentity('activity', a)),
    legacy.map(a => recordIdentity('activity', a)),
  );
  for (const [i, a] of details.activities.entries()) assert.ok(recordsAgree('activity', legacy[i], a));
  // Without saved rows, each takes SnapTrade's transaction id.
  assert.deepEqual(
    first.details.activities.map(a => a.externalId),
    ['snaptrade:tx:tx-1', 'snaptrade:tx:tx-2', 'snaptrade:tx:tx-3', 'snaptrade:tx:tx-4'],
  );
});

test('SimpleFIN: claims the setup token once, then reads banks and cards', async () => {
  const { snapshot, updates } = await run('simplefin');
  assert.match(updates[0].accessUrl, /^https:\/\/synthetic-user:/);
  assert.deepEqual(amounts(snapshot), {
    'Example Credit Union Checking': 'Cash 2500.25 USD',
    'Example Card Visa': 'Debt 640.00 USD',
  });
  assert.deepEqual(txs(snapshot), [
    '2025-01-15 -45.10 Grocery store',
    '2025-01-25 3200.00 Payroll',
    '2025-01-20 -60.00 Restaurant',
  ]);
});

test('Plaid: money out is negative (Plaid reports it positive); cards are debts', async () => {
  const { snapshot } = await run('plaid');
  assert.deepEqual(amounts(snapshot), {
    'Plaid Checking ••0000': 'Cash 1100.50 USD',
    'Plaid Credit Card ••3333': 'Debt 410.00 USD',
  });
  assert.deepEqual(txs(snapshot), ['2025-01-10 -89.40 Supermarket', '2025-01-15 2500.00 PAYROLL']);
  assert.equal(snapshot.transactions[0].category, 'Food and drink');
  // Where the card was used, as Plaid says: a point kept to about a hundred metres.
  assert.deepEqual(snapshot.transactions[0].place, { country: 'US', city: 'Example Town', lat: 40.713, lon: -74.006 });
  assert.equal(snapshot.transactions[1].place, undefined);
});

test('Belvo: inflows and outflows, pending rows skipped', async () => {
  const { snapshot } = await run('belvo');
  assert.deepEqual(amounts(snapshot), {
    'Cuenta Nómina ••6789': 'Cash 25400.50 MXN',
    'Tarjeta Oro ••1234': 'Debt 3800.00 MXN',
  });
  assert.deepEqual(txs(snapshot), ['2025-01-05 18000.00 NOMINA', '2025-01-07 -650.25 SUPERMERCADO']);
});

test('Mono: amounts in kobo become naira', async () => {
  const { snapshot } = await run('mono');
  assert.deepEqual(amounts(snapshot), { 'Savings ••6789': 'Cash 1250000.50 NGN' });
  assert.deepEqual(txs(snapshot), ['2025-01-03 -15000.00 POS PURCHASE', '2025-01-28 450000.00 SALARY']);
});

test('Basiq: card balances become amounts owed; only posted transactions', async () => {
  const { snapshot } = await run('basiq');
  assert.deepEqual(amounts(snapshot), {
    'Everyday ••3456': 'Cash 3200.40 AUD',
    'Platinum Card ••1234': 'Debt 950.00 AUD',
  });
  assert.deepEqual(txs(snapshot), ['2025-01-09 -80.00 SAMPLE GROCER', '2025-01-11 -40.00 CAFE']);
  // The fixture's next page is on another host: not followed, and said.
  assert.ok(snapshot.warnings.some(w => /another address/.test(w)));
  // Spending at a named merchant has its place, the country named by its code.
  assert.deepEqual(snapshot.transactions[0].place, {
    country: 'AU',
    city: 'Example Suburb',
    lat: -33.869,
    lon: 151.209,
  });
  assert.equal(snapshot.transactions[1].place, undefined);
});

test('Finverse: deposits and cards in local currency', async () => {
  const { snapshot } = await run('finverse');
  assert.deepEqual(amounts(snapshot), { Savings: 'Cash 80000.00 HKD', 'Visa Signature': 'Debt 2400.00 HKD' });
  assert.equal(snapshot.transactions.length, 2);
});

/** One read of an aggregator against answers made by `answer(url, options)`; null uses the fixture's. */
async function readBank(id, answer, { credentials = {}, previous = {} } = {}) {
  const { creds } = await run(id);
  const { fetch } = await import(`./${id}.fixture.mjs`);
  return connectors.get(id).read({
    credentials: { ...creds, ...credentials },
    previous,
    now,
    fetch: async (url, options) => {
      const body = answer(new URL(url), options);
      return body ? new Response(JSON.stringify(body), { status: body.status ?? 200 }) : fetch(url, options);
    },
  });
}

test('Plaid: a bank that wants a new sign-in asks for one', async () => {
  await assert.rejects(
    readBank('plaid', url =>
      url.pathname === '/accounts/balance/get'
        ? { status: 400, error_type: 'ITEM_ERROR', error_code: 'ITEM_LOGIN_REQUIRED' }
        : null,
    ),
    { code: 'consent_expired' },
  );
});

test('an account without a balance is left out and named, never saved as nothing', async () => {
  const { accounts, transactions, warnings } = await readBank('plaid', url =>
    url.pathname === '/accounts/balance/get'
      ? {
          accounts: [
            { account_id: 'acc-chk', name: 'Everyday', type: 'depository', balances: { iso_currency_code: 'USD' } },
            {
              account_id: 'acc-2',
              name: 'Savings',
              type: 'depository',
              balances: { current: 5, iso_currency_code: 'USD' },
            },
          ],
        }
      : null,
  );
  assert.deepEqual(
    accounts.map(a => [a.name, a.amount]),
    [['Savings', '5.00']],
  );
  assert.equal(transactions.length, 0, 'its rows wait with it');
  assert.ok(warnings.includes('Everyday: the bank returned no balance, so it was left out.'));
});

test('rows without an ID: equal ones stay apart, and one that can’t be read is counted', async () => {
  const row = { account: 'ba-1', status: 'posted', postDate: '2025-01-09', amount: '-3.20', description: 'COFFEE' };
  const answer = url =>
    url.pathname.endsWith('/transactions')
      ? { data: [row, row, { ...row, amount: 'n/a' }, { ...row, postDate: '' }] }
      : null;
  const first = await readBank('basiq', answer);
  const ids = first.transactions.map(t => t.externalId);
  assert.equal(new Set(ids).size, 2);
  assert.ok(first.warnings.includes('Basiq: 2 transactions could not be read and were left out.'));
  const again = await readBank('basiq', answer);
  assert.deepEqual(
    again.transactions.map(t => t.externalId),
    ids,
    'the next read finds the same ones',
  );
});

test('a listing cut short is asked for again from the same day, with more pages, until it is whole', async () => {
  const pagesOf = total => {
    const asked = [];
    const answer = url => {
      if (!url.pathname.endsWith('/transactions')) return null;
      asked.push(url.searchParams.get('filter') ?? '');
      const page = Number(url.searchParams.get('page') ?? 1);
      const row = { id: `r${page}`, account: 'ba-1', status: 'posted', postDate: '2025-01-09', amount: '-1' };
      return {
        data: [{ ...row, description: 'Row' }],
        links: page < total ? { next: `https://au-api.basiq.io${url.pathname}?page=${page + 1}` } : {},
      };
    };
    return { answer, take: () => asked.splice(0) };
  };
  const { answer, take } = pagesOf(30);
  const first = await readBank('basiq', answer);
  const from = take()[0];
  const coverage = first.transactionCoverage.find(c => c.accountExternalId === 'ba-1');
  assert.deepEqual([first.transactions.length, coverage.status, coverage.unread.pages], [20, 'partial', 40]);
  const accounts = { 'ba-1': '2025-02-01T00:00:00Z', 'ba-2': '2025-02-01T00:00:00Z' };
  const previous = { syncedAt: '2025-02-01T00:00:00Z', accounts, unread: { 'ba-1': coverage.unread } };
  const next = await readBank('basiq', answer, { previous });
  assert.equal(take()[0], from, 'from the same day');
  assert.equal(next.transactions.length, 30);
  assert.ok(next.transactionCoverage.every(c => c.status === 'complete' && !c.unread));
});

test('Belvo: every page of accounts is read', async () => {
  const account = n => ({ id: `acc-${n}`, name: `Cuenta ${n}`, category: 'CHECKING_ACCOUNT', currency: 'MXN' });
  const { accounts } = await readBank('belvo', url =>
    url.pathname === '/api/accounts/'
      ? url.searchParams.get('page') === '2'
        ? { results: [{ ...account(2), balance: { current: 2 } }], next: null }
        : {
            results: [{ ...account(1), balance: { current: 1 } }],
            next: 'https://api.belvo.com/api/accounts/?page=2',
          }
      : null,
  );
  assert.deepEqual(
    accounts.map(a => a.externalId),
    ['acc-1', 'acc-2'],
  );
});

test('Questrade: a row two windows share is kept once, two equal ones both, and a cut read keeps its windows', async () => {
  const fee = {
    transactionDate: '2025-01-01T00:00:00.000000-05:00',
    type: 'Fees and rebates',
    action: '',
    netAmount: -1,
    currency: 'CAD',
  };
  // 2025-02-01 less 31 days: the last day of one window and the first of the next.
  let calls = 0;
  const { fetch } = await import('./questrade.fixture.mjs');
  const read = async failAt => {
    calls = 0;
    return connectors.get('questrade').details({
      credentials: { refreshToken: 'synthetic-questrade-refresh' },
      previous: null,
      now,
      fetch: async (url, options) => {
        if (new URL(url).pathname.endsWith('/activities')) {
          calls++;
          if (calls === failAt) return new Response('{}', { status: 503 });
          return new Response(JSON.stringify({ activities: calls <= 2 ? [fee, fee] : [] }));
        }
        if (new URL(url).pathname.endsWith('/symbols')) {
          return new Response(JSON.stringify({ symbols: [{ symbolId: 8049, currency: 'CAD' }] }));
        }
        return fetch(url, options);
      },
    });
  };
  const whole = await read();
  assert.equal(whole.activities.length, 2);
  assert.equal(whole.positions[1].currency, 'CAD', 'as listed, whatever the symbol ends in');
  const cut = await read(2);
  assert.deepEqual(
    cut.activities.map(a => a.externalId),
    whole.activities.map(a => a.externalId),
  );
  assert.equal(cut.coverage.activityFrom, '2025-01-01');
  assert.equal(cut.coverage.historyComplete, false);
  assert.match(cut.warnings.join(), /Older activity could not be read/);
});

test('Trading 212: a sale sent with a negative quantity counts, and a history without sales is read once more', async () => {
  const { fetch, fields: credentials } = fixture;
  const read = previous =>
    connectors.get('trading212').details({
      credentials,
      previous,
      now,
      fetch: async (url, options) => {
        const response = await fetch(url, options);
        if (!new URL(url).pathname.endsWith('/orders')) return response;
        const body = await response.json();
        for (const { order, fill } of body.items) if (order.side === 'SELL') fill.quantity = -fill.quantity;
        return new Response(JSON.stringify(body));
      },
    });
  const first = await read(null);
  const sale = first.activities.find(a => a.externalId === 'order:3:31');
  assert.ok(sale, 'the sale is not dropped');
  assert.deepEqual([sale.kind, sale.quantity, sale.amount], ['TradeClose', '20', '1505.88']);
  // As an earlier version saved it: everything read to the end, the sale left out.
  const { salesRead: _new, ...coverage } = first.coverage;
  const older = { ...first, coverage, activities: first.activities.filter(a => a !== sale) };
  const again = await read(older);
  assert.ok(again.activities.some(a => a.externalId === sale.externalId));
  assert.equal(again.coverage.salesRead, true);
});

test('a broker that gives no account value leaves the account out or stops, never saving 0.00', async () => {
  const without = async (id, path, body) => {
    const { fetch, fields } = await import(`./${id}.fixture.mjs`);
    return connectors.get(id).read({
      credentials: connectors.get(id).validate(fields),
      previous: {},
      now,
      fetch: async (url, options) =>
        new URL(url).pathname.endsWith(path) ? new Response(JSON.stringify(body)) : fetch(url, options),
    });
  };
  await assert.rejects(without('tastytrade', '/balances', { data: {} }), /no account value/);
  await assert.rejects(without('questrade', '/balances', {}), /no account value/);
  await assert.rejects(without('trading212', '/account/cash', {}), /no account value/);
  await assert.rejects(without('alpaca', '/v2/account', { account_number: 'A1' }), /no account value/);
  const owing = await without('alpaca', '/v2/account', { account_number: 'A1', equity: '-5' });
  assert.equal(owing.accounts[0].amount, '0.00');
  assert.match(owing.warnings.join(), /less than nothing/);
});

/** One connector's details with some of its fixture's answers replaced, by the end of their path. */
async function detailsWith(id, answers, { previous = null } = {}) {
  const { fetch, fields } = await import(`./${id}.fixture.mjs`);
  return connectors.get(id).details({
    credentials: connectors.get(id).validate(fields),
    previous,
    now,
    fetch: async (url, options) => {
      const u = new URL(url);
      const path = Object.keys(answers).find(end => u.pathname.endsWith(end));
      if (!path) return fetch(url, options);
      const answer = typeof answers[path] === 'function' ? answers[path](u) : answers[path];
      return answer === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(answer));
    },
  });
}
const figures = positions => Object.fromEntries(positions.map(p => [p.externalId, [p.invested, p.pnl, p.currency]]));

test('Trading 212: a holding whose currency isn’t told has no value, and the rest still reads', async () => {
  const apple = { ticker: 'AAPL_US_EQ', shortName: 'AAPL', name: 'Apple', currencyCode: 'USD', type: 'STOCK' };
  const missing = await detailsWith('trading212', { '/metadata/instruments': [apple] });
  assert.deepEqual(figures(missing.positions), {
    AAPL_US_EQ: ['1500.00', '500.00', 'USD'],
    VUSAl_EQ: [null, null, null],
  });
  assert.equal(missing.positions[1].quantity, '100', 'it is still held');
  assert.match(missing.warnings.join(), /which currency VUSAl/);
  assert.equal(missing.activities.length, 7);
  // The unvalued one is named as such, and what is left is not called cash.
  const rows = portfolios(missing, { currency: 'USD', accountValue: '10500.00' });
  assert.deepEqual(
    rows.map(r => [r.name, r.value]),
    [
      ['Not valued', '8500.00'],
      ['Direct', '2000.00'],
    ],
  );
});

test('Trading 212: when the instrument list can’t be read, only currencies it told before are used', async () => {
  const first = (await run('trading212')).details;
  const known = {
    AAPL_US_EQ: ['1500.00', '500.00', 'USD'],
    VUSAl_EQ: ['6000.00', '500.00', 'GBP'],
  };
  for (const answer of [null, { error: 'synthetic' }]) {
    const later = await detailsWith('trading212', { '/metadata/instruments': answer }, { previous: first });
    assert.deepEqual(figures(later.positions), known);
    assert.equal(later.positions[1].symbol, 'VUSA');
    assert.doesNotMatch(later.warnings.join(), /currency/);
    // Kept for the sync after this one too.
    const third = await detailsWith('trading212', { '/metadata/instruments': null }, { previous: later });
    assert.deepEqual(figures(third.positions), known);
  }
  // Saved by an earlier version, a position's own currency may be the account's, taken for its own.
  const { instruments: _new, ...coverage } = first.coverage;
  const older = {
    ...first,
    coverage,
    positions: first.positions.map(p => ({ ...p, currency: 'EUR', invested: '600000.00' })),
  };
  const unread = await detailsWith('trading212', { '/metadata/instruments': null }, { previous: older });
  assert.ok(unread.positions.every(p => p.invested === null && p.currency === null));
});

test('Questrade: a holding whose currency isn’t told is not guessed from its symbol', async () => {
  const first = await detailsWith('questrade', {});
  const unread = await detailsWith('questrade', { '/symbols': null });
  assert.deepEqual(figures(unread.positions), { 9292: [null, null, null], 8049: [null, null, null] });
  assert.match(unread.warnings.join(), /which currency XEQT\.TO, AAPL/);
  const later = await detailsWith('questrade', { '/symbols': null }, { previous: first });
  assert.deepEqual(figures(later.positions), figures(first.positions));
});

test('tastytrade: holdings, balance and history are the first account’s, whatever its number', async () => {
  const position = (symbol, over = {}) => ({
    symbol,
    'underlying-symbol': symbol,
    'instrument-type': 'Equity',
    quantity: 10,
    multiplier: 1,
    'average-open-price': '40',
    'close-price': '50',
    'quantity-direction': 'Long',
    ...over,
  });
  const details = await detailsWith('tastytrade', {
    '/customers/me/accounts': {
      data: { items: ['200', '100'].map(number => ({ account: { 'account-number': number } })) },
    },
    '/200/balances': { data: { 'net-liquidating-value': '1000.00', 'cash-balance': '500.00' } },
    '/100/balances': { data: { 'net-liquidating-value': '9000.00', 'cash-balance': '0.00' } },
    '/transactions': { data: { items: [] }, pagination: { 'total-pages': 1 } },
    '/200/positions': { data: { items: [position('FIRST')] } },
    '/100/positions': { data: { items: [position('SECOND')] } },
  });
  assert.deepEqual(
    details.positions.map(p => p.symbol),
    ['FIRST'],
  );
  assert.equal(details.balances[0].accounts[0].total, '1000.00');
});

test('tastytrade and Trading 212: a missing price or cost leaves the gain unknown', async () => {
  const base = { symbol: 'MSFT', 'instrument-type': 'Equity', quantity: 10, 'quantity-direction': 'Long' };
  const tasty = async over =>
    (await detailsWith('tastytrade', { '/positions': { data: { items: [{ ...base, ...over }] } } })).positions[0];
  const noPrice = await tasty({ 'average-open-price': '40', 'close-price': null });
  assert.deepEqual([noPrice.invested, noPrice.pnl], ['400.00', null]);
  const noCost = await tasty({ 'close-price': '50' });
  assert.deepEqual([noCost.invested, noCost.pnl, noCost.investedIsValue], ['500.00', null, true]);
  const { positions } = await detailsWith('trading212', {
    '/equity/portfolio': [{ ticker: 'AAPL_US_EQ', quantity: 10, currentPrice: 200 }],
  });
  assert.deepEqual([positions[0].invested, positions[0].pnl], ['2000.00', null]);
});

/** Questrade syncs a day apart over these movements, until its history is whole: each sync's coverage and requests. */
async function questradeSyncs(rows, { previous: start = null, most = 15, from = '2026-12-28T12:00:00Z' } = {}) {
  let previous = start;
  const { fetch } = await import('./questrade.fixture.mjs');
  const syncs = [];
  const found = new Set();
  for (let i = 0; i < most; i++) {
    const windows = [];
    const at = Date.parse(from) + i * 86_400_000;
    previous = await connectors.get('questrade').details({
      credentials: { refreshToken: 'synthetic-questrade-refresh' },
      previous,
      now: () => new Date(at),
      fetch: async (url, options) => {
        const u = new URL(url);
        if (!u.pathname.endsWith('/activities')) return fetch(url, options);
        const [first, last] = ['startTime', 'endTime'].map(name => Date.parse(u.searchParams.get(name)));
        assert.ok(last - first <= 31 * 86_400_000 && last > first);
        windows.push([first, last]);
        const inside = rows.filter(
          r => Date.parse(r.transactionDate) >= first && Date.parse(r.transactionDate) <= last,
        );
        return new Response(JSON.stringify({ activities: inside }));
      },
    });
    for (const a of previous.activities) found.add(a.externalId);
    syncs.push({ ...previous.coverage, windows, warnings: previous.warnings.join(), found: found.size });
    if (previous.coverage.historyComplete) break;
  }
  return { syncs, details: previous };
}
const deposit = day => ({
  transactionDate: `${day}T00:00:00.000000-05:00`,
  type: 'Deposits',
  action: 'CON',
  netAmount: 1000,
  currency: 'CAD',
});

test('Questrade: a dormant account is read back past its quiet years, and is finished once', async () => {
  const { syncs, details } = await questradeSyncs([deposit('2023-01-01'), deposit('2012-06-04')]);
  assert.equal(syncs[0].historyComplete, false);
  assert.match(syncs[0].warnings, /before 2023-12-\d\d/);
  assert.ok(syncs.every(s => s.windows.length <= 36));
  assert.ok(syncs.length > 5 && syncs.length < 13, `${syncs.length} syncs`);
  assert.equal(syncs.at(-1).found, 2);
  assert.equal(syncs.at(-1).historyComplete, true);
  assert.equal(syncs.at(-1).warnings, '');
  // From then on, only the newest days.
  const [next] = (await questradeSyncs([], { previous: details, from: '2027-01-20T12:00:00Z' })).syncs;
  assert.equal(next.historyComplete, true);
  assert.ok(next.windows.length <= 3);
});

test('Questrade: a history an earlier version called whole after two quiet years goes on', async () => {
  const previous = {
    activities: [],
    coverage: { activityFrom: '2024-12-14', activityTo: '2026-12-27', historyComplete: true },
  };
  // On the day the earlier read stopped in, later than midnight.
  const { syncs } = await questradeSyncs([deposit('2024-12-14'), deposit('2023-01-01')], { previous });
  assert.equal(syncs[0].historyComplete, false);
  assert.equal(syncs[0].found, 2);
  assert.ok(syncs[0].activityFrom < '2023-01-01');
  assert.equal(syncs.at(-1).historyComplete, true);
});
