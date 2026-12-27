// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The mix against its targets: drift, what to buy, glide paths, and what funds really hold.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAllocation, validateAllocation } from '../../../server/investments/allocation.mjs';
import {
  allocationRows,
  currentMix,
  glideProgress,
  investPlan,
  PLAN_HORIZON,
  planDates,
  planPath,
  targetsOn,
} from '../../../shared/investments/allocation.mjs';
import { exposureOf } from '../../../shared/investments/exposure.mjs';
import { lineMonth, projectLine } from '../../../shared/planning/monthly.mjs';
import { withStore } from '../../lib/store.mjs';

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

test('drift and the trades that fix it; classes without a target count as zero', () => {
  const rows = allocationRows({ Stock: 7000, Bond: 2000, Crypto: 1000 }, { Stock: 60, Bond: 40 });
  const of = key => rows.find(r => r.key === key);
  assert.deepEqual([of('Stock').percent, of('Stock').drift, of('Stock').trade, of('Stock').off], [70, 10, -1000, true]);
  assert.equal(of('Bond').trade, 2000);
  assert.deepEqual([of('Crypto').target, of('Crypto').trade], [0, -1000]);
  assert.equal(
    rows.reduce((s, r) => s + r.trade, 0),
    0,
    'selling pays for buying',
  );
  assert.equal(allocationRows({ Stock: 62, Bond: 38 }, { Stock: 60, Bond: 40 })[0].off, false, 'small drift is fine');
});

test('new money goes to what is underweight, never requiring a sale', () => {
  // Total becomes 12,000: Bond needs 4,800 − 2,000 = 2,800 but only 2,000 is available.
  assert.deepEqual(investPlan({ Stock: 8000, Bond: 2000 }, { Stock: 60, Bond: 40 }, 2000), { Bond: 2000 });
  const split = investPlan({ Stock: 5000, Bond: 3000, Gold: 2000 }, { Stock: 50, Bond: 30, Gold: 20 }, 1000);
  assert.deepEqual(split, { Stock: 500, Bond: 300, Gold: 200 });
  assert.equal(
    Object.values(investPlan({ Stock: 9000 }, { Stock: 50, Bond: 50 }, 100)).reduce((s, v) => s + v, 0),
    100,
  );
});

test('current mix adds up to exactly 100', () => {
  const mix = currentMix({ Stock: 1, Bond: 1, Crypto: 1 });
  assert.equal(
    Object.values(mix).reduce((s, v) => s + v, 0),
    100,
  );
  assert.deepEqual(currentMix({}), {});
  assert.deepEqual(currentMix({ Stock: 75, Bond: 25 }), { Stock: 75, Bond: 25 });
});

test('a glide path moves the targets in a straight line to the end mix, then stays there', () => {
  const saved = {
    targets: { Stock: 80, Bond: 20 },
    glide: { from: '2026-01-01', until: '2036-01-01', targets: { Stock: 40, Bond: 60 } },
  };
  assert.deepEqual(targetsOn(saved, '2026-01-01'), { Stock: 80, Bond: 20 });
  assert.deepEqual(targetsOn(saved, '2031-01-01'), { Stock: 60, Bond: 40 }, 'half way, half the change');
  assert.deepEqual(targetsOn(saved, '2040-06-01'), { Stock: 40, Bond: 60 });
  assert.deepEqual(targetsOn(saved, '2020-01-01'), { Stock: 80, Bond: 20 }, 'before it starts, the start mix');
  assert.equal(glideProgress(saved, '2031-01-01').toFixed(2), '0.50');
  // A group that appears or goes along the way; thirds still add up to exactly 100.
  const thirds = {
    targets: { Stock: 100 },
    glide: { from: '2026-01-01', until: '2029-01-01', targets: { Bond: 50, Cash: 50 } },
  };
  const year = targetsOn(thirds, '2027-01-01');
  assert.equal(Math.round(Object.values(year).reduce((s, v) => s + v, 0) * 10), 1000);
  assert.equal(year.Stock, 66.7);
  assert.deepEqual(targetsOn({ targets: { Stock: 100 } }, '2030-01-01'), { Stock: 100 }, 'no glide, the saved mix');
  assert.equal(glideProgress({ targets: {} }, '2030-01-01'), null);
});

test('a glide is saved from today, checked, and accepted on restore with past dates', async () => {
  await withStore(store => {
    const allocation = createAllocation(store, { today: () => '2026-11-11' });
    allocation.save({
      targets: { Stock: 80, Bond: 20 },
      glide: { until: '2040-12-31', targets: { Stock: 50, Bond: 50 }, from: '1999-01-01' },
    });
    assert.deepEqual(
      allocation.get().glide,
      { from: '2026-11-11', until: '2040-12-31', targets: { Stock: 50, Bond: 50 } },
      'it starts today',
    );
    assert.throws(
      () => allocation.save({ targets: { Stock: 100 }, glide: { until: '2020-12-31', targets: { Stock: 100 } } }),
      /after this one/,
    );
    assert.throws(
      () => allocation.save({ targets: { Stock: 100 }, glide: { until: '2099-12-31', targets: { Stock: 100 } } }),
      /within 60 years/,
    );
    assert.throws(
      () => allocation.save({ targets: { Stock: 100 }, glide: { until: '2040-12-31', targets: { Stock: 60 } } }),
      /add up to 100/,
    );
    assert.throws(
      () => allocation.save({ targets: {}, glide: { until: '2040-12-31', targets: { Stock: 100 } } }),
      /targets for now/,
    );
    allocation.save({ targets: { Stock: 100 } });
    assert.equal(allocation.get().glide, undefined, 'saving without one removes it');
    // A backup from long ago still restores: its dates are only checked against each other.
    const old = {
      targets: { Stock: 80, Bond: 20 },
      glide: { from: '2020-01-01', until: '2025-12-31', targets: { Bond: 100 } },
    };
    assert.deepEqual(validateAllocation(old).glide, old.glide);
    assert.throws(() => validateAllocation({ ...old, glide: { ...old.glide, until: '2019-12-31' } }), /after this one/);
  });
});

test('targets save, clear and must add up to 100', async () => {
  await withStore(store => {
    const allocation = createAllocation(store);
    allocation.save({ targets: { Stock: 60, Bond: '40', Crypto: 0 } });
    assert.deepEqual(allocation.get().targets, { Stock: 60, Bond: 40 });
    assert.throws(() => allocation.save({ targets: { Stock: 60 } }), /add up to 100/);
    assert.throws(() => allocation.save({ targets: { Nope: 100 } }), /asset classes/);
    assert.throws(() => allocation.save({ targets: { Stock: 150 } }), /0 to 100/);
    allocation.save({ targets: {} });
    assert.deepEqual(allocation.get().targets, {});
    // Per holding: any holding key, kept apart from the asset-class targets.
    allocation.save({ targets: { Stock: 100 } });
    allocation.save({ dimension: 'holding', targets: { US0378331005: 70, 'symbol:VWCE': 30 } });
    assert.deepEqual(allocation.get('holding'), {
      dimension: 'holding',
      targets: { US0378331005: 70, 'symbol:VWCE': 30 },
    });
    assert.deepEqual(allocation.get().targets, { Stock: 100 }, 'the asset-class targets are untouched');
    assert.throws(
      () => allocation.save({ dimension: 'holding', targets: { 'bad\nkey': 100 } }),
      /one of your holdings/,
    );
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`h${i}`, 0]));
    assert.throws(() => allocation.save({ dimension: 'holding', targets: many }), /up to 200 holdings/);
    assert.throws(() => allocation.save({ dimension: 'holding', targets: { a: 50 } }), /add up to 100/);
  });
});

test('a monthly plan that buys what is short brings the mix back, and says in how many months', () => {
  // 9,000 in shares and 1,000 in bonds against 70/30; 1,000 a month all into bonds.
  const path = planPath({ Stock: 9000, Bond: 1000 }, { Stock: 70, Bond: 30 }, { Bond: 1000 });
  // Month n: bonds are (1000 + 1000n) / (10000 + 1000n). Exactly 25% at n = 2 (3000 / 12000), the edge of within.
  assert.deepEqual([path.now, path.months, path.perMonth], [false, 2, 1000]);
  // All of it into bonds against a 30% target: the plan alone ends far from the mix it aims for.
  assert.equal(path.steady, false);
  assert.deepEqual(
    path.split.find(row => row.key === 'Bond'),
    { key: 'Bond', share: 100, target: 30 },
  );
});

test('a plan split like the targets keeps a mix that is on target there', () => {
  const path = planPath({ Stock: 7000, Bond: 3000 }, { Stock: 70, Bond: 30 }, { Stock: 700, Bond: 300 });
  assert.deepEqual([path.now, path.months, path.steady], [true, null, true]);
});

test('a plan that buys only one group takes an on-target mix off target, and when', () => {
  // 7,000 / 3,000 at 70/30, then 500 a month into shares only: bonds fall below 25% once 3000 / (10000 + 500n) < 0.25.
  const path = planPath({ Stock: 7000, Bond: 3000 }, { Stock: 70, Bond: 30 }, { Stock: 500 });
  assert.deepEqual([path.now, path.months, path.steady], [true, 5, false]);
});

test('a plan that never gets the mix within tolerance in ten years says so, and money into an untargeted group counts', () => {
  // Everything goes to Crypto, which has no target: the mix only moves further away.
  const path = planPath({ Stock: 5000, Bond: 5000 }, { Stock: 70, Bond: 30 }, { Crypto: 100 });
  assert.equal(PLAN_HORIZON, 120);
  assert.deepEqual([path.now, path.months, path.steady], [false, null, false]);
  assert.deepEqual(path.split[0], { key: 'Crypto', share: 100, target: 0 });
});

test('no plan money means no path, never a path of zeros', () => {
  assert.equal(planPath({ Stock: 1 }, { Stock: 100 }, {}), null);
  assert.equal(planPath({ Stock: 1 }, { Stock: 100 }, { Stock: 0 }), null);
});

test('targets that glide are walked month by month: on target today is not on target for good', () => {
  // On 80/20 today, gliding a point a month toward 40/60. A plan split 80/20 keeps today's mix, but not the glide's.
  const gliding = months => {
    const bonds = Math.min(60, 20 + months);
    return { Stock: 100 - bonds, Bond: bonds };
  };
  const path = planPath({ Stock: 8000, Bond: 2000 }, gliding, { Stock: 800, Bond: 200 });
  // Month 6: targets 74/26 against a mix still 80/20, six points off.
  assert.deepEqual([path.now, path.months, path.steady], [true, 6, false]);
  // The long-run comparison is against where the glide ends.
  assert.deepEqual(
    path.split.find(row => row.key === 'Bond'),
    { key: 'Bond', share: 20, target: 60 },
  );
  // Fixed targets are the same as a glide that never moves.
  assert.deepEqual(
    planPath({ Stock: 8000, Bond: 2000 }, { Stock: 80, Bond: 20 }, { Stock: 800, Bond: 200 }),
    planPath({ Stock: 8000, Bond: 2000 }, () => ({ Stock: 80, Bond: 20 }), { Stock: 800, Bond: 200 }),
  );
});

test('the plan path follows the schedule: a minimum trade moves the month the mix arrives', async () => {
  const line = { id: 'b', every: 'month', day: 1, perBuy: 1000, minTrade: 3000, reserve: 0, startMonth: '2027-01' };
  const amounts = projectLine(line, {}, '2027-01', 6).map(m => m.amount);
  // 1,000 a month waits until 3,000 is reached: nothing, nothing, then 3,000.
  assert.deepEqual(amounts, [0, 0, 3000, 0, 0, 3000]);
  const flows = amounts.map(amount => ({ Bond: amount }));
  const path = planPath({ Stock: 9000, Bond: 1000 }, { Stock: 70, Bond: 30 }, { Bond: 1000 }, PLAN_HORIZON, flows);
  // An even 1,000 a month would arrive in month 2; the schedule invests nothing until month 3.
  assert.equal(planPath({ Stock: 9000, Bond: 1000 }, { Stock: 70, Bond: 30 }, { Bond: 1000 }).months, 2);
  assert.equal(path.now, false);
  assert.equal(path.months, 3);
});

test('a projected line starts on its start month, keeps its reserve, and takes a logged month as it was', async () => {
  const line = { id: 'a', every: 'week', day: 1, perBuy: 100, minTrade: 250, reserve: 50, startMonth: '2027-02' };
  const projected = projectLine(line, { '2027-02': { a: 120 } }, '2027-01', 4);
  assert.equal(projected[0].amount, 0); // before it starts
  assert.equal(projected[1].amount, 120); // logged
  // Each month agrees with the engine the plan itself uses.
  for (const month of projected.slice(1)) {
    assert.equal(month.amount, lineMonth(line, { '2027-02': { a: 120 } }, month.month).amount);
  }
});

test('scheduled months that bring nothing never change the mix', () => {
  const flows = Array.from({ length: PLAN_HORIZON }, () => ({ Bond: 0 }));
  // Nothing scheduled arrives: the mix never changes within the horizon given.
  const path = planPath({ Stock: 9000, Bond: 1000 }, { Stock: 70, Bond: 30 }, { Bond: 1000 }, PLAN_HORIZON, flows);
  assert.equal(path.months, null);
});

test('a gliding target is read at each month’s end, the same day the plan’s buys are counted to', async () => {
  const saved = {
    targets: { Stock: 100, Bond: 0 },
    glide: { targets: { Stock: 0, Bond: 100 }, from: '2027-01-10', until: '2027-02-17' },
  };
  const dates = planDates('2027-01', '2027-01-10', 3);
  assert.deepEqual(dates, ['2027-01-10', '2027-01-31', '2027-02-28', '2027-03-31']);
  // 1,000 into bonds on 20 January, nothing more: about 44/56 then, inside January's end target (about 45/55), outside
  // February's (0/100). The mix first leaves the targets in the second month, February, not in January.
  const path = planPath({ Stock: 800, Bond: 0 }, n => targetsOn(saved, dates[n]), { Bond: 1000 }, 3, [
    { Bond: 1000 },
    {},
    {},
  ]);
  assert.equal(path.now, true);
  assert.equal(path.months, 2);
  // Across a year end and a leap February, each date is its month's last day.
  assert.deepEqual(planDates('2027-12', '2027-12-31', 3).slice(1), ['2027-12-31', '2028-01-31', '2028-02-29']);
});

test('exposure separates unknown from not applicable, and never calls the remainder cash', () => {
  const data = exposureOf(
    [
      stockHolding('known', 100, { ...noFacts, sector: 'Energy', country: 'US' }),
      stockHolding('blank', 200),
      stockHolding('coin', 300, null, 'Crypto'),
      stockHolding('cash', 150, null, 'Cash'),
    ],
    1000,
  );
  const by = name => data.sectors.find(r => r.name === name);
  assert.equal(by('Unknown').value, 200);
  assert.equal(by('Not applicable').value, 450);
  assert.equal(by('Not itemised').value, 250);
  assert.equal(by('Not itemised').kind, 'not-itemised');
  assert.deepEqual(data.coverage.sector, { known: 100, eligible: 300 });
  assert.equal(data.sectors[0].name, 'Energy');
});

test('every bucket is explained by weighted contributors plus an explicit remainder, counted once', () => {
  const holdings = [
    fundHolding('fund', 1000, {
      ...noFacts,
      annualCharge: null,
      constituents: [
        { name: 'A', isin: '', sector: 'Tech', country: 'US', weight: '60' },
        { name: 'B', isin: '', sector: '', country: '', weight: '10' },
      ],
    }),
    stockHolding('stock', 200, { ...noFacts, sector: 'Tech', country: 'DE' }),
  ];
  const data = exposureOf(holdings, 1500);
  const tech = data.sectors.find(r => r.name === 'Tech');
  assert.deepEqual(
    tech.contributors.map(c => [c.key, c.value]),
    [
      ['fund', 600],
      ['stock', 200],
    ],
  );
  assert.equal(data.sectors.find(r => r.name === 'Unknown').value, 400);
  assert.equal(
    data.sectors.reduce((s, r) => s + r.value, 0),
    1500,
  );
  for (const row of data.sectors.filter(r => r.kind !== 'not-itemised')) {
    assert.equal(
      row.contributors.reduce((s, c) => s + c.value, 0),
      row.value,
    );
  }
});

test('a known answer on a normally inapplicable class is respected', () => {
  const data = exposureOf([stockHolding('gold', 100, { ...noFacts, sector: 'Mining' }, 'Metal')], 100);
  assert.equal(data.sectors[0].name, 'Mining');
});
