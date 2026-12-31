// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The read tools that explain: worked-out figures over small synthetic workspaces, at the share owned, with what isn't
// known left unknown; and the same answers as the pages' own calculations over the sample.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createReadTools } from '../../../server/assistant/readtools.mjs';
import { createFigures } from '../../../server/figures.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { addDays, localDate, shiftMonth } from '../../../shared/core/period.mjs';
import { withStore } from '../../lib/store.mjs';

const today = localDate();
const thisMonth = today.slice(0, 7);
const month = back => shiftMonth(thisMonth, -back);
const account = (id, more = {}) => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Synthetic bank',
  kind: 'Cash',
  amount: '1000.00',
  currency: 'EUR',
  asOf: today,
  fx: '1',
  fxDate: today,
  ...more,
});
let next = 0;
const row = (accountId, date, kind, amount, more = {}) => ({
  id: `row-${next++}`,
  accountId,
  date,
  description: `Synthetic ${kind}`,
  amount,
  kind,
  category: kind === 'Income' ? 'Salary' : 'Groceries',
  ...more,
});
const saved = (store, accounts, transactions) =>
  store.save({ ...demoWorkspace(), demo: false, accounts, transactions });

test('cash flow: each month at the share owned, one-offs apart, the running month not averaged', () =>
  withStore(async store => {
    saved(
      store,
      [account('own'), account('joint', { share: 50 })],
      [
        row('own', `${month(3)}-20`, 'Expense', '80.00'), // the records begin late in this month
        row('own', `${month(2)}-10`, 'Income', '2000.00'),
        row('own', `${month(2)}-12`, 'Expense', '500.00'),
        row('joint', `${month(2)}-14`, 'Expense', '200.00'),
        row('own', `${month(1)}-10`, 'Income', '2000.00'),
        row('own', `${month(1)}-12`, 'Expense', '900.00'),
        row('own', `${month(1)}-13`, 'Expense', '300.00', { reviewed: 'oneoff' }),
        row('own', `${month(1)}-15`, 'Transfer', '750.00'),
        row('own', `${thisMonth}-01`, 'Expense', '50.00'),
      ],
    );
    const flow = createReadTools(store).call('cash_flow', {});
    const of = back => flow.months.find(m => m.month === month(back));
    assert.deepEqual(
      flow.months.map(m => [m.month, m.whole]),
      [
        [month(3), false],
        [month(2), true],
        [month(1), true],
        [thisMonth, false],
      ],
      'months before anything was recorded are left out',
    );
    // 500 of your own and half of the joint 200.
    assert.deepEqual(
      [of(2).income, of(2).spending, of(2).kept, of(2).savingsRatePercent],
      ['2000.00', '600.00', '1400.00', 70],
    );
    // The transfer counts in neither; the one-off counts, but not as usual.
    assert.deepEqual([of(1).spending, of(1).usualSpending], ['1200.00', '900.00']);
    assert.deepEqual(flow.averages, {
      wholeMonths: 2,
      income: '2000.00',
      spending: '900.00',
      kept: '1100.00',
      usualIncome: '2000.00',
      usualSpending: '750.00',
      savingsRatePercent: 55,
    });
    assert.deepEqual(flow.unknown, []);
    assert.throws(() => createReadTools(store).call('cash_flow', { from: '2010-01-01' }), /at most 36 months/);
  }));

test('cash flow: past amounts at the rate of their day; a month with no rate at all is unknown, the others stay', () =>
  withStore(async store => {
    saved(
      store,
      [account('usd', { currency: 'USD' }), account('gbp', { currency: 'GBP' })],
      [
        row('usd', `${month(2)}-02`, 'Income', '100.00'),
        row('usd', `${month(1)}-10`, 'Income', '100.00'),
        row('gbp', `${month(1)}-11`, 'Expense', '10.00'),
      ],
    );
    store.cache.put('fx-latest', { date: today, rates: { EUR: '1', USD: '1', CHF: '1' } });
    store.rates.put([
      [`${month(12)}-01`, 'USD', '1'],
      [`${month(12)}-01`, 'CHF', '1'],
      [`${month(2)}-01`, 'USD', '2'],
      [`${month(1)}-09`, 'USD', '4'],
    ]);
    const flow = createReadTools(store).call('cash_flow', { currency: 'CHF' });
    assert.equal(flow.months[0].income, '50.00');
    assert.deepEqual([flow.months[1].income, flow.months[1].spending, flow.months[1].kept], [null, null, null]);
    assert.ok(flow.unknown.some(line => line.includes(`Left out, no exchange rate: payments in ${month(1)} (1)`)));
    assert.equal(flow.averages.wholeMonths, 1, 'an unknown month is not averaged');
  }));

test('spending against usual: the category that rose, by how much, and nothing to compare said as that', () =>
  withStore(async store => {
    const paid = (back, amount, category) => row('own', `${month(back)}-05`, 'Expense', amount, { category });
    saved(
      store,
      [account('own')],
      [
        ...[4, 3, 2].flatMap(back => [paid(back, '100.00', 'Groceries'), paid(back, '50.00', 'Transport')]),
        paid(1, '160.00', 'Groceries'),
        paid(1, '50.00', 'Transport'),
      ],
    );
    const tools = createReadTools(store);
    const [from, to] = [`${month(1)}-01`, addDays(`${thisMonth}-01`, -1)];
    const changes = tools.call('spending_changes', { from, to });
    assert.deepEqual([changes.total, changes.usual, changes.soFar], ['210.00', '150.00', false]);
    assert.deepEqual(changes.categories[0], {
      category: 'Groceries',
      amount: '160.00',
      usual: '100.00',
      difference: '60.00',
    });
    assert.equal(changes.comparedWith.length, 3);
    const first = tools.call('spending_changes', { from: `${month(4)}-01`, to: addDays(`${month(3)}-01`, -1) });
    assert.equal(first.usual, null);
    assert.ok(first.unknown.some(line => /No earlier spending to compare with/.test(line)));
  }));

test('net worth changes: a transfer with no direction hides only what was moved', () =>
  withStore(async store => {
    const from = `${month(1)}-01`;
    const to = addDays(`${thisMonth}-01`, -1);
    saved(
      store,
      [account('own')],
      [
        row('own', from, 'Income', '2000.00'),
        row('own', to, 'Expense', '500.00'),
        row('own', `${month(1)}-10`, 'Transfer', '40.00'),
        row('own', addDays(from, -1), 'Expense', '999.00'), // the day before is not in the period
      ],
    );
    const why = createReadTools(store).call('net_worth_changes', { from, to });
    assert.deepEqual(why.cash, {
      balancesChanged: '0.00', // the balance was never updated: the 1,500 kept is not in net worth
      moneyIn: '2000.00',
      moneyOut: '-500.00',
      movedBetweenAccounts: null,
    });
    assert.equal(why.netWorth.change, '0.00');
    assert.ok(
      why.unknown.some(line => /changed by 0\.00, but recorded payments come to 1500\.00, apart from/.test(line)),
    );
    assert.deepEqual(why.incomplete, [
      { account: 'Synthetic own', part: 'cash', reason: 'a transfer doesn’t say which way it went' },
    ]);
  }));

test('net worth today is today’s balances, not the snapshot saved earlier in the month, and reading saves nothing', () =>
  withStore(async store => {
    saved(store, [account('own', { amount: '1300.00' })], []);
    const kept = [
      { month: month(1), date: addDays(`${thisMonth}-01`, -1), accounts: [account('own', { amount: '1000.00' })] },
      { month: thisMonth, date: `${thisMonth}-01`, accounts: [account('own', { amount: '1100.00' })] },
    ];
    store.cache.put('snapshots', kept);
    const tools = createReadTools(store);
    const now = tools.call('net_worth', { from: `${month(1)}-01` });
    assert.deepEqual(
      [now.amount, now.months.at(-1).amount, now.months.at(-1).change],
      ['1300.00', '1300.00', '300.00'],
    );
    const why = tools.call('net_worth_changes', { from: `${thisMonth}-01`, to: today });
    assert.deepEqual(why.netWorth, { start: '1000.00', end: '1300.00', change: '300.00' });
    assert.deepEqual(store.cache.get('snapshots'), kept);
    assert.equal(createFigures(store).snapshots.months({ today }).rows.at(-1).netWorth, 1300, 'as the Overview has it');
  }));

test('net worth: a month with no rate for an account is unknown, and only that one and the change after it', () =>
  withStore(async store => {
    saved(store, [account('own')], []);
    const end = back => addDays(`${month(back - 1)}-01`, -1);
    const dollars = account('dollars', { currency: 'USD', fx: '2' });
    store.cache.put('snapshots', [
      { month: month(3), date: end(3), accounts: [account('own'), dollars] },
      { month: month(2), date: end(2), accounts: [account('own')] },
      { month: month(1), date: end(1), accounts: [account('own')] },
    ]);
    store.cache.put('fx-latest', { date: today, rates: { EUR: '1', GBP: '1' } });
    const tools = createReadTools(store);
    const ask = back => tools.call('net_worth', { from: `${month(back)}-01`, to: end(1), currency: 'GBP' });
    assert.deepEqual(
      ask(3).months.map(row => [row.amount, row.change]),
      [
        [null, null],
        ['1000.00', null],
        ['1000.00', '0.00'],
      ],
    );
    assert.ok(ask(3).unknown.some(line => /unknown for some months: no exchange rate for account dollars/.test(line)));
    assert.ok(ask(2).unknown.some(line => /change in .* is unknown: the month before/.test(line)));
    assert.deepEqual([ask(1).months[0].amount, ask(1).months[0].change], ['1000.00', '0.00']);
    assert.ok(!ask(1).unknown.some(line => /exchange rate for account/.test(line)));
  }));

test('net worth: a month with a balance not known has no amount, and no gain or loss is read into it', () =>
  withStore(async store => {
    const end = addDays(`${thisMonth}-01`, -1);
    const blank = { amount: '0.00', balanceUnknown: true };
    const ask = (before, now) => {
      saved(store, [account('own', now), account('other')], []);
      const kept = [{ month: month(1), date: end, accounts: [account('own', before), account('other')] }];
      store.cache.put('snapshots', kept);
      const answer = createReadTools(store).call('net_worth', { from: `${thisMonth}-01` });
      assert.deepEqual(store.cache.get('snapshots'), kept);
      return answer;
    };
    const lost = ask({}, blank);
    assert.deepEqual([lost.amount, lost.months[0].amount, lost.months[0].change], [null, null, null]);
    assert.ok(lost.unknown.some(line => /Monthly net worth is unknown: no balance known for account own/.test(line)));
    const found = ask(blank, {});
    assert.deepEqual([found.months[0].amount, found.months[0].change], ['2000.00', null]);
    assert.ok(found.unknown.some(line => /the month before has no balance known for account own/.test(line)));
    assert.deepEqual([ask({}, {}).months[0].amount, ask({}, {}).months[0].change], ['2000.00', '0.00']);
  }));

test('net worth changes: cash that doesn’t add up is said to the cent, and a moved exchange rate is named as a reason', () =>
  withStore(async store => {
    const from = `${month(1)}-01`;
    const to = addDays(`${thisMonth}-01`, -1);
    const why = (before, after, more = {}) => {
      saved(store, [account('own', { ...more, amount: after })], []);
      const at = (date, amount) => ({ month: date.slice(0, 7), date, accounts: [account('own', { ...more, amount })] });
      store.cache.put('snapshots', [at(addDays(from, -1), before), at(to, after)]);
      const answer = createReadTools(store).call('net_worth_changes', { from, to });
      return [answer.cash.balancesChanged, answer.unknown.find(line => /Cash balances changed/.test(line))];
    };
    const [half, said] = why('1000.00', '1000.50');
    assert.equal(half, '0.50');
    assert.match(said, /changed by 0\.50, but recorded payments come to 0\.00: a balance may not be up to date/);
    assert.deepEqual(why('1000.00', '1000.00'), ['0.00', undefined]);
    // The same dollars, worth twice as much: all of it is the exchange rate, so that is the first reason named.
    store.rates.put([
      [addDays(from, -1), 'USD', '2'],
      [to, 'USD', '1'],
    ]);
    const [gained, dollars] = why('1000.00', '1000.00', { currency: 'USD', fx: '1' });
    assert.equal(gained, '500.00');
    assert.match(dollars, /exchange rates may have moved, a balance may not be up to date/);
  }));

test('net worth changes: what investments made holds the exchange rate’s part, at the share owned', () =>
  withStore(async store => {
    const from = `${month(1)}-01`;
    const to = addDays(`${thisMonth}-01`, -1);
    const start = addDays(from, -1);
    const usd = (id, values, more = {}, activities = []) => {
      store.sources.put({ id: `source-${id}`, providerId: 'snaptrade', label: `Source of ${id}` });
      store.sources.putDetails(`source-${id}`, {
        accounts: [
          {
            accountExternalId: id,
            balances: values.map(([date, total]) => ({ date, accounts: [{ currency: 'USD', total }] })),
            positions: [],
            trades: [],
            activities,
            coverage: { activityFrom: start, activityTo: today },
          },
        ],
      });
      return account(id, {
        kind: 'Investments',
        currency: 'USD',
        amount: '100.00',
        source: {
          providerId: 'snaptrade',
          connectionId: `source-${id}`,
          externalAccountId: id,
          asOf: `${today}T00:00:00.000Z`,
        },
        ...more,
      });
    };
    const flat = [
      [start, '100.00'],
      [to, '100.00'],
    ];
    const grown = [
      [start, '100.00'],
      [to, '130.00'],
    ];
    const late = [
      [addDays(from, 9), '100.00'],
      [to, '100.00'],
    ];
    // Two dollars to the euro when the period starts, one when it ends.
    store.cache.put('fx-latest', { date: today, rates: { EUR: '1', USD: '1' } });
    store.rates.put([
      [start, 'USD', '2'],
      [to, 'USD', '1'],
    ]);
    const made = accounts => {
      saved(store, accounts, []);
      return createReadTools(store).call('net_worth_changes', { from, to, currency: 'EUR' });
    };
    const whole = made([usd('flat', flat)]);
    assert.deepEqual(whole.incomplete, []);
    assert.deepEqual(whole.investments, { balancesChanged: '50.00', moneyPutIn: '0.00', madeOrLost: '50.00' }); // 100 less 50
    assert.deepEqual(whole.netWorth, { start: '50.00', end: '100.00', change: '50.00' });
    // The months net_worth lists are the same ones: each at its own day's rate, as on Overview.
    const { months } = createReadTools(store).call('net_worth', { from: start, to, currency: 'EUR' });
    assert.deepEqual(
      months.map(m => [m.amount, m.change]),
      [
        ['50.00', null],
        ['100.00', '50.00'],
      ],
    );
    const midway = createReadTools(store).call('net_worth_changes', { from: addDays(from, 5), to, currency: 'EUR' });
    assert.deepEqual([midway.netWorth, midway.investments.balancesChanged], [null, null]);
    assert.equal(made([usd('flat', flat, { share: 50 })]).investments.madeOrLost, '25.00');
    assert.equal(made([usd('grown', grown)]).investments.madeOrLost, '80.00'); // 130 less 50
    // 100 dollars in while one is worth half a euro, 60 out once it is worth a whole one: 10 put in less than taken out.
    const flow = (kind, date, amount) => ({
      kind,
      date: `${date}T12:00:00Z`,
      amount,
      currency: 'USD',
      description: kind,
    });
    const moved = usd('moved', flat, {}, [
      flow('Deposit', addDays(from, 4), '100.00'),
      flow('Withdrawal', addDays(from, 19), '-60.00'),
    ]);
    store.rates.put([[addDays(from, 14), 'USD', '1']]);
    const { moneyPutIn, madeOrLost } = made([moved]).investments;
    assert.deepEqual([moneyPutIn, madeOrLost], ['-10.00', '60.00']); // 100 less 50, plus 10
    const partial = made([usd('late', late)]);
    assert.equal(partial.investments.madeOrLost, null);
    assert.match(partial.incomplete[0].reason, /known only from/);
  }));

test('the forecast says what its runway leaves out, and a balance not updated for long', () =>
  withStore(async store => {
    const paid = [row('own', `${month(2)}-01`, 'Expense', '100.00'), row('own', `${month(1)}-01`, 'Expense', '100.00')];
    const unpriced = account('fund', { kind: 'Investments', balanceUnknown: true });
    saved(store, [account('own', { asOf: addDays(today, -200) }), unpriced], paid);
    const { runway, unknown } = createReadTools(store).call('cash_forecast', {});
    assert.equal(runway.months, 10);
    assert.equal(runway.monthsWithInvestments, null);
    assert.ok(unknown.some(line => line.includes('Synthetic fund')));
    assert.ok(unknown.some(line => /Synthetic own.*last updated/.test(line)));
    saved(store, [account('own')], paid);
    assert.equal(createReadTools(store).call('cash_forecast', {}).runway.monthsWithInvestments, 10);
    // An account is told apart by what it is, not by its name: two can share one.
    saved(store, [account('own', { name: 'Same' }), { ...unpriced, name: 'Same' }], paid);
    const { runway: named } = createReadTools(store).call('cash_forecast', {});
    assert.deepEqual([named.months, named.monthsWithInvestments, named.cash], [10, null, '1000.00']);
    // Cash nobody has said is not no cash.
    saved(store, [account('own', { balanceUnknown: true })], paid);
    const { runway: blind } = createReadTools(store).call('cash_forecast', {});
    assert.deepEqual([blind.months, blind.monthsWithInvestments, blind.cash], [null, null, null]);
    assert.equal(blind.monthlySpending, '100.00');
    // Nor is it a forecast: with one account known and one not, only what doesn't rest on the total is said.
    saved(store, [account('own'), account('unread', { amount: '0.00', balanceUnknown: true })], paid);
    const part = createReadTools(store).call('cash_forecast', {});
    for (const key of ['cashToday', 'lowest', 'end', 'firstBelowZero', 'wantsToKeep', 'untilLowest', 'freeToSpend']) {
      assert.equal(part[key], null, key);
    }
    assert.notEqual(part.monthlyAssumed.everydaySpending, null);
    assert.ok(part.unknown.some(line => /Balance not known, so left out: Synthetic unread/.test(line)));
  }));

test('nothing to forecast is said, not an error', () =>
  withStore(async store => {
    for (const accounts of [[], [account('own')]]) {
      saved(store, accounts, []);
      const forecast = createReadTools(store).call('cash_forecast', {});
      assert.deepEqual([forecast.cashToday, forecast.lowest, forecast.runway], [null, null, null]);
      assert.ok(forecast.unknown.some(line => /Not enough is recorded to forecast/.test(line)));
    }
  }));

test('investment tools without any investments say so, and an account with only a value is named', () =>
  withStore(async store => {
    saved(store, [account('own')], []);
    const tools = createReadTools(store);
    const names = ['investment_performance', 'investment_income', 'investment_fees', 'portfolio_mix'];
    for (const name of names) {
      assert.ok(tools.call(name, {}).unknown.includes('No investment accounts recorded.'), name);
    }
    assert.equal(tools.call('investment_performance', {}).timeWeightedPercent, null);
    saved(store, [account('fund', { kind: 'Investments' })], []);
    for (const name of names) {
      assert.ok(
        tools.call(name, {}).unknown.some(line => /account fund has a value but no holdings/.test(line)),
        name,
      );
    }
  }));

test('investment answers are the pages’ own figures, and reading them changes nothing', () =>
  withStore(async store => {
    store.save(demoWorkspace());
    const rates = { EUR: '1', USD: '1.10' };
    store.cache.put('fx-latest', { date: today, rates });
    const { analytics } = createFigures(store);
    const tools = createReadTools(store);
    const before = store.backup.snapshot();
    const period = { from: addDays(today, -364), to: today, currency: 'EUR' };
    const cents = value => value.toFixed(2);
    const rounded = value => Math.round(value * 100) / 100;

    const returns = analytics.returns({ ...period, rates });
    const performance = tools.call('investment_performance', {});
    assert.equal(performance.timeWeightedPercent, rounded(returns.time));
    assert.equal(performance.moneyWeightedPercent, rounded(returns.money));
    const drivers = analytics.contributions({ ...period, rates });
    assert.deepEqual(
      performance.drivers.map(driver => driver.total),
      drivers.items.map(item => cents(item.total)),
    );
    assert.equal(
      tools.call('investment_income', {}).received,
      cents(analytics.dividends({ ...period, rates }).received),
    );
    assert.equal(tools.call('investment_fees', {}).total, cents(analytics.fees({ ...period, rates }).total));

    const mix = tools.call('portfolio_mix', {});
    const shares = mix.assetClasses.reduce((sum, row) => sum + row.percent, 0);
    assert.ok(Math.abs(shares - 100) < 0.05, `the classes add up to the whole (${shares})`);
    assert.deepEqual(
      mix.checks.map(check => check.title),
      analytics.risk({ currency: 'EUR', rates }).checks.map(check => check.title),
    );
    assert.deepEqual(store.backup.snapshot(), before);
  }));

test('fund overlap: what two funds share, one company held directly and inside both, and a fund nobody has read', () =>
  withStore(async store => {
    const [company, other] = ['XX0000000019', 'XX0000000027'];
    const position = (symbol, isin, invested, assetClass = 'ETF') => ({
      symbol,
      name: `Synthetic ${symbol}`,
      isin,
      assetClass,
      quantity: '10',
      invested,
      pnl: '0.00',
      currency: 'EUR',
      direction: 'Long',
    });
    store.sources.put({ id: 'source-fund', providerId: 'snaptrade', label: 'Synthetic source' });
    store.sources.putDetails('source-fund', {
      accounts: [
        {
          accountExternalId: 'fund',
          positions: [
            position('WORLD', 'XX0000000035', '1000.00'),
            position('TECH', 'XX0000000043', '500.00'),
            position('OTHER', 'XX0000000050', '300.00'),
            position('ONE', company, '200.00', 'Stock'),
            { ...position('CASH', 'XX0000000068', '0.00'), name: 'Synthetic SOFR overnight ETF', invested: '400.00' },
          ],
        },
      ],
    });
    const source = {
      providerId: 'snaptrade',
      connectionId: 'source-fund',
      externalAccountId: 'fund',
      asOf: `${today}T00:00:00Z`,
    };
    saved(store, [account('fund', { kind: 'Investments', amount: '4000.00', share: 50, source })], []);
    const isins = createFigures(store).analytics.fundIsins();
    const keyOf = isin => Object.keys(isins).find(key => isins[key] === isin);
    const lines = weights => ({ lines: weights, source: 'Synthetic issuer', asOf: '2026-11-20' });
    store.cache.put('provider-facts-v1', {
      version: 1,
      entries: {},
      lines: {
        [keyOf('XX0000000035')]: lines([
          [company, 'USD', 10, 'COMPANY ONE INC'],
          [other, 'USD', 90, 'COMPANY TWO INC'],
        ]),
        [keyOf('XX0000000043')]: lines([[company, 'USD', 40, 'COMPANY ONE INC']]),
      },
    });
    const answer = createReadTools(store).call('fund_overlap', {});
    assert.deepEqual(answer.fundsCompared.toSorted(), ['Synthetic TECH', 'Synthetic WORLD']);
    assert.deepEqual([answer.pairs.length, answer.pairs[0].percent, answer.pairs[0].companiesInBoth], [1, 10, 1]);
    // A fund earning the overnight rate is cash in all but name: it holds no companies to know.
    assert.deepEqual(
      answer.unknown.filter(line => /Contents/.test(line)),
      ['Contents not known: Synthetic OTHER.'],
    );
    // Nor is it a country nobody knows: 1,000 of the 1,200 invested is.
    assert.equal(createReadTools(store).call('portfolio_mix', {}).countriesUnknownPercent, 83.33);
    // At half: 100 held directly, 10% of 500 and 40% of 250 through the funds, of 1,200 invested.
    const [held] = answer.heldMoreThanOnce;
    assert.deepEqual(
      [answer.heldMoreThanOnce.length, held.name, held.value, held.percent],
      [1, 'Synthetic ONE', '250.00', 20.83],
    );
    assert.deepEqual(held.through.map(route => [route.holding, route.directly, route.value]).toSorted(), [
      ['Synthetic ONE', true, '100.00'],
      ['Synthetic TECH', false, '100.00'],
      ['Synthetic WORLD', false, '50.00'],
    ]);
  }));

test('the forecast reads planned transfers without dropping the ones that have passed', () =>
  withStore(async store => {
    saved(store, [account('own'), account('pot')], [row('own', `${month(1)}-05`, 'Expense', '300.00')]);
    const kept = [
      { id: 'past', from: 'own', to: 'pot', date: '2020-01-01', amount: '10.00', currency: 'EUR', note: '' },
    ];
    store.cache.put('planned-transfers-v1', kept);
    const forecast = createReadTools(store).call('cash_forecast', {});
    assert.equal(forecast.cashToday, '2000.00');
    assert.equal(forecast.days, 90);
    assert.deepEqual(store.cache.get('planned-transfers-v1'), kept);
  }));

test('a household member’s answers hold nothing of the others’ accounts, in any tool', () =>
  withStore(async store => {
    const broker = (id, owners, symbol) => {
      store.sources.put({ id: `source-${id}`, providerId: 'snaptrade', label: `Source of ${id}` });
      store.sources.putDetails(`source-${id}`, {
        accounts: [
          {
            accountExternalId: id,
            positions: [{ symbol, quantity: '5', invested: '90.00', pnl: '10.00', currency: 'EUR', direction: 'Long' }],
          },
        ],
      });
      return account(id, {
        kind: 'Investments',
        amount: '100.00',
        owners,
        source: {
          providerId: 'snaptrade',
          connectionId: `source-${id}`,
          externalAccountId: id,
          asOf: `${today}T00:00:00.000Z`,
        },
      });
    };
    const monthly = (accountId, description) =>
      [91, 61, 31, 1].map(ago =>
        row(accountId, addDays(today, -ago), 'Expense', '30.00', { description, category: 'Utilities' }),
      );
    saved(
      store,
      [
        account('theirs', { owners: { admin: 100 } }),
        account('mine', { owners: { m1: 100 } }),
        account('both', { owners: { admin: 50, m1: 50 } }),
        broker('private-broker', { admin: 100 }, 'SECRETCO'),
        broker('my-broker', { m1: 100 }, 'MYCO'),
      ],
      [...monthly('theirs', 'SECRET Gym'), ...monthly('mine', 'My Phone'), ...monthly('both', 'Our Internet')],
    );
    const tools = createReadTools(store);
    const answers = viewer =>
      asViewer(viewer, () =>
        Object.fromEntries(tools.list.map(({ name }) => [name, JSON.stringify(tools.call(name, {}))])),
      );
    const admin = answers({ id: 'admin', role: 'admin', mode: 'household' });
    const member = answers({ id: 'm1', role: 'member', mode: 'me' });
    const secret = /secret|theirs|private-broker/i;
    // The check itself works: the admin's answers name them, in the tools that name anything of the kind.
    for (const name of ['accounts', 'transactions', 'recurring_payments', 'portfolio_mix']) {
      assert.match(admin[name], secret);
    }
    for (const [name, answer] of Object.entries(member)) assert.doesNotMatch(answer, secret, name);
    assert.match(member.recurring_payments, /My Phone/);
    assert.match(member.portfolio_mix, /MYCO/);
    // Their own 30 and half of what is shared.
    const flow = JSON.parse(member.cash_flow);
    assert.equal(
      flow.months.reduce((sum, m) => sum + Number(m.spending), 0),
      4 * 45,
    );
    assert.equal(JSON.parse(member.cash_forecast).cashToday, '1500.00');
  }));

test('a wrong argument is answered with what is accepted, never with what was sent', () =>
  withStore(store => {
    const { call } = createReadTools(store);
    for (const [name, input, said] of [
      ['cash_flow', { from: '2026-02-31' }, /from is a real day written YYYY-MM-DD/],
      ['cash_flow', { period: 'SECRET' }, /takes only: from, to, currency/],
      ['budgets', { month: 'SECRET' }, /month is a month written YYYY-MM/],
      ['transactions', { limit: 501 }, /limit is a whole number from 1 to 500/],
      ['cash_flow', { currency: 'SECRET' }, /currency is one of: .*EUR/],
      ['cash_flow', { from: '2026-03-01', to: '2026-02-01' }, /from is after to/],
    ]) {
      assert.throws(
        () => call(name, input),
        error => error.status === 400 && said.test(error.message) && !error.message.includes('SECRET'),
        `${name} ${JSON.stringify(input)}`,
      );
    }
  }));

test('how one holding is doing: units, what was paid and the gain at the share owned; without a price no gain', () =>
  withStore(store => {
    const position = more => ({
      quantity: '5',
      invested: '90.00',
      pnl: '9.00',
      currency: 'EUR',
      direction: 'Long',
      ...more,
    });
    store.sources.put({ id: 'source', providerId: 'snaptrade', label: 'Broker' });
    store.sources.putDetails('source', {
      accounts: [
        {
          accountExternalId: 'broker',
          positions: [
            position({ symbol: 'UP', name: 'Up Corp' }),
            position({
              symbol: 'NOPRICE',
              name: 'Quiet Fund',
              pnl: '0.00',
              valueUnknown: true,
              openedAt: '2026-01-05',
            }),
          ],
        },
      ],
    });
    const source = {
      providerId: 'snaptrade',
      connectionId: 'source',
      externalAccountId: 'broker',
      asOf: `${today}T00:00:00.000Z`,
    };
    saved(store, [account('broker', { kind: 'Investments', amount: '189.00', share: 50, source })], []);
    const { holdings } = createReadTools(store).call('holdings', {});
    const figures = symbol => {
      const { quantity, paid, gain, gainPercent } = holdings.find(h => h.symbol === symbol);
      return { quantity, paid, gain, gainPercent };
    };
    assert.deepEqual(figures('UP'), { quantity: '5', paid: '45.00', gain: '4.50', gainPercent: 10 });
    assert.deepEqual(figures('NOPRICE'), { quantity: '5', paid: '45.00', gain: null, gainPercent: null });
  }));

test('the monthly plan and goals: what is due and what a goal needs a month; none saved is said', () =>
  withStore(store => {
    saved(store, [account('own')], []);
    const { call } = createReadTools(store);
    assert.deepEqual(call('monthly_plan', {}).unknown, ['No monthly plan saved.']);
    store.save(demoWorkspace());
    // The sample's lines are in dollars: with no rate their amounts are unknown and that is said, whether they are
    // followed is still known; with one they are in the reader's currency.
    const unrated = call('monthly_plan', { currency: 'GBP' });
    assert.deepEqual(
      unrated.thisMonth.lines.map(line => line.planned),
      [null, null],
    );
    assert.match(unrated.unknown.join(' '), /No exchange rate from USD/);
    store.cache.put('fx-latest', { date: today, rates: { EUR: '1', USD: '1.10', GBP: '0.88' } });
    const [fund] = call('monthly_plan', { currency: 'GBP' }).thisMonth.lines;
    assert.equal(fund.planned, '320.00'); // 400 dollars
    assert.equal(fund.status, unrated.thisMonth.lines[0].status);
    const by = addDays(today, 304);
    createFigures(store).goals.save({
      name: 'Boat',
      target: '1000',
      currency: 'EUR',
      date: by,
      accountIds: [],
      saved: '0',
    });
    const [goal] = call('goals', {}).goals;
    assert.equal(goal.by, by);
    assert.ok(Math.abs(Number(goal.monthlyNeeded) - 100) < 1, goal.monthlyNeeded);
  }));

test('bills, dividends and portfolio checks with no exchange rate are unknown, never a sum without them', () =>
  withStore(store => {
    const demo = demoWorkspace();
    store.save(demo);
    store.cache.put('fx-latest', { date: today, rates: { EUR: '1' } });
    const { recurring, analytics } = createFigures(store);
    recurring.add({ name: 'Synthetic rent', amount: '900', currency: 'USD', cadence: 'monthly', start: today });
    const tools = createReadTools(store);
    const bills = tools.call('recurring_payments', {});
    assert.deepEqual([bills.monthly, bills.yearly], [null, null]);
    assert.ok(bills.unknown.some(line => /recurring payments/.test(line)));

    const income = tools.call('investment_income', {});
    const read = analytics.dividends({ from: addDays(today, -364), to: today, currency: 'EUR', rates: { EUR: '1' } });
    assert.ok(read.unconverted > 0 && read.unrated.length, 'the sample has dividends in dollars');
    assert.ok(income.unknown.some(line => line.includes(read.unrated[0]) && /no exchange rate/.test(line)));
    const gaps = read.past.filter(m => m.incomplete).map(m => m.month);
    assert.ok(gaps.length > 0);
    assert.deepEqual(
      income.lastTwelveMonths.filter(m => m.amount === null).map(m => m.month),
      gaps,
    );
  }));
