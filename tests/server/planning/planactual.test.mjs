// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The plan beside the buys that happened: matched by exact identity, unknown when a buy may be missing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { connectors } from '../../../server/connectors/index.mjs';
import { createHandler } from '../../../server/http/handler.mjs';
import { createMonthlyPlan, depositRoute } from '../../../server/planning/monthlyplan.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { COPY_REASONS, DEPOSIT_REASONS, planActual, planActualOver } from '../../../shared/planning/planactual.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const line = (extra = {}) => ({
  id: 'fund',
  name: 'Sample fund',
  symbol: 'SAMPLE',
  accountIds: ['broker'],
  startMonth: '2026-01',
  every: 'month',
  day: 1,
  perBuy: 100,
  minTrade: 0,
  reserve: 0,
  ...extra,
});
const buy = (amount = '100.00', extra = {}) => ({
  externalId: 'buy',
  kind: 'TradeOpen',
  symbol: 'SAMPLE',
  date: '2026-11-02',
  currency: 'EUR',
  amount,
  ...extra,
});
function calculate({
  lines = [line()],
  activities = [buy()],
  account = {},
  details = {},
  coverage = { from: '2026-01-01', to: '2026-11-30' },
  ratesAt,
  month = '2026-11',
  log = {},
  deposits = null,
} = {}) {
  return planActual({
    plan: { currency: 'EUR', lines, log },
    accounts: [
      {
        account: { id: 'broker', name: 'Sample broker', currency: 'EUR', ...account },
        details: { positions: [{ symbol: 'SAMPLE' }], activities, ...details },
        coverage,
        deposits,
      },
    ],
    month,
    today: '2026-11-05',
    ratesAt,
  });
}

test('monthly buys compare the due date, not a prorated month; year sums eleven due buys', () => {
  const result = calculate();
  assert.deepEqual(
    [result.monthResult.planned, result.monthResult.due, result.monthResult.actual, result.monthResult.status],
    ['100.00', '100.00', '100.00', 'on-plan'],
  );
  assert.deepEqual(
    [result.yearResult.due, result.yearResult.actual, result.yearResult.status],
    ['1100.00', '100.00', 'behind'],
  );
  const futureBuy = calculate({ lines: [line({ day: 20 })], activities: [] }).monthResult;
  assert.deepEqual(
    [futureBuy.planned, futureBuy.due, futureBuy.actual, futureBuy.status],
    ['100.00', '0.00', null, 'unknown'],
  );
});

test('weekly Monday buys: five in November, one by the fifth; 44 so far this year', () => {
  const result = calculate({ lines: [line({ every: 'week', day: 1, perBuy: 25 })], activities: [buy('25.00')] });
  assert.deepEqual(
    [result.monthResult.planned, result.monthResult.due, result.monthResult.actual],
    ['125.00', '25.00', '25.00'],
  );
  assert.equal(result.yearResult.due, '1100.00');
});

test('past months use their whole schedule; no buys with explicit complete buy coverage is known zero', () => {
  const result = calculate({ month: '2026-10', details: { coverage: { tradeOpenComplete: true } } });
  assert.deepEqual(
    [result.monthResult.to, result.monthResult.due, result.monthResult.actual, result.monthResult.status],
    ['2026-10-31', '100.00', '0.00', 'behind'],
  );
});

test('foreign buys use their own dated rates, not the latest or the account currency', () => {
  const dates = [];
  const result = calculate({
    activities: [buy('-200.00', { currency: 'USD' })],
    ratesAt: date => {
      dates.push(date);
      return { EUR: '1', USD: '2' };
    },
  });
  assert.equal(result.monthResult.actual, '100.00');
  assert.ok(dates.every(date => date === '2026-11-02'));
  const missing = calculate({ activities: [buy('200.00', { currency: 'USD' })] }).monthResult.rows[0];
  assert.equal(missing.actual, null);
  assert.equal(missing.buys[0].amount, null);
  assert.match(missing.reasons.join(), /dated exchange rate/);
});

test('a line in another currency without a rate leaves the plan totals unknown, never zero', () => {
  const usd = line({ currency: 'USD', perBuy: 75, accountIds: ['broker'] });
  const result = calculate({ lines: [usd], activities: [buy('-75.00', { currency: 'USD' })] });
  // The line itself is in its own currency, so it is known; the plan's totals need a rate that isn't there.
  assert.equal(result.monthResult.rows[0].due, '75.00');
  assert.equal(result.monthResult.planned, null);
  assert.equal(result.monthResult.due, null);
  assert.equal(result.monthResult.actual, null);
  assert.equal(result.monthResult.status, 'unknown');
  assert.equal(result.yearResult.due, null);
  // Set-asides for the plan as a whole: unknown too, with the reason, and never on plan.
  assert.equal(result.monthResult.deposits.due, null);
  assert.equal(result.monthResult.deposits.status, 'unknown');
  assert.match(result.monthResult.deposits.reasons.join(), /dated exchange rate/);
  // With a rate the same plan adds up.
  const rated = calculate({
    lines: [usd],
    activities: [buy('-75.00', { currency: 'USD' })],
    ratesAt: () => ({ EUR: '1', USD: '2' }),
  });
  assert.equal(rated.monthResult.due, '37.50');
  assert.equal(rated.monthResult.planned, '37.50');
  // A mix: one line in the plan's currency and one without a rate is still unknown, not the first line alone.
  const mixed = calculate({ lines: [line(), { ...usd, id: 'usd', symbol: 'OTHER' }] });
  assert.equal(mixed.monthResult.due, null);
  // Nothing due needs no rate: a line that hasn't started yet doesn't make the total unknown.
  const later = calculate({ lines: [line(), { ...usd, id: 'usd', symbol: 'OTHER', startMonth: '2026-12' }] });
  assert.equal(later.monthResult.due, '100.00');
});

test('unmatched symbols, missing buy data, incomplete coverage and unidentified buys stay unknown', () => {
  for (const input of [
    { lines: [line({ symbol: 'OTHER' })] },
    { lines: [line({ symbol: 'sample' })] },
    { activities: [] },
    { coverage: { from: '2026-11-03', to: '2026-11-30' } },
    { activities: [buy('100.00', { symbol: undefined })], details: { positions: [] } },
    { lines: [line({ accountIds: [] })] },
    { lines: [line({ accountIds: ['deleted'] })] },
  ]) {
    const result = calculate(input).monthResult;
    assert.equal(result.status, 'unknown');
    assert.equal(result.actual, null);
    assert.ok(result.rows[0].reasons.length);
  }
});

test('exact ISIN or linked position identity matches; descriptive names never do', () => {
  const lines = [line({ isin: 'IE00B4L5Y983' })];
  assert.equal(
    calculate({ lines, activities: [buy('100.00', { isin: 'IE00B4L5Y983' })] }).monthResult.actual,
    '100.00',
  );
  assert.equal(
    calculate({
      activities: [buy('100.00', { symbol: undefined, positionId: 'position' })],
      details: { positions: [{ externalId: 'position', symbol: 'SAMPLE' }] },
    }).monthResult.actual,
    '100.00',
  );
  assert.equal(
    calculate({ activities: [buy('100.00', { symbol: undefined, description: 'SAMPLE' })] }).monthResult.actual,
    null,
  );
  assert.equal(
    calculate({ lines, details: { positions: [{ symbol: 'SAMPLE', isin: 'IE00B4L5Y983' }] } }).monthResult.actual,
    null,
  );
});

test('a manual plan log is not trade evidence and an unlinked identical buy is excluded', () => {
  const result = calculate({
    activities: [buy('75.00')],
    log: { '2026-11': { fund: 100 } },
  });
  assert.equal(result.monthResult.actual, '75.00');
  const noLink = calculate({ lines: [line({ accountIds: ['elsewhere'] })], log: { '2026-11': { fund: 100 } } });
  assert.equal(noLink.monthResult.actual, null);
});

test('a zero due target has no percentage allowance for an early buy', () => {
  const early = calculate({ lines: [line({ day: 20 })] }).monthResult;
  assert.deepEqual([early.due, early.actual, early.status], ['0.00', '100.00', 'ahead']);
  const zero = calculate({
    lines: [line({ day: 20 })],
    activities: [],
    details: { coverage: { tradeOpenComplete: true } },
  }).monthResult;
  assert.deepEqual([zero.due, zero.actual, zero.status], ['0.00', '0.00', 'on-plan']);
});

test('shared ownership applies exactly to buys and deposits, including a foreign activity currency', () => {
  const result = calculate({
    account: { share: 50 },
    activities: [buy('-200.00', { currency: 'USD' }), buy('400.00', { kind: 'Deposit', externalId: 'deposit' })],
    ratesAt: () => ({ EUR: '1', USD: '2' }),
  });
  assert.equal(result.monthResult.actual, '50.00');
  assert.equal(result.monthResult.deposits.actual, '200.00');
});

test('default tolerance is inclusive at both five-percent edges, with cents outside classified', () => {
  for (const [value, expected] of [
    ['95.00', 'on-plan'],
    ['105.00', 'on-plan'],
    ['94.99', 'behind'],
    ['105.01', 'ahead'],
  ]) {
    assert.equal(calculate({ activities: [buy(value)] }).monthResult.status, expected);
  }
});

test('future activities and other kinds do not count; stable buy IDs cannot double count', () => {
  const result = calculate({
    activities: [
      buy(),
      buy(),
      buy('999.00', { externalId: 'future', date: '2026-11-06' }),
      buy('999.00', { kind: 'TradeClose' }),
    ],
  });
  assert.equal(result.monthResult.actual, '100.00');
  assert.equal(result.monthResult.rows[0].buys.length, 1);
});

test('uncovered deposits give the reason their source declares, never one guessed from missing rows', () => {
  // A copy and buys are other movements: none of them is read as a deposit.
  const copyMoney = {
    externalId: 'c',
    kind: 'CopyTransfer',
    description: 'SampleTrader',
    date: '2026-11-02',
    currency: 'EUR',
    amount: '-100.00',
  };
  const uncovered = deposits =>
    calculate({ activities: [buy(), copyMoney], coverage: null, deposits }).monthResult.deposits;
  for (const [route, reason] of [
    ['none', DEPOSIT_REASONS.none],
    ['statement', DEPOSIT_REASONS.statement],
    ['file', DEPOSIT_REASONS.file],
    [null, 'Account history does not cover this period.'],
  ]) {
    const deposits = uncovered(route);
    assert.equal(deposits.actual, null);
    assert.equal(deposits.status, 'unknown');
    assert.deepEqual(deposits.reasons, [reason], String(route));
  }
  // A source that dates deposits, a history from mid-month and no deposit in it: the history is the reason.
  const midMonth = calculate({
    activities: [buy('-40.00', { kind: 'Withdrawal', date: '2026-11-12' })],
    coverage: { from: '2026-11-10', to: '2026-11-20' },
  }).monthResult.deposits;
  assert.deepEqual([midMonth.actual, midMonth.reasons], [null, ['Account history does not cover this period.']]);
  // A statement whose deposits end before the month still points to a statement that covers it.
  const older = calculate({
    activities: [buy('100.00', { kind: 'Deposit', externalId: 'deposit', date: '2026-09-02' })],
    coverage: { from: '2026-09-01', to: '2026-09-30' },
    deposits: 'statement',
  }).monthResult.deposits;
  assert.deepEqual([older.actual, older.reasons], [null, [DEPOSIT_REASONS.statement]]);
  // Once a statement brings dated deposits and the period it covers, they count.
  const imported = calculate({
    activities: [buy(), buy('100.00', { kind: 'Deposit', externalId: 'deposit' })],
    deposits: 'statement',
  }).monthResult.deposits;
  assert.deepEqual([imported.actual, imported.status, imported.reasons], ['100.00', 'on-plan', []]);
});

test('each source says how it dates deposits', () => {
  const offering = [...connectors]
    .filter(([, connector]) => connector.importers.some(importer => importer.deposits))
    .map(([id]) => id)
    .sort();
  // eToro's and Revolut's statements map deposit rows; the hand-kept holdings list has none.
  assert.deepEqual(offering, ['etoro', 'revolut']);
  const undated = [...connectors].filter(([, connector]) => !connector.manifest.datesDeposits).map(([id]) => id);
  assert.deepEqual(undated, ['etoro']);
  const route = id => depositRoute(connectors.get(id));
  assert.deepEqual(['etoro', 'revolut', 'ibkr', 'manual'].map(route), ['statement', 'file', null, null]);
  assert.equal(depositRoute(undefined), null);
});

test('deposits count each linked account once against set-asides, not buys or withdrawals', () => {
  const result = calculate({
    lines: [line(), line({ id: 'other', symbol: 'OTHER', perBuy: 50 })],
    activities: [
      buy(),
      buy('150.00', { kind: 'Deposit', externalId: 'deposit' }),
      buy('-99.00', { kind: 'Withdrawal' }),
    ],
  });
  assert.deepEqual([result.monthResult.deposits.due, result.monthResult.deposits.actual], ['150.00', '150.00']);
  const duplicate = calculate({ lines: [line(), line({ id: 'duplicate' })] }).monthResult;
  assert.equal(duplicate.actual, null);
  assert.match(duplicate.rows[0].reasons.join(), /assigned twice/);
});

test('minimum trades carry exact reserves while the budget keeps each scheduled set-aside', () => {
  const result = calculate({
    lines: [line({ startMonth: '2026-11', every: 'week', day: 1, perBuy: 0.1, reserve: 0.2, minTrade: 0.3 })],
    activities: [buy('0.30')],
  });
  assert.deepEqual(
    [result.monthResult.due, result.monthResult.planned, result.monthResult.deposits.due],
    ['0.30', '0.60', '0.10'],
  );
});

test('server plan comparison validates input, retains links, and reads only cached dated rates', async () => {
  await withStore(store => {
    store.rates.put([
      ['2026-11-01', 'USD', '2'],
      ['2026-11-03', 'USD', '4'],
    ]);
    const service = createMonthlyPlan(store, {
      today: () => '2026-11-05',
      history: () => ({
        activities: [buy('200.00', { currency: 'USD' })],
        coverage: { activityFrom: '2026-01-01', activityTo: '2026-11-30' },
      }),
    });
    const input = { name: 'Sample fund', symbol: 'SAMPLE', accountIds: ['ibkr'], perBuy: 100 };
    service.save({ currency: 'EUR', lines: [input] });
    assert.deepEqual(service.status({ currency: 'EUR' }).rows[0].accountIds, ['ibkr']);
    const reporting = service.status({ currency: 'USD', rates: { EUR: '1', USD: '1.12345678' } });
    assert.notEqual(reporting.rows[0].perBuy, 100);
    assert.equal(reporting.nativeLines[0].perBuy, 100);
    assert.deepEqual(reporting.nativeLines[0].accountIds, ['ibkr']);
    service.save({ currency: 'EUR', lines: reporting.nativeLines });
    assert.equal(service.actual().monthResult.actual, '100.00');
    // How a linked account's source dates deposits reaches the review, which names it for an uncovered month.
    const asked = [];
    const undated = createMonthlyPlan(store, {
      today: () => '2026-11-05',
      history: () => ({ activities: [buy('200.00', { currency: 'USD' })] }),
      deposits: account => (asked.push(account.id), 'statement'),
    });
    assert.deepEqual(undated.actual().monthResult.deposits.reasons, [DEPOSIT_REASONS.statement]);
    assert.ok(asked.includes('ibkr'));
    for (const month of ['2026-13', '2026-11-01', '2026-12', '1999-01']) {
      assert.throws(() => service.actual({ month }), /month/);
    }
    for (const tolerance of [-1, 101, 'nope', 5.123]) assert.throws(() => service.actual({ tolerance }), /tolerance/);
    assert.throws(() => service.save({ currency: 'EUR', lines: [{ ...input, accountIds: ['absent'] }] }), /accounts/);
    assert.throws(() => service.save({ currency: 'EUR', lines: [{ ...input, perBuy: 0.001 }] }), /precision/);
  });
});

test('API comparison defaults to the current month, returns decimal strings and rejects future months', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-planactual-api-'));
  const store = createStore(directory);
  const handler = createHandler(store);
  const call = localClient(handler);
  try {
    assert.equal(
      (
        await call('plan/save', {
          currency: 'USD',
          lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
        })
      ).status,
      200,
    );
    const response = await call('plan/actual', {});
    assert.equal(response.status, 200);
    assert.equal(response.json.currency, 'USD');
    assert.equal(typeof response.json.monthResult.due, 'string');
    // The sample bought its index fund for 400 on the 1st, as its plan does.
    assert.equal(response.json.monthResult.actual, '400.00');
    assert.equal(response.json.monthResult.status, 'on-plan');
    assert.equal(response.json.tolerance, 5);
    assert.equal((await call('plan/actual', { month: '9999-01' })).status, 400);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('each month is compared with the schedule saved for it, and the year adds the schedules up', async () => {
  await withStore(store => {
    let day = '2026-03-10';
    const service = createMonthlyPlan(store, {
      today: () => day,
      history: () => ({
        positions: [{ symbol: 'SAMPLE' }],
        activities: [
          buy('100.00', { externalId: 'march', date: '2026-03-02' }),
          buy('300.00', { externalId: 'november' }),
        ],
        coverage: { activityFrom: '2026-01-01', activityTo: '2026-11-30' },
      }),
    });
    service.save({
      currency: 'EUR',
      lines: [{ name: 'Sample fund', symbol: 'SAMPLE', accountIds: ['ibkr'], perBuy: 100 }],
    });
    day = '2026-11-05';
    const lines = service.status({ currency: 'EUR' }).nativeLines;
    service.save({ currency: 'EUR', lines: lines.map(l => ({ ...l, perBuy: 300 })) });
    // March keeps the schedule it had; November has the new one.
    assert.deepEqual(
      [
        service.actual({ month: '2026-03' }).monthResult.planned,
        service.actual({ month: '2026-03' }).monthResult.actual,
      ],
      ['100.00', '100.00'],
    );
    const november = service.actual({ month: '2026-11' });
    assert.equal(november.monthResult.planned, '300.00');
    // The year: March to October at 100, November at 300.
    assert.deepEqual([november.yearResult.due, november.yearResult.actual], ['1100.00', '400.00']);
    assert.equal(november.yearResult.rows.length, 1, 'one line, its schedules added up');
    // Saving again in the same month replaces only the newer schedule.
    service.save({ currency: 'EUR', lines: lines.map(l => ({ ...l, perBuy: 250 })) });
    assert.equal(store.cache.get('monthlyPlan').history.length, 1);
    assert.equal(service.actual({ month: '2026-03' }).monthResult.planned, '100.00');
  });
});

test('versions in different currencies: the year follows the current one', () => {
  const accounts = [
    {
      account: { id: 'broker', name: 'Sample broker', currency: 'EUR' },
      details: { positions: [{ symbol: 'SAMPLE' }], activities: [buy()] },
      coverage: { from: '2026-01-01', to: '2026-11-30' },
    },
  ];
  const result = planActualOver({
    versions: [
      { from: '2026-01', until: '2026-11', plan: { currency: 'USD', lines: [line()], log: {} } },
      { from: '2026-11', until: null, plan: { currency: 'EUR', lines: [line({ startMonth: '2026-11' })], log: {} } },
    ],
    accounts,
    month: '2026-11',
    today: '2026-11-05',
  });
  assert.equal(result.yearResult.due, '100.00', 'only the current version, in its own currency');
});

test('a line bought in its own currency is compared in it; the totals are in the plan’s, at the period’s end', () => {
  const usd = line({ currency: 'USD' });
  const result = calculate({
    lines: [usd],
    activities: [buy('-100.00', { currency: 'USD' })],
    ratesAt: () => ({ EUR: '1', USD: '2' }),
  });
  const row = result.monthResult.rows[0];
  assert.deepEqual([row.currency, row.due, row.actual, row.status], ['USD', '100.00', '100.00', 'on-plan']);
  assert.equal(row.buys[0].amount, '100.00');
  // In the plan's euros, two dollars a euro.
  assert.deepEqual(
    [result.monthResult.due, result.monthResult.actual, result.monthResult.status],
    ['50.00', '50.00', 'on-plan'],
  );
  // Without a rate the line still compares in dollars, but the plan's total can't be known.
  const missing = calculate({ lines: [usd], activities: [buy('-100.00', { currency: 'USD' })] }).monthResult;
  assert.equal(missing.rows[0].actual, '100.00');
  assert.equal(missing.actual, null);
  assert.equal(missing.status, 'unknown');
});

test('the month shows each line’s own currency in the reporting one; the editor keeps each line’s own', async () => {
  await withStore(store => {
    const service = createMonthlyPlan(store, { today: () => '2026-11-05' });
    service.save({
      currency: 'EUR',
      lines: [
        { name: 'Euro fund', perBuy: 100, minTrade: 0 },
        { name: 'Dollar fund', perBuy: 100, minTrade: 150, currency: 'USD' },
      ],
    });
    const status = service.status({ currency: 'EUR', rates: { EUR: '1', USD: '2' }, month: '2026-11' });
    const byName = Object.fromEntries(status.rows.map(r => [r.name, r]));
    assert.equal(byName['Euro fund'].perBuy, 100);
    assert.equal(byName['Dollar fund'].perBuy, 50);
    assert.equal(byName['Dollar fund'].lineCurrency, 'USD');
    // The dollar line waits for its 150-dollar minimum: 100 dollars isn't enough, in either currency.
    assert.equal(byName['Dollar fund'].action, 'wait');
    assert.equal(status.monthly, 150);
    const native = Object.fromEntries(status.nativeLines.map(l => [l.name, l]));
    assert.deepEqual(
      [native['Dollar fund'].currency, native['Dollar fund'].perBuy, native['Dollar fund'].minTrade],
      ['USD', 100, 150],
    );
    assert.equal(native['Euro fund'].currency, 'EUR');
    // Saving the editor's lines back keeps each currency; an unknown one is refused.
    service.save({ currency: 'EUR', lines: status.nativeLines });
    assert.equal(service.status({ currency: 'EUR', rates: { EUR: '1', USD: '2' } }).nativeLines[1].currency, 'USD');
    assert.throws(
      () => service.save({ currency: 'EUR', lines: [{ name: 'Odd', perBuy: 1, currency: 'XXX' }] }),
      /Choose a currency for Odd/,
    );
    // A precision is the line's own: yen take no decimals.
    assert.throws(
      () => service.save({ currency: 'EUR', lines: [{ name: 'Yen fund', perBuy: 100.5, currency: 'JPY' }] }),
      /precision for JPY/,
    );
  });
});

test('a line’s decisions are taken in its own currency: a rate never tips a reserve that reaches its minimum exactly', async () => {
  await withStore(store => {
    let day = '2026-06-05';
    const service = createMonthlyPlan(store, { today: () => day });
    // Thirty a month towards a minimum of ninety: it buys every third month, from August.
    service.save({ currency: 'EUR', lines: [{ name: 'Sample fund', perBuy: 30, minTrade: 90 }] });
    day = '2026-11-05';
    for (const [month, action] of [
      ['2026-08', 'invest'],
      ['2026-09', 'wait'],
      ['2026-11', 'invest'],
    ]) {
      const shown = service.status({ currency: 'USD', rates: { EUR: '1', USD: '1.1' }, month }).rows[0];
      assert.equal(shown.action, action, month);
      assert.equal(service.status({ currency: 'EUR', month }).rows[0].action, action, month);
    }
    assert.ok(
      Math.abs(service.status({ currency: 'USD', rates: { EUR: '1', USD: '1.1' }, month: '2026-11' }).invest - 99) <
        1e-9,
    );
  });
});

test('a line with no rate keeps its own figures, marked, and stays out of the totals', async () => {
  await withStore(store => {
    const service = createMonthlyPlan(store, { today: () => '2026-11-05' });
    service.save({
      currency: 'EUR',
      lines: [
        { name: 'Euro fund', perBuy: 100 },
        { name: 'Yen fund', perBuy: 10000, currency: 'JPY' },
      ],
    });
    // No rates at all: the plan's euros are shown; the yen line can't be turned into them.
    const status = service.status({ currency: 'EUR' });
    const yen = status.rows.find(r => r.name === 'Yen fund');
    assert.deepEqual([yen.unconverted, yen.perBuy, yen.lineCurrency], [true, 10000, 'JPY']);
    assert.equal('currency' in yen, false, 'a shown row has no currency of its own beside the status’s');
    assert.equal(status.monthly, 100);
    assert.equal(status.invest, 100);
    assert.equal(status.average, 100);
    assert.deepEqual(
      status.days.map(d => d.amount),
      [100],
    );
    // With a rate, it is counted, and can go back to yen.
    const rated = service.status({ currency: 'EUR', rates: { EUR: '1', JPY: '100' } });
    const back = rated.rows.find(r => r.name === 'Yen fund');
    assert.equal(back.perBuy, 100);
    assert.equal(back.toLine, 100);
    assert.equal(rated.monthly, 200);
  });
});

test('a history that stops inside the month is judged up to its last day, and says so', () => {
  // Today is Nov 5; the broker's statements reach Nov 3. The Nov 2 buy was due and found.
  const result = calculate({ lines: [line({ day: 2 })], coverage: { from: '2026-01-01', to: '2026-11-03' } });
  assert.equal(result.monthResult.rows[0].status, 'on-plan');
  assert.equal(result.monthResult.rows[0].through, '2026-11-03');
  assert.deepEqual(result.monthResult.rows[0].reasons, []);
  // A buy due after the last covered day isn't due yet in what can be checked, and isn't counted.
  const later = calculate({
    lines: [line({ day: 4 })],
    activities: [buy('100.00', { date: '2026-11-04' })],
    coverage: { from: '2026-01-01', to: '2026-11-03' },
  });
  assert.equal(later.monthResult.rows[0].due, '0.00');
  assert.equal(later.monthResult.rows[0].actual, '0.00');
  // A history that ends before the month starts still leaves it unknown.
  const before = calculate({ coverage: { from: '2026-01-01', to: '2026-10-31' } });
  assert.equal(before.monthResult.rows[0].status, 'unknown');
  assert.ok(before.monthResult.rows[0].reasons.includes('Account history does not cover this period.'));
  assert.equal(before.monthResult.rows[0].through, undefined);
});

test('a copied trader is followed by the money put into that copy, never by a symbol', () => {
  const trader = line({ id: 'copy', name: 'SampleTrader', symbol: undefined, assetClass: 'Copy', day: 2 });
  const move = (description, amount, extra = {}) => ({
    externalId: `${description}-${amount}`,
    kind: 'CopyTransfer',
    description,
    date: '2026-11-02',
    currency: 'EUR',
    amount,
    ...extra,
  });
  const result = calculate({
    lines: [trader],
    activities: [
      move('sampletrader', '-100.00'),
      // Money taken back out of the copy, another trader's copy and a plain buy are not this line's buys.
      move('SampleTrader', '40.00'),
      move('OtherTrader', '-500.00'),
      buy('300.00'),
    ],
  });
  const row = result.monthResult.rows[0];
  assert.deepEqual(row.reasons, []);
  assert.equal(row.actual, '100.00');
  assert.equal(row.status, 'on-plan');
  assert.equal(row.buys.length, 1);
  // A source that never says when money went into a copy leaves it unknown, with that reason alone.
  const unknown = calculate({ lines: [trader], activities: [], coverage: null }).monthResult.rows[0];
  assert.equal(unknown.status, 'unknown');
  assert.deepEqual(unknown.reasons, [COPY_REASONS.undated]);
});

test('two lines following the same copied trader on one account are refused, not counted twice', () => {
  const trader = (id, name) => line({ id, name, symbol: undefined, assetClass: 'Copy', day: 2 });
  const result = calculate({
    lines: [trader('one', 'SampleTrader'), trader('two', 'sampletrader ')],
    activities: [
      {
        externalId: 'm',
        kind: 'CopyTransfer',
        description: 'SampleTrader',
        date: '2026-11-02',
        currency: 'EUR',
        amount: '-100.00',
      },
    ],
  });
  for (const row of result.monthResult.rows) {
    assert.equal(row.actual, null);
    assert.ok(row.reasons.includes('Two plan lines share this asset and account; buys cannot be assigned twice.'));
  }
  assert.equal(result.monthResult.actual, null);
});

test('a copy followed through its daily totals: what grew between two reads inside the month, never a buy', () => {
  // Due on the 2nd of each month; today is Nov 5.
  const trader = line({ id: 'copy', name: 'SampleTrader', symbol: undefined, assetClass: 'Copy', day: 2 });
  const reading = (observedAt, deposited, extra = {}) => ({
    copyId: 'mirror-1',
    name: 'SampleTrader',
    observedAt,
    deposited,
    withdrawn: null,
    currency: 'EUR',
    ...extra,
  });
  const run = copyTotals =>
    calculate({ lines: [trader], activities: [], coverage: null, details: { copyTotals } }).monthResult.rows[0];
  const reasons = copyTotals => run(copyTotals).reasons;
  // Read every day: the same on Oct 31 and Nov 1, then 100 more by Nov 3 (Nov 2's read is a buy day, so not the end).
  const daily = [
    reading('2026-11-03T08:00:00Z', '1100.00'),
    reading('2026-10-31T08:00:00Z', '1000.00'),
    reading('2026-11-01T08:00:00Z', '1000.00'),
    reading('2026-11-02T08:00:00Z', '1000.00'),
    reading('2026-10-20T08:00:00Z', '900.00'),
  ];
  const known = run(daily);
  assert.deepEqual(known.reasons, []);
  assert.equal(known.actual, '100.00');
  assert.equal(known.status, 'on-plan');
  assert.equal(known.through, '2026-11-03');
  assert.deepEqual(known.buys, []);
  assert.deepEqual(
    known.observed.map(o => [o.from, o.to, o.amount]),
    [['2026-11-01T08:00:00Z', '2026-11-03T08:00:00Z', '100.00']],
  );
  // Read on Oct 31 and Nov 4 only: the 100 could have gone in on the evening of Oct 31 or on Nov 2. Both stay unknown.
  const across = run([reading('2026-10-31T08:00:00Z', '1000.00'), reading('2026-11-04T08:00:00Z', '1100.00')]);
  assert.deepEqual(across.reasons, [COPY_REASONS.boundary]);
  assert.equal(across.actual, null);
  assert.equal(across.observed, undefined);
  // Nothing grew from the eve to Nov 4: nothing was put in, which is known, and no empty buy is shown.
  const none = run([reading('2026-10-31T08:00:00Z', '1000.00'), reading('2026-11-04T08:00:00Z', '1000.00')]);
  assert.equal(none.actual, '0.00');
  assert.equal(none.status, 'behind');
  assert.equal(none.observed, undefined);
  assert.deepEqual(none.buys, []);
  // Another trader's reads are not this line's.
  assert.deepEqual(
    reasons([
      reading('2026-10-31T08:00:00Z', '1000.00'),
      reading('2026-11-04T08:00:00Z', '5000.00', { copyId: 'm', name: 'Other' }),
    ]),
    [COPY_REASONS.unread],
  );
  // No read on the eve of the month.
  assert.deepEqual(reasons([reading('2026-10-28T08:00:00Z', '1000.00'), reading('2026-11-04T08:00:00Z', '1000.00')]), [
    COPY_REASONS.undated,
  ]);
  // Two copies of the trader at once, in either order and at the same moment: never one of them picked.
  for (const [one, two] of [
    ['08:00', '08:01'],
    ['08:01', '08:00'],
    ['08:00', '08:00'],
  ]) {
    assert.deepEqual(
      reasons([
        reading(`2026-10-31T${one}:00Z`, '1000.00'),
        reading(`2026-10-31T${two}:00Z`, '2000.00', { copyId: 'mirror-2' }),
        reading(`2026-11-04T${one}:00Z`, '1000.00'),
        reading(`2026-11-04T${two}:00Z`, '2000.00', { copyId: 'mirror-2' }),
      ]),
      [COPY_REASONS.twice],
    );
  }
  // Another copy read on the eve too, at the same moment or earlier that day, in either order: never a known amount.
  for (const time of ['08:00', '06:00']) {
    for (const order of [0, 1]) {
      const eve = [
        reading('2026-10-31T08:00:00Z', '1000.00'),
        reading(`2026-10-31T${time}:00Z`, '5000.00', { copyId: 'mirror-2' }),
      ];
      const rows = [
        ...(order ? eve.reverse() : eve),
        reading('2026-11-01T08:00:00Z', '1000.00'),
        reading('2026-11-03T08:00:00Z', '1030.00'),
      ];
      assert.equal(run(rows).actual, null);
      assert.deepEqual(run(rows).reasons, [COPY_REASONS.twice]);
    }
  }
  // Another copy read between two reads of the first is two at once too.
  assert.deepEqual(
    reasons([
      reading('2026-10-31T08:00:00Z', '1000.00'),
      reading('2026-11-03T08:00:00Z', '50.00', { copyId: 'mirror-2' }),
      reading('2026-11-04T08:00:00Z', '1100.00'),
    ]),
    [COPY_REASONS.twice],
  );
  // A total that fell between reads, even if it came back; a restart; a change of currency.
  const broken = [
    [reading('2026-11-03T08:00:00Z', '900.00'), reading('2026-11-04T08:00:00Z', '1100.00')],
    [reading('2026-11-04T08:00:00Z', '1100.00', { copyId: 'mirror-2' })],
    [reading('2026-11-04T08:00:00Z', '1000.00', { currency: 'USD' })],
  ];
  for (const later of broken) {
    assert.deepEqual(reasons([reading('2026-10-31T08:00:00Z', '1000.00'), ...later]), [COPY_REASONS.broken]);
  }
  // Read only on the day the buy was due: the day's money may come after the read.
  assert.deepEqual(reasons([reading('2026-10-31T08:00:00Z', '1000.00'), reading('2026-11-02T08:00:00Z', '1000.00')]), [
    COPY_REASONS.buyDay,
  ]);
  // No read inside the month yet.
  assert.deepEqual(reasons([reading('2026-10-31T08:00:00Z', '1000.00')]), [COPY_REASONS.unread]);
});

test('a period checked to an earlier day says so in its total, the year and each year row too', () => {
  const coverage = { from: '2026-01-01', to: '2026-11-03' };
  const result = calculate({ coverage });
  assert.equal(result.monthResult.through, '2026-11-03');
  assert.equal(result.yearResult.through, '2026-11-03');
  assert.equal(result.yearResult.rows[0].through, '2026-11-03');
  // Fully covered: no checked day at all.
  assert.equal(calculate({ coverage: { from: '2026-01-01', to: '2026-11-30' } }).monthResult.through, undefined);
});
