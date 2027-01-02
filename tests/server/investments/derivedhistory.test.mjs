// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Past values rebuilt from known trades, splits and saved prices, with a gap wherever one is missing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createHandler } from '../../../server/http/handler.mjs';
import { createAnalytics } from '../../../server/investments/analytics.mjs';
import {
  anchorFor,
  cashEvidence,
  createDerivedHistory,
  rebuildKnownLots,
} from '../../../server/investments/derivedhistory.mjs';
import { createFX } from '../../../server/markets/fx.mjs';
import { createPriceHistory } from '../../../server/markets/pricehistory.mjs';
import { createSources } from '../../../server/sources/sources.mjs';
import { recordIdentity } from '../../../server/storage/history.mjs';
import { createStore } from '../../../server/storage/store.mjs';
import { demoWorkspace } from '../../../shared/app/seed.mjs';
import { localDate } from '../../../shared/core/period.mjs';
import { rawClose } from '../../../shared/investments/splits.mjs';
import { localClient } from '../../lib/http.mjs';
import { withStore } from '../../lib/store.mjs';

const trade = (date, quantity, kind = 'TradeOpen') => ({ symbol: 'ABC', date, quantity, kind, currency: 'USD' });
const split = (date, numerator, denominator) => ({
  ...trade(date, undefined, 'Split'),
  corporateAction: { type: 'split', numerator, denominator },
});
const coverage = (splits = [], extra = {}) => ({
  from: '2026-01-01',
  through: '2026-01-10',
  asOf: '2026-01-10',
  splits: splits.map(event => ({
    date: event.date,
    numerator: event.corporateAction.numerator,
    denominator: event.corporateAction.denominator,
  })),
  ...extra,
});
const rebuild = (events, rows, history = coverage(), extra = {}) =>
  rebuildKnownLots(
    events,
    { ABC: rows.map(([date, close]) => ({ date, close })) },
    { from: '2026-01-01', to: '2026-01-05', currency: 'USD', splitHistory: { ABC: history }, ...extra },
  );
const values = result => result.series.map(row => row.value);
const beforeAndAfter = close => [
  ['2026-01-01', close],
  ['2026-01-03', close],
];

const buy = (date, quantity, extra = {}) => ({
  symbol: 'ACME',
  kind: 'TradeOpen',
  date,
  quantity,
  currency: 'USD',
  ...extra,
});
const sell = (date, quantity) => buy(date, quantity, { kind: 'TradeClose' });
const unprovenSplit = (date, quantity) => ({
  symbol: 'ACME',
  kind: 'Adjustment',
  date,
  quantity,
  currency: 'USD',
  split: true,
});
const prices = { ACME: [{ date: '2026-01-01', close: '10' }] };
const window = {
  from: '2026-01-02',
  to: '2026-01-04',
  currency: 'USD',
  splitHistory: { ACME: { from: '2025-01-01', through: '2026-12-31', asOf: '2026-12-31', splits: [] } },
};
const withheld = result => {
  assert.equal(result.status, 'unknown');
  assert.ok(
    result.series.every(p => p.value === null),
    'no point may be shown',
  );
};

test('a 2:1 forward split restores raw closes and doubles ledger shares exactly once', () => {
  const action = split('2026-01-03', '2', '1');
  const result = rebuild([trade('2026-01-01', '2'), action], beforeAndAfter('50'), coverage([action]));
  assert.deepEqual(values(result), Array(5).fill('200.00'));
  assert.deepEqual(result.splitAdjusted, ['ABC']);
  assert.deepEqual(result.gaps, []);
});

test('a 1:5 reverse split restores earlier closes without rounding share quantities', () => {
  const action = split('2026-01-03', '1', '5');
  assert.deepEqual(
    values(rebuild([trade('2026-01-01', '10'), action], beforeAndAfter('500'), coverage([action]))),
    Array(5).fill('1000.00'),
  );
});

test('two splits multiply ratios, using only splits strictly after each close', () => {
  const actions = [split('2026-01-03', '2', '1'), split('2026-01-05', '3', '1')];
  const result = rebuild(
    [trade('2026-01-01', '5'), ...actions],
    [
      ['2026-01-01', '10'],
      ['2026-01-03', '10'],
      ['2026-01-05', '10'],
    ],
    coverage(actions),
  );
  assert.deepEqual(values(result), Array(5).fill('300.00'));
});

test('splits before and after the displayed period still reconcile the raw price basis', () => {
  const actions = [split('2026-01-03', '2', '1'), split('2026-01-08', '3', '1')];
  const result = rebuild([trade('2026-01-01', '5'), ...actions], [['2026-01-04', '10']], coverage(actions), {
    from: '2026-01-04',
    to: '2026-01-05',
  });
  assert.deepEqual(values(result), ['300.00', '300.00']);
});

test('legacy Split quantity deltas are matched against exact provider ratios', () => {
  const action = split('2026-01-03', '1', '2');
  const legacy = { ...trade(action.date, '-5', 'Split'), split: true };
  assert.deepEqual(
    values(rebuild([trade('2026-01-01', '10'), legacy], beforeAndAfter('20'), coverage([action]))),
    Array(5).fill('100.00'),
  );
});

test('raw-equivalent prices keep rational precision until native money rounding', () => {
  const action = split('2026-01-03', '0.5', '1.5');
  const history = coverage([action]);
  const raw = rawClose('0.100000000001', '2026-01-01', history);
  assert.equal(raw.numerator * 3000000000000n, 100000000001n * raw.denominator);
  assert.deepEqual(
    values(rebuild([trade('2026-01-01', '3'), action], beforeAndAfter('0.15'), history)),
    Array(5).fill('0.15'),
  );
  assert.deepEqual(values(rebuild([trade('2026-01-01', '0.1')], [['2026-01-01', '0.15']])), Array(5).fill('0.02'));
});

test('unproven split coverage is a gap even for a symbol with no reported split', () => {
  for (const history of [null, coverage([], { from: '2026-01-02' }), coverage([], { through: '2026-01-09' })]) {
    const result = rebuild([trade('2026-01-01', '1')], beforeAndAfter('10'), history);
    assert.equal(result.series[0].value, null);
    assert.equal(result.gaps[0].reason, 'missing split coverage');
  }
  const action = split('2026-01-03', '2', '1');
  const result = rebuild([trade('2026-01-01', '1'), action], beforeAndAfter('10'), null);
  assert.equal(result.withheld[0].reason, 'missing split coverage');
});

test('ledger/provider ratio or date mismatch withholds the whole symbol, including earlier days', () => {
  const action = split('2026-01-03', '2', '1');
  for (const provider of [split('2026-01-03', '3', '1'), split('2026-01-08', '2', '1')]) {
    const result = rebuild([trade('2026-01-01', '1'), action], beforeAndAfter('10'), coverage([provider]));
    assert.ok(values(result).every(value => value === null));
    assert.match(result.reason, /split.*(match|not by the price provider)/);
  }
});

test('a provider-only split while held is never silently preferred to source evidence', () => {
  const action = split('2026-01-03', '2', '1');
  const result = rebuild([trade('2026-01-01', '1')], beforeAndAfter('10'), coverage([action]));
  assert.equal(result.withheld[0].reason, 'provider split missing from source');
  assert.match(result.reason, /split reported by the price provider but not by the source/);
  assert.ok(values(result).every(value => value === null));
});

test('a provider split while not held is harmless; boundary-day ownership remains conservative', () => {
  const action = split('2026-01-03', '2', '1');
  assert.equal(rebuild([trade('2026-01-04', '1')], beforeAndAfter('10'), coverage([action])).withheld, undefined);
  const result = rebuild(
    [trade('2026-01-01', '1'), trade('2026-01-03', '1', 'TradeClose')],
    beforeAndAfter('10'),
    coverage([action]),
  );
  assert.equal(result.withheld[0].reason, 'provider split missing from source');
});

test('a matched split within three days leaves only the disputed date interval unknown', () => {
  const source = split('2026-01-03', '2', '1');
  const provider = split('2026-01-04', '2', '1');
  const result = rebuild(
    [trade('2026-01-01', '1'), source],
    [
      ['2026-01-01', '10'],
      ['2026-01-04', '10'],
    ],
    coverage([provider]),
  );
  assert.deepEqual(values(result), ['20.00', '20.00', null, '20.00', '20.00']);
  assert.equal(result.gaps[0].reason, 'source and provider split dates differ');
});

test('an old close is not carried across a split or over seven days, or past the as-of day', () => {
  const action = split('2026-01-03', '2', '1');
  const result = rebuild([trade('2026-01-01', '1'), action], [['2026-01-01', '10']], coverage([action]));
  assert.equal(result.gaps[0].reason, 'no close since split');
  const stale = rebuild([trade('2026-01-01', '1')], [['2026-01-01', '10']], coverage(), { to: '2026-01-12' });
  assert.equal(stale.gaps.find(gap => gap.date === '2026-01-09').reason, 'price older than seven days');
  const beyond = rebuild([trade('2026-01-01', '1')], [['2026-01-10', '10']], coverage(), {
    from: '2026-01-11',
    to: '2026-01-11',
  });
  assert.equal(beyond.gaps[0].reason, 'missing split coverage');
});

test('a nonrepresentable split quantity and unsupported actions remain withheld', () => {
  const action = split('2026-01-03', '1', '3');
  assert.equal(
    rebuild([trade('2026-01-01', '1'), action], beforeAndAfter('10'), coverage([action])).withheld[0].reason,
    'split exceeds quantity precision',
  );
  const cash = {
    ...action,
    corporateAction: { ...action.corporateAction, cashInLieu: { quantity: '0.1', amount: '1' } },
  };
  assert.equal(
    rebuild([trade('2026-01-01', '3'), cash], beforeAndAfter('10'), coverage([action])).withheld[0].reason,
    'corporate action',
  );
});

test('derived API reads only saved split evidence; background refresh repairs legacy closes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'olvos-derived-'));
  let store = createStore(directory);
  try {
    const account = {
      ...demoWorkspace().accounts.find(account => account.id === 'ibkr'),
      id: 'sample',
      name: 'Sample',
      currency: 'USD',
      amount: '200.00',
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-01-06' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('sample', 'one', 'Sample');
    store.sources.put({ id: 'sample', providerId: 'sample', archiveId }, {});
    const action = split('2026-01-03', '2', '1');
    const activities = [trade('2026-01-01', '2'), { ...action, kind: 'Adjustment' }].map((event, index) => ({
      ...event,
      externalId: `sample-${index}`,
      description: 'Synthetic activity',
      amount: '0.00',
    }));
    for (const event of activities) store.history.put(archiveId, 'activity', event);
    store.sources.putDetails('sample', {
      version: 1,
      derived: true,
      positions: [],
      trades: [],
      copies: [],
      activities,
      balances: [],
      coverage: {},
      warnings: [],
    });
    store.prices.track('ABC', 'USD', '2026-01-01');
    store.prices.update('ABC', 'USD', { listing: 'ABC', status: 'ready' });
    store.prices.save('ABC', [{ date: '2026-01-01', close: '50', adjClose: '49' }]);
    const read = (from = '2026-01-01', to = '2026-01-05', extra = {}, handler = createHandler(store)) =>
      localClient(handler)('investment-history/derived', { accountId: 'sample', from, to, ...extra });
    const legacy = await read();
    assert.equal(legacy.status, 200, JSON.stringify(legacy.json));
    assert.equal(legacy.json.withheld?.[0]?.reason, 'missing split coverage', JSON.stringify(legacy.json));
    let calls = 0;
    const history = createPriceHistory(store, {
      now: () => new Date('2026-01-06T12:00:00Z'),
      pause: 0,
      fetchImpl: async url => {
        calls++;
        assert.equal(new URL(url).searchParams.get('events'), 'splits');
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  meta: { currency: 'USD' },
                  timestamp: ['2026-01-01', '2026-01-03'].map(date => Date.parse(date) / 1000),
                  indicators: { quote: [{ close: [50, 50] }], adjclose: [{ adjclose: [49, 49] }] },
                  events: {
                    splits: { synthetic: { date: Date.parse(action.date) / 1000, numerator: 2, denominator: 1 } },
                  },
                },
              ],
            },
          }),
        );
      },
    });
    assert.equal((await history.sync()).failed, false);
    const before = store.get();
    store.close();
    store = createStore(directory);
    const result = await read();
    assert.equal(result.status, 200);
    assert.deepEqual(values(result.json), Array(5).fill('200.00'));
    assert.deepEqual(result.json.splitAdjusted, ['ABC']);
    // One holding: the same values plus the quantity held each day (2, then 4 after the 2:1 split).
    const one = await read('2026-01-01', '2026-01-05', { symbol: 'ABC' });
    assert.deepEqual(values(one.json), Array(5).fill('200.00'));
    assert.deepEqual(
      one.json.series.map(point => point.quantity),
      ['2', '2', '4', '4', '4'],
    );
    // Asked in a reporting currency, each day comes with that day's rates; without past rates, none are sent.
    assert.equal(one.json.fx, undefined);
    const dated = {
      ...createFX(store),
      history: async () => date => ({ EUR: '1', USD: date < '2026-01-03' ? '1.1' : '1.2' }),
    };
    const withRates = await read(
      '2026-01-01',
      '2026-01-05',
      { symbol: 'ABC', reporting: 'EUR' },
      createHandler(store, null, createSources(store), dated),
    );
    assert.deepEqual(
      Object.keys(withRates.json.fx),
      withRates.json.series.map(point => point.date),
    );
    assert.equal(withRates.json.fx['2026-01-02'].USD, '1.1');
    assert.equal(withRates.json.fx['2026-01-04'].USD, '1.2');
    assert.equal(
      (
        await read(
          '2026-01-01',
          '2026-01-05',
          { symbol: 'ABC', reporting: 'not a code' },
          createHandler(store, null, createSources(store), dated),
        )
      ).json.fx,
      undefined,
    );
    assert.deepEqual(values((await read('2026-01-01', '2026-01-05', { symbol: 'XYZ' })).json), Array(5).fill(null));
    assert.equal((await read('2026-01-01', '2026-01-05', { symbol: '' })).status, 400);
    assert.equal(calls, 1);
    assert.deepEqual(store.get(), before);
    assert.equal((await read('2020-01-01', '2026-01-01')).status, 400);
    store.sources.putDetails('sample', { ...store.sources.details('sample'), activities: [activities[0]] });
    store.history.removeRecord(archiveId, 'activity', recordIdentity('activity', activities[1]));
    assert.equal((await read()).json.withheld[0].reason, 'provider split missing from source');
    store.erase();
    assert.equal(store.prices.splitHistory('ABC'), null);
  } finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

// Anchored reconstruction: the verified current positions rolled back through saved activity.
const anchored = (events, rows, anchor, extra = {}) =>
  rebuild(events, rows, coverage(events.filter(e => e.kind === 'Split')), { anchor, ...extra });
const anchorABC = (quantity, extra = {}) => ({
  date: '2026-01-10',
  quantities: { ABC: quantity },
  coveredFrom: '2026-01-01',
  unsupported: [],
  ...extra,
});

test('anchored: a position opened before the statements and one since closed are both valued', () => {
  // Only a sale is saved; the verified position is 10, so 15 were held before the sale.
  const result = anchored([trade('2026-01-03', '5', 'TradeClose')], beforeAndAfter('2.00'), anchorABC('10'));
  assert.equal(result.status, 'partial');
  assert.deepEqual(values(result), ['30.00', '30.00', '20.00', '20.00', '20.00']);
  assert.deepEqual(result.anchored, { date: '2026-01-10', coveredFrom: '2026-01-01' });
  // A holding bought and sold out entirely still shows while it was held, although no position remains; once sold,
  // the known lots are worth zero (as in the unanchored rebuild), and before the buy nothing is known.
  const closed = anchored([trade('2026-01-02', '4'), trade('2026-01-04', '4', 'TradeClose')], beforeAndAfter('3.00'), {
    date: '2026-01-10',
    quantities: {},
    coveredFrom: '2026-01-01',
    unsupported: [],
  });
  assert.deepEqual(values(closed), [null, '12.00', '12.00', '0.00', '0.00']);
});

test('anchored: a provider’s split the source never mentioned withholds a holding from before the statements', () => {
  const sale = [trade('2026-01-04', '10', 'TradeClose')];
  const prices = [
    ['2026-01-01', '50.00'],
    ['2026-01-03', '50.00'],
  ];
  const at = date => coverage([split(date, '2', '1')], { from: '2025-01-01' });
  const missing = rebuild(sale, prices, at('2026-01-03'), { anchor: anchorABC('50') });
  assert.equal(missing.status, 'unknown');
  assert.ok(values(missing).every(value => value === null));
  assert.match(missing.reason, /reported by the price provider but not by the source/);
  // Rolled back from today, every day from the split on is right: one before the first day drawn changes nothing.
  const before = rebuild(sale, prices, at('2025-06-02'), { anchor: anchorABC('50') });
  assert.equal(before.status, 'partial');
  assert.equal(values(before)[0], '3000.00');
  const uncovered = rebuild(sale, prices, at('2026-01-02'), { anchor: anchorABC('50', { coveredFrom: '2026-01-03' }) });
  assert.deepEqual(values(uncovered).slice(0, 3), [null, null, '3000.00']);
});

test('anchored: activity that sells more than the position can explain withholds the symbol', () => {
  const result = anchored([trade('2026-01-02', '5')], beforeAndAfter('2.00'), anchorABC('0'));
  assert.equal(result.status, 'unknown');
  assert.match(result.reason, /contradicts the verified current position/);
  const unsupported = anchored(
    [trade('2026-01-02', '1')],
    beforeAndAfter('2.00'),
    anchorABC('2', { unsupported: ['ABC'] }),
  );
  assert.match(unsupported.reason, /cannot anchor history/);
});

test('anchored: a matched split rolls back exactly, and a split that does not divide is withheld', () => {
  const event = split('2026-01-03', '2', '1');
  const result = rebuild(
    [event],
    [
      ['2026-01-01', '5.00'],
      ['2026-01-04', '5.00'],
    ],
    coverage([event]),
    { anchor: anchorABC('20') },
  );
  // The provider's saved pre-split close is split-adjusted (5.00 for a raw 10.00). 20 after a 2:1 split means 10 before
  // it: 10 × raw 10.00, a gap on the split day until a post-split close, then 20 × 5.00.
  assert.deepEqual(values(result), ['100.00', '100.00', null, '100.00', '100.00']);
  const odd = rebuild(
    [split('2026-01-03', '3', '1')],
    beforeAndAfter('10.00'),
    coverage([split('2026-01-03', '3', '1')]),
    {
      anchor: anchorABC('20'),
    },
  );
  assert.equal(odd.status, 'unknown');
  assert.match(odd.reason, /split exceeding 12-decimal quantity precision/);
});

test('anchored: days before the first complete statement stay unknown, and the symbol filter adds quantities', () => {
  const result = anchored(
    [trade('2026-01-03', '5', 'TradeClose')],
    beforeAndAfter('2.00'),
    anchorABC('10', { coveredFrom: '2026-01-02' }),
  );
  assert.deepEqual(values(result), [null, '30.00', '20.00', '20.00', '20.00']);
  assert.deepEqual(result.uncovered, { before: '2026-01-02' });
  const one = anchored([trade('2026-01-03', '5', 'TradeClose')], beforeAndAfter('2.00'), anchorABC('10'), {
    symbol: 'ABC',
  });
  assert.deepEqual(
    one.series.map(p => p.quantity),
    ['15', '15', '10', '10', '10'],
  );
  const other = anchored([trade('2026-01-03', '5', 'TradeClose')], beforeAndAfter('2.00'), anchorABC('10'), {
    symbol: 'XYZ',
  });
  assert.deepEqual(values(other), [null, null, null, null, null]);
});

test('anchorFor: verified current positions with complete activity through yesterday; nothing from saved history alone', async () => {
  const base = {
    fetchedAt: '2026-01-10T09:00:00Z',
    positions: [
      { symbol: 'ABC', quantity: '4', currency: 'USD', direction: 'Long' },
      { symbol: 'ABC', quantity: '6.5', currency: 'USD', direction: 'Long' },
      { symbol: 'EUR1', quantity: '1', currency: 'EUR', direction: 'Long' },
      { symbol: 'SHORT', quantity: '1', currency: 'USD', direction: 'Short' },
      { symbol: 'COPY', quantity: '1', currency: 'USD', direction: 'Long', copyId: 'copy-1' },
    ],
    imports: [{ period: { from: '2025-12-01', to: '2026-01-09' } }],
  };
  assert.deepEqual(anchorFor(base, 'USD'), {
    date: '2026-01-10',
    coveredFrom: '2025-12-01',
    quantities: { ABC: '10.500000000000' },
    unsupported: ['COPY', 'EUR1', 'SHORT'],
  });
  assert.equal(anchorFor({ ...base, archived: true }, 'USD'), null, 'saved history alone has no verified positions');
  assert.equal(
    anchorFor({ ...base, imports: [{ period: { from: '2025-12-01', to: '2026-01-05' } }] }, 'USD'),
    null,
    'a gap before the positions',
  );
  assert.equal(anchorFor({ ...base, imports: [] }, 'USD'), null);
  assert.deepEqual(
    anchorFor(
      {
        ...base,
        imports: [
          { period: { from: '2025-11-01', to: '2025-11-30' } },
          { period: { from: '2025-12-01', to: '2026-01-09' } },
        ],
      },
      'USD',
    ).coveredFrom,
    '2025-11-01',
  );
});

// Cash: the statement's own movements give the cash line; the value then means the whole account.
const movement = (date, amount, extra = {}) => ({ kind: 'Deposit', date, amount, currency: 'USD', ...extra });

test('cash as the running sum of movements joins the positions, and a day with nothing held is still a figure', () => {
  const trade1 = { ...trade('2026-01-02', '5'), amount: '-10.00' };
  const movements = [
    movement('2026-01-01', '100.00'),
    trade1,
    movement('2026-01-04', '-20.00', { kind: 'Withdrawal' }),
  ];
  const result = rebuildKnownLots(
    [trade1],
    { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      splitHistory: { ABC: coverage() },
      anchor: anchorABC('5'),
      cash: { mode: 'running-sum', activities: movements },
    },
  );
  assert.equal(result.cash, 'running-sum');
  // Jan 1: cash 100, nothing held. Jan 2–3: cash 90 + 5 × 2.00. Jan 4–5: cash 70 + 10.
  assert.deepEqual(values(result), ['100.00', '100.00', '100.00', '80.00', '80.00']);
  assert.match(result.reason, /running sum/);
});

test('cash from reported balances is exact after each movement and unknown before the first one', () => {
  const movements = [
    movement('2026-01-02', '100.00', { balance: '100.00' }),
    movement('2026-01-04', '-30.00', { balance: '70.00', kind: 'Withdrawal' }),
  ];
  const result = rebuildKnownLots(
    [],
    { ABC: [] },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      anchor: { date: '2026-01-10', quantities: {}, coveredFrom: '2026-01-01', unsupported: [] },
      cash: { mode: 'balance', activities: movements },
    },
  );
  assert.equal(result.status, 'unknown', 'no share activity means the lot rebuild has nothing to say');
  const withTrade = { ...trade('2026-01-03', '1'), amount: '-2.00', balance: '98.00' };
  const full = rebuildKnownLots(
    [withTrade],
    { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      splitHistory: { ABC: coverage() },
      anchor: anchorABC('1'),
      cash: { mode: 'balance', activities: [movements[0], withTrade, movements[1]] },
    },
  );
  assert.equal(full.cash, 'balance');
  // Jan 1: no balance yet → unknown. Jan 2: 100. Jan 3: 98 + 1 × 2.00. Jan 4–5: 70 + 2.
  assert.deepEqual(values(full), [null, '100.00', '100.00', '72.00', '72.00']);
  assert.ok(full.gaps.some(gap => gap.symbol === 'cash' && gap.date === '2026-01-01'));
});

test('a saved cash figure finer than its currency leaves cash unknown instead of failing every read', () => {
  const withTrade = { ...trade('2026-01-03', '1'), amount: '-2.0000', balance: '98.0000' };
  const options = {
    from: '2026-01-01',
    to: '2026-01-05',
    currency: 'USD',
    splitHistory: { ABC: coverage() },
    anchor: anchorABC('1'),
  };
  const closes = { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) };
  for (const mode of ['balance', 'running-sum', 'anchor']) {
    const cash = {
      mode,
      activities: [movement('2026-01-02', '100.0000', { balance: '100.0000' }), withTrade],
      balance: '98.0000',
      date: '2026-01-10',
    };
    const result = rebuildKnownLots([withTrade], closes, { ...options, cash });
    assert.ok(
      result.series.every(row => row.value === null),
      mode,
    );
  }
});

test('cash evidence: balances on every row, else a complete period from the first movement, else nothing', async () => {
  const anchor = { date: '2026-01-10', coveredFrom: '2026-01-01' };
  const rows = [
    movement('2026-01-01', '1.00', { balance: '1.00' }),
    movement('2026-01-02', '1.00', { balance: '2.00' }),
  ];
  assert.equal(cashEvidence({ derived: true, activities: rows }, 'USD', anchor).mode, 'balance');
  const plain = rows.map(({ balance: _balance, ...row }) => row);
  assert.equal(cashEvidence({ derived: true, activities: plain }, 'USD', anchor).mode, 'running-sum');
  assert.equal(
    cashEvidence({ derived: true, activities: plain }, 'USD', { ...anchor, coveredFrom: '2026-01-02' }),
    null,
    'a gap before the first movement',
  );
  assert.equal(cashEvidence({ derived: false, activities: plain }, 'USD', anchor), null, 'not a statement account');
  assert.equal(cashEvidence({ derived: true, activities: plain }, 'USD', null), null, 'no anchor');
  assert.equal(cashEvidence({ derived: true, activities: plain }, 'EUR', anchor), null, 'another currency');
});

/** The connection holds five ABC bought for 10.00, priced at 2.00 on 1 January and at `later` from the 3rd. */
function holdFive(store, connectionId, later) {
  store.sources.putDetails(connectionId, {
    version: 1,
    fetchedAt: '2026-01-06T09:00:00Z',
    derived: true,
    positions: [
      {
        symbol: 'ABC',
        quantity: '5',
        currency: 'USD',
        direction: 'Long',
        name: 'ABC',
        invested: '10.00',
        pnl: '0.00',
      },
    ],
    trades: [],
    copies: [],
    activities: [],
    balances: [],
    coverage: {},
    warnings: [],
  });
  store.prices.track('ABC', 'USD', '2026-01-01');
  store.prices.update('ABC', 'USD', { listing: 'ABC', status: 'ready' });
  store.prices.save(
    'ABC',
    [
      { date: '2026-01-01', close: '2.00', adjClose: '2.00' },
      { date: '2026-01-03', close: later, adjClose: later },
    ],
    { from: '2026-01-01', through: '2026-01-10', asOf: '2026-01-10', splits: [] },
  );
}

test('insights: a statement account gets estimated daily totals (positions plus cash) on days without a saved value', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(account => account.id === 'ibkr'),
      id: 'statement',
      name: 'Statement account',
      currency: 'USD',
      amount: '110.00',
      source: { providerId: 'sample', connectionId: 'sample', externalAccountId: 'one', asOf: '2026-01-06T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('sample', 'one', 'Sample');
    store.sources.put({ id: 'sample', providerId: 'sample', archiveId }, {});
    const activities = [
      {
        externalId: 's-1',
        kind: 'Deposit',
        date: '2026-01-01',
        description: 'Deposit',
        amount: '100.00',
        currency: 'USD',
      },
      {
        externalId: 's-2',
        kind: 'TradeOpen',
        date: '2026-01-02',
        description: 'Buy',
        amount: '-10.00',
        currency: 'USD',
        symbol: 'ABC',
        quantity: '5',
      },
    ];
    // The archive holds what statements import: movements, a saved daily value, and the receipt with the period.
    for (const event of activities) store.history.put(archiveId, 'activity', event);
    store.history.put(archiveId, 'balance', {
      date: '2026-01-05',
      accounts: [{ currency: 'USD', total: '111.00', cash: null, invested: null, pnl: null }],
    });
    store.history.receipt({
      id: 'batch-1',
      archiveId,
      period: { from: '2026-01-01', to: '2026-01-05' },
      importedAt: '2026-01-06T09:00:00Z',
    });
    holdFive(store, 'sample', '2.00');
    const analytics = createAnalytics(store, { today: () => '2026-01-06' });
    const insights = analytics.insights({ from: '2026-01-01', to: '2026-01-05' });
    const series = insights.accounts.statement.series;
    const saved = series.find(p => p.date === '2026-01-05');
    assert.deepEqual(
      saved,
      { date: '2026-01-05', total: '111.00', invested: '0.00' },
      'the saved value wins and is not estimated',
    );
    const estimated = series.filter(p => p.estimated);
    assert.ok(estimated.length >= 1, JSON.stringify(series));
    for (const point of estimated) assert.equal(point.invested, null);
    assert.equal(insights.accounts.statement.estimate?.cash, 'running-sum');
    assert.equal(analytics.firstBalanceDate(), '2026-01-01', 'rates must reach the first movement');
  });
});

test('insights: holdings kept by hand are valued at what is held, with no cash line cancelling the buy', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(account => account.id === 'ibkr'),
      id: 'hand',
      name: 'Added by hand',
      currency: 'USD',
      amount: '10.00',
      source: { providerId: 'manual', connectionId: 'hand', externalAccountId: 'one', asOf: '2026-01-06T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('manual', 'one', 'By hand');
    store.sources.put({ id: 'hand', providerId: 'manual', archiveId }, {});
    store.history.put(archiveId, 'activity', {
      externalId: 'h-1',
      kind: 'TradeOpen',
      date: '2026-01-02',
      description: 'Bought ABC',
      amount: '-10.00',
      currency: 'USD',
      symbol: 'ABC',
      quantity: '5',
    });
    store.history.receipt({
      id: 'batch-1',
      archiveId,
      period: { from: '2026-01-02', to: '2026-01-05' },
      importedAt: '2026-01-06T09:00:00Z',
    });
    holdFive(store, 'hand', '3.00');
    const analytics = createAnalytics(store, { today: () => '2026-01-06' });
    const insights = analytics.insights({ from: '2026-01-01', to: '2026-01-05' });
    const series = insights.accounts.hand.series;
    assert.ok(
      series.every(p => !p.estimated),
      JSON.stringify(series),
    );
    assert.deepEqual(
      series.map(p => [p.date, p.total]),
      [
        ['2026-01-02', '10.00'],
        ['2026-01-03', '15.00'],
        ['2026-01-04', '15.00'],
        ['2026-01-05', '15.00'],
      ],
    );
    assert.equal(insights.accounts.hand.estimate, undefined);
    assert.equal(insights.accounts.hand.change.start, '10.00', 'the change starts from what was held');
    // Its value is followed day by day, but there is no record of money put in: Performance says that, not that it
    // has no daily values.
    const left = analytics.returns({ from: '2026-01-01', to: '2026-01-05' }).excluded;
    assert.deepEqual(
      left.filter(e => e.accountId === 'hand').map(e => e.reason),
      ['hand-kept'],
    );
  });
});

test('anchor cash: a synced broker’s reported cash rolls back through its declared complete window', async () => {
  const movements = [
    movement('2026-01-01', '100.00'),
    { ...trade('2026-01-02', '5'), amount: '-10.00' },
    movement('2026-01-04', '-20.00', { kind: 'Withdrawal' }),
  ];
  const details = {
    fetchedAt: '2026-01-06T09:00:00Z',
    positions: [{ symbol: 'ABC', quantity: '5', currency: 'USD', direction: 'Long' }],
    activities: movements,
    balances: [
      { date: '2026-01-06', accounts: [{ currency: 'USD', total: '80.00', cash: '70.00', invested: null, pnl: null }] },
    ],
    coverage: { activityFrom: '2026-01-01', activityTo: '2026-01-06' },
  };
  const anchor = { date: '2026-01-06', coveredFrom: '2026-01-01', quantities: { ABC: '5' }, unsupported: [] };
  const evidence = cashEvidence(details, 'USD', anchor);
  assert.equal(evidence.mode, 'anchor');
  assert.equal(evidence.balance, '70.00');
  const result = rebuildKnownLots(
    [movements[1]],
    { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      splitHistory: { ABC: coverage() },
      anchor,
      cash: evidence,
    },
  );
  // Cash on Jan 6 is 70: Jan 4–5 → 70, Jan 2–3 → 90 (before the −20), Jan 1 → 100 (before the −10).
  // Shares 5 × 2.00 from Jan 2.
  assert.deepEqual(values(result), ['100.00', '100.00', '100.00', '80.00', '80.00']);
  assert.equal(result.cash, 'anchor');
  assert.equal(cashEvidence({ ...details, balances: [] }, 'USD', anchor), null, 'no reported cash, no estimate');
  assert.equal(
    cashEvidence(
      { ...details, balances: [{ date: '2026-01-02', accounts: details.balances[0].accounts }] },
      'USD',
      anchor,
    ),
    null,
    'a cash balance older than the anchor day proves nothing',
  );
});

test('transfers move shares in or out without cash, and a balance mode tolerates cash-free movements', () => {
  const transferIn = {
    kind: 'Transfer',
    symbol: 'ABC',
    date: '2026-01-02',
    quantity: '4',
    amount: '0.00',
    currency: 'USD',
  };
  const transferOut = {
    kind: 'Transfer',
    symbol: 'ABC',
    date: '2026-01-04',
    quantity: '-1',
    amount: '0.00',
    currency: 'USD',
  };
  const deposit = movement('2026-01-01', '50.00', { balance: '50.00' });
  const result = rebuildKnownLots(
    [transferIn, transferOut],
    { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      splitHistory: { ABC: coverage() },
      anchor: anchorABC('3'),
      cash: { mode: 'balance', activities: [deposit, transferIn, transferOut] },
    },
  );
  // Jan 1: cash 50, nothing held. Jan 2–3: 4 shares × 2.00 + 50. Jan 4–5: 3 × 2.00 + 50.
  assert.deepEqual(values(result), ['50.00', '58.00', '58.00', '56.00', '56.00']);
  const unanchored = rebuildKnownLots(
    [transferIn, transferOut],
    { ABC: beforeAndAfter('2.00').map(([date, close]) => ({ date, close })) },
    {
      from: '2026-01-01',
      to: '2026-01-05',
      currency: 'USD',
      splitHistory: { ABC: coverage() },
    },
  );
  assert.deepEqual(
    values(unanchored),
    [null, '8.00', '8.00', '6.00', '6.00'],
    'without an anchor a transfer in still opens the position',
  );
});

test('anchor cash is withheld when a movement is in another currency', async () => {
  const anchor = { date: '2026-01-06', coveredFrom: '2026-01-01', quantities: { ABC: '5' }, unsupported: [] };
  const details = {
    fetchedAt: '2026-01-06T09:00:00Z',
    activities: [
      movement('2026-01-01', '100.00'),
      movement('2026-01-02', '-30.00', { currency: 'CAD', kind: 'Withdrawal' }),
    ],
    balances: [
      { date: '2026-01-06', accounts: [{ currency: 'USD', total: '80.00', cash: '70.00', invested: null, pnl: null }] },
    ],
  };
  assert.equal(cashEvidence(details, 'USD', anchor), null);
  assert.equal(cashEvidence({ ...details, activities: [details.activities[0]] }, 'USD', anchor).mode, 'anchor');
});

test('an answer that no other period could change says so; one limited to its period does not', () => {
  // Nothing saved to rebuild from: every period is as empty.
  const none = rebuildKnownLots([], {}, { from: '2026-01-01', to: '2026-01-05', currency: 'USD' });
  assert.equal(none.everyRange, true);
  // A corporate action the rebuild can't follow withholds every period.
  const withheld = rebuild([trade('2026-01-01', '1'), split('2026-01-03', '2', '1')], beforeAndAfter('10'), null);
  assert.ok(withheld.withheld.length);
  assert.equal(withheld.everyRange, true);
  // A period with gaps (no proven split coverage) is that period's answer only.
  const gap = rebuild([trade('2026-01-01', '1')], beforeAndAfter('10'), null);
  assert.equal(gap.everyRange, undefined);
});

test('a fund kept by hand: the periods it could show are judged on all its saved prices, not the period asked', async () => {
  await withStore(store => {
    const account = {
      ...demoWorkspace().accounts.find(account => account.id === 'ibkr'),
      id: 'hand',
      name: 'Added by hand',
      currency: 'USD',
      amount: '10.00',
      source: { providerId: 'manual', connectionId: 'hand', externalAccountId: 'one', asOf: '2026-01-06T09:00:00Z' },
    };
    store.save({ version: 1, demo: false, accounts: [account], transactions: [] });
    const archiveId = store.history.ensure('manual', 'one', 'By hand');
    store.sources.put({ id: 'hand', providerId: 'manual', archiveId }, {});
    const details = {
      version: 1,
      fetchedAt: '2026-01-06T09:00:00Z',
      derived: true,
      positions: [],
      trades: [],
      copies: [],
      activities: [],
      balances: [],
      coverage: {},
      warnings: [],
    };
    store.sources.putDetails('hand', details);
    const today = localDate();
    const back = days => new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
    const buy = (symbol, id) =>
      store.history.put(archiveId, 'activity', {
        externalId: id,
        kind: 'TradeOpen',
        date: back(40),
        description: `Bought ${symbol}`,
        amount: '-10.00',
        currency: 'USD',
        symbol,
        quantity: '5',
      });
    const price = (symbol, date, id) =>
      store.history.put(archiveId, 'activity', {
        externalId: id,
        kind: 'Adjustment',
        date,
        description: `Unit price of ${symbol}`,
        amount: '0.00',
        currency: 'USD',
        symbol,
        unitPrice: '2.5',
      });
    buy('NONE', 'b-none');
    buy('TODAY', 'b-today');
    buy('OLD', 'b-old');
    buy('LISTED', 'b-listed');
    price('TODAY', today, 'p-today');
    // One price weeks ago: carried forward, it draws a line, and a wider period starts earlier.
    price('OLD', back(30), 'p-old');
    store.prices.track('LISTED', 'USD', back(60));
    store.prices.update('LISTED', 'USD', { listing: 'LISTED', status: 'ready' });
    const history = createDerivedHistory(store);
    // A narrow period that holds a single day is not taken for all of the history.
    const ask = symbol => history.get({ accountId: 'hand', from: back(1), to: today, symbol });
    assert.equal(ask('NONE').everyRange, true, 'no price ever and no listing: no period draws anything');
    assert.equal(ask('TODAY').oneDay, true, 'one price, today: every period ends on that one value');
    assert.equal(ask('TODAY').everyRange, undefined);
    assert.equal(ask('OLD').oneDay, undefined, 'an older price carries forward, so the periods differ');
    assert.equal(ask('OLD').everyRange, undefined);
    assert.equal(ask('LISTED').everyRange, undefined, 'a listed fund may have market history');
    assert.equal(ask('LISTED').oneDay, undefined);
    // A second price turns the single day into a line.
    price('TODAY', back(5), 'p-today-2');
    assert.equal(ask('TODAY').oneDay, undefined);
  });
});
test('known-lot reconstruction uses saved prices without inferring cash or bridging missing inputs', () => {
  const e = [
    { symbol: 'EXA', date: '2026-01-02', kind: 'TradeOpen', quantity: '2', currency: 'EUR' },
    { symbol: 'EXA', date: '2026-01-03', kind: 'TradeClose', quantity: '1', currency: 'EUR' },
  ];
  const prices = {
    EXA: [
      { date: '2026-01-02', close: '10' },
      { date: '2026-01-03', close: '11' },
    ],
  };
  const options = {
    from: '2026-01-01',
    to: '2026-01-04',
    currency: 'EUR',
    splitHistory: { EXA: { from: '2026-01-01', through: '2026-01-04', asOf: '2026-01-04', splits: [] } },
  };
  const result = rebuildKnownLots(e, prices, options);
  assert.equal(result.status, 'partial');
  assert.deepEqual(
    result.series.map(p => p.value),
    [null, '20.00', '11.00', '11.00'],
  );
  assert.equal(rebuildKnownLots(e, {}, options).series[1].value, null);
  assert.equal(rebuildKnownLots([{ ...e[0], kind: 'TradeClose' }], prices, options).series[1].value, null);
  assert.equal(rebuildKnownLots([{ ...e[0], split: true }], prices, options).series[1].value, null);
});

test('a source split without provider evidence withholds the whole history, before and after it', () => {
  const inside = rebuildKnownLots([buy('2026-01-01', '10'), unprovenSplit('2026-01-03', '10')], prices, window);
  withheld(inside);
  assert.deepEqual(inside.withheld, [{ symbol: 'ACME', reason: 'source split missing from provider' }]);
  assert.equal(inside.series.length, 3);
});

test('a reverse split is withheld the same way', () => {
  withheld(rebuildKnownLots([buy('2026-01-01', '10'), unprovenSplit('2026-01-03', '-5')], prices, window));
});

test('a split after the period still changes what past prices mean', () => {
  withheld(rebuildKnownLots([buy('2026-01-01', '10'), unprovenSplit('2026-06-01', '10')], prices, window));
});

test('an unverified split before the period is withheld too', () => {
  withheld(rebuildKnownLots([buy('2025-01-01', '10'), unprovenSplit('2025-06-01', '10')], prices, window));
});

test('selling more than the known lots shows missing history, even after the period', () => {
  const result = rebuildKnownLots([buy('2026-01-01', '10'), sell('2026-06-01', '15')], prices, window);
  withheld(result);
  assert.equal(result.withheld[0].reason, 'missing opening position');
});

test('a buy and a sale on one day are not mistaken for a missing position, in either order', () => {
  const [sold, bought] = [sell('2026-01-02', '5'), buy('2026-01-02', '5')];
  for (const rows of [
    [sold, bought],
    [bought, sold],
  ]) {
    const result = rebuildKnownLots(rows, prices, window);
    assert.equal(result.status, 'partial');
    assert.deepEqual(
      result.series.map(p => p.value),
      ['0.00', '0.00', '0.00'],
    );
  }
});

test('activity in another currency is withheld, not valued at this listing', () => {
  const result = rebuildKnownLots([buy('2026-01-01', '10', { currency: 'GBP' })], prices, window);
  withheld(result);
  assert.equal(result.withheld[0].reason, 'different currency');
});

test('an unaffected position still rebuilds, and only known days have a value', () => {
  const result = rebuildKnownLots([buy('2026-01-03', '10')], prices, window);
  assert.equal(result.status, 'partial');
  assert.deepEqual(
    result.series.map(p => p.value),
    [null, '100.00', '100.00'],
  );
});

test('hundreds of listings traded in recent years are drawn for the longest period too', () => {
  const activities = Array.from({ length: 400 }, (_, i) => [
    { ...buy('2024-02-01', '1'), symbol: `S${i}` },
    { ...sell('2024-03-01', '1'), symbol: `S${i}` },
  ]).flat();
  const options = { to: '2026-01-01', currency: 'USD', steady: new Set(activities.map(a => a.symbol)) };
  const close = Object.fromEntries(activities.map(a => [a.symbol, [{ date: '2024-01-01', close: '10' }]]));
  const { status, series } = rebuildKnownLots(activities, close, { ...options, from: '1996-01-01' });
  assert.equal(status, 'partial');
  assert.equal(series.find(row => row.date === '2024-02-10').value, '4000.00');
  const since = activities.map(a => (a.kind === 'TradeOpen' ? { ...a, date: '1996-02-01' } : a));
  assert.match(rebuildKnownLots(since, close, { ...options, from: '1996-01-01' }).reason, /Too many holdings/);
});
