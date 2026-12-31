// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Falls, swings and return per risk, and checks that say so when a holding's value is unknown.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  drawdown,
  normalizeRules,
  portfolioChecks,
  RULE_DEFAULTS,
  volatility,
} from '../../../shared/investments/risk.mjs';

const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const day = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
const series = values => values.map((value, i) => ({ date: day(i), value }));

test('drawdown: the deepest fall, when, and whether it recovered', () => {
  const d = drawdown(series([100, 120, 90, 100, 125, 110]));
  near(d.percent, -25);
  assert.deepEqual([d.from, d.to, d.recovered], [day(1), day(2), day(4)]);
  near(d.current, -12);
  assert.equal(drawdown(series([100, 90, 95])).recovered, null);
  assert.deepEqual(drawdown(series([100, 110, 120])).percent, 0);
  assert.equal(drawdown(series([100])), null);
});

test('volatility: known swings, whatever the reporting frequency', () => {
  // Alternating ±1%: daily deviation about 1%, about 19% a year on 365 points.
  let value = 100;
  const points = Array.from({ length: 366 }, (_, i) => {
    value *= i % 2 ? 1.01 : 1 / 1.01;
    return { date: day(i), value };
  });
  near(volatility(points).percent, 19.1, 0.1);
  // The same swings on every other day: fewer points a year, so less yearly volatility.
  const sparse = points.filter((_, i) => i % 2 === 0).map((p, i) => ({ date: p.date, value: i % 2 ? 101 : 100 }));
  near(volatility(sparse).percent, 1 * Math.sqrt(365 / 2), 0.2);
  assert.equal(volatility(series([100, 101])), null, 'too little history');
});

test('return per unit of risk', () => {
  let value = 100;
  const points = Array.from({ length: 366 }, (_, i) => {
    value *= 1 + 0.12 / 365 + (i % 2 ? 0.005 : -0.005);
    return { date: day(i), value };
  });
  const v = volatility(points);
  assert.ok(v.sharpe > 0);
  assert.ok(volatility(points, { riskFreePercent: 50 }).sharpe < 0);
  assert.equal(volatility(Array.from({ length: 100 }, (_, i) => ({ date: day(i), value: 100 }))).sharpe, null);
});

test('checks state facts, and funds don’t count as concentration', () => {
  const by = (list, id) => list.find(c => c.id === id);
  const risky = portfolioChecks({
    holdings: [
      { name: 'EXA', value: 300, assetClass: 'Stock' },
      { name: 'FUND', value: 500, assetClass: 'ETF' },
    ],
    cash: 250,
    total: 1000,
    byCurrency: { USD: 900, EUR: 100 },
    reporting: 'EUR',
  });
  assert.equal(by(risky, 'concentration').look, true);
  assert.match(by(risky, 'concentration').title, /EXA is 30%/);
  assert.equal(by(risky, 'cash').look, true);
  assert.match(by(risky, 'currency').title, /90% is held in USD/);
  const calm = portfolioChecks({
    holdings: [{ name: 'FUND', value: 950, assetClass: 'ETF' }],
    cash: 50,
    total: 1000,
    byCurrency: { EUR: 1000 },
    reporting: 'EUR',
  });
  assert.deepEqual(
    calm.map(c => c.look),
    [false, false, false],
  );
  assert.equal(calm.find(c => c.id === 'emergency').unknown, true, 'no spending history means unknown, not healthy');
  assert.deepEqual(portfolioChecks({ holdings: [], total: 0 }), []);
  assert.ok(![...risky, ...calm].some(c => /should|buy|sell/i.test(c.title + c.detail)), 'never advice');
});

test('rules: thresholds move the line, off rules are listed as off, and unknown inputs stay unknown', () => {
  const by = (list, id) => list.find(c => c.id === id);
  const base = {
    holdings: [
      { name: 'EXA', value: 300, assetClass: 'Stock' },
      { name: 'FUND', value: 500, assetClass: 'ETF', facts: { annualCharge: '0.20' } },
      { name: 'DEAR', value: 100, assetClass: 'Fund', facts: { annualCharge: '1.50' } },
    ],
    cash: 100,
    total: 1000,
    byCurrency: { EUR: 1000 },
    reporting: 'EUR',
    byAccount: { 'Broker A': 700, 'Broker B': 300 },
    emergency: { months: 2.4, cash: 4800 },
    fees: { annualCost: 2.5, charged: 600, fundValue: 600 },
  };
  const strict = portfolioChecks(base);
  assert.equal(by(strict, 'concentration').look, true, '30% is over the 20% default');
  assert.equal(by(strict, 'account').look, true, '70% in one account is over the 50% default');
  assert.equal(by(strict, 'emergency').look, true, '2.4 months is under the 3-month default');
  assert.equal(by(strict, 'emergency').observed, '2.4 months');
  const short = by(
    portfolioChecks({ ...base, emergency: { ...base.emergency, unknown: ['Dollar cash'] } }),
    'emergency',
  );
  assert.deepEqual([short.look, short.unknown], [false, true], 'cash that isn’t known may be what is missing');
  assert.match(short.detail, /Dollar cash/);
  assert.equal(by(strict, 'fees').look, false, '0.42% is within the 0.5% default');
  assert.equal(by(strict, 'fees').observed, '0.42%');
  const feeNote = fees => by(portfolioChecks({ ...base, fees }), 'fees').detail;
  assert.match(feeNote({ annualCost: 0.02, charged: 4, fundValue: 600 }), /over 99% of fund value has no charge saved/);
  assert.match(
    feeNote({ annualCost: 2.5, charged: 597, fundValue: 600 }),
    /under 1% of fund value has no charge saved/,
  );
  assert.match(feeNote({ annualCost: 1, charged: 300, fundValue: 600 }), / 50% of fund value has no charge saved/);
  assert.doesNotMatch(by(strict, 'fees').detail, /no charge saved/);
  const relaxed = portfolioChecks({
    ...base,
    rules: {
      ...RULE_DEFAULTS,
      concentration: { enabled: true, threshold: 35 },
      account: { enabled: false, threshold: 50 },
      emergency: { enabled: true, threshold: 2 },
      fees: { enabled: true, threshold: 0.25 },
    },
  });
  assert.equal(by(relaxed, 'concentration').look, false);
  assert.equal(by(relaxed, 'account').off, true);
  assert.equal(by(relaxed, 'emergency').look, false);
  assert.equal(by(relaxed, 'fees').look, true);
  assert.ok(
    strict.every(c => c.min < c.max && c.unit && c.label),
    'every check carries its bounds for the editor',
  );
  const unknown = portfolioChecks({
    ...base,
    emergency: { months: null, cash: 0 },
    fees: { annualCost: null, charged: 0, fundValue: 600 },
  });
  assert.equal(by(unknown, 'emergency').unknown, true);
  assert.equal(by(unknown, 'fees').unknown, true);
  assert.equal(
    by(portfolioChecks({ ...base, byAccount: { Only: 1000 } }), 'account'),
    undefined,
    'one account is not a cluster',
  );
  assert.ok(!strict.some(c => /should|buy|sell/i.test(c.title + c.detail)), 'never advice');
});

test('rule settings: defaults, bounds and shape are enforced', () => {
  assert.deepEqual(normalizeRules(null), RULE_DEFAULTS);
  assert.deepEqual(normalizeRules({ cash: { threshold: 30 } }).cash, { enabled: true, threshold: 30 });
  assert.deepEqual(normalizeRules({ fees: { threshold: '0.75', enabled: false } }).fees, {
    enabled: false,
    threshold: 0.75,
  });
  for (const bad of [
    [],
    'x',
    { bogus: {} },
    { cash: { threshold: 0 } },
    { cash: { threshold: 101 } },
    { cash: { enabled: 'yes' } },
    { cash: { extra: 1 } },
    { emergency: { threshold: 25 } },
  ]) {
    assert.throws(() => normalizeRules(bad), /rule settings|threshold/);
  }
});

test('a holding without a value leaves idle cash and "no company dominates" unknown, but a known one over the line still says so', () => {
  const by = (list, id) => list.find(c => c.id === id);
  const unknown = portfolioChecks({
    holdings: [{ name: 'EXA', value: 100, assetClass: 'Stock' }],
    cash: null,
    unvalued: 1,
    total: 1000,
    reporting: 'EUR',
  });
  assert.equal(by(unknown, 'cash').unknown, true);
  assert.equal(by(unknown, 'cash').look, false);
  assert.equal(by(unknown, 'concentration').unknown, true);
  assert.doesNotMatch(by(unknown, 'concentration').title, /No single company dominates/);
  const over = portfolioChecks({
    holdings: [{ name: 'EXA', value: 600, assetClass: 'Stock' }],
    cash: null,
    unvalued: 1,
    total: 1000,
    reporting: 'EUR',
  });
  assert.equal(by(over, 'concentration').look, true);
});

test('an account whose holdings aren’t known isn’t cash, and one with no exchange rate leaves every share unknown', () => {
  const by = (list, id) => list.find(c => c.id === id);
  const base = {
    holdings: [],
    total: 1000,
    byCurrency: { USD: 1000 },
    reporting: 'EUR',
    byAccount: { A: 700, B: 300 },
  };
  const bare = portfolioChecks({ ...base, cash: null, noHoldings: ['Broker A'] });
  for (const id of ['cash', 'concentration']) {
    assert.deepEqual([by(bare, id).unknown, by(bare, id).look], [true, false], id);
    assert.match(by(bare, id).detail, /Broker A/);
  }
  assert.equal(by(bare, 'account').look, true, 'what the accounts are worth is known');
  const held = { ...base, holdings: [{ name: 'EXA', value: 900, assetClass: 'Stock' }], cash: 100 };
  const unrated = portfolioChecks({ ...held, noRate: ['Krona broker'] });
  for (const id of ['cash', 'concentration', 'currency', 'account']) {
    assert.deepEqual([by(unrated, id).unknown, by(unrated, id).look], [true, false], id);
    assert.match(by(unrated, id).detail, /Krona broker/);
  }
});
