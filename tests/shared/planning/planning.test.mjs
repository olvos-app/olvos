// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The planning calculators: growth, retirement, loans, renting or buying, and planning as a couple.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as calculators from '../../../shared/planning/planning.mjs';
import * as retirement from '../../../shared/planning/retirement.mjs';

const planning = { ...calculators, ...retirement };

const {
  compoundGrowth,
  debtStrategies,
  doublingYears,
  feeDrag,
  fireLevels,
  futureCost,
  howLongItLasts,
  loanPayment,
  loanPayoff,
  loanSchedule,
  lumpOrSpread,
  overpayOrInvest,
  realRate,
  rentOrBuy,
  rentOrBuyCase,
  retirementPlan,
  returnBetween,
  savingNeeded,
  savingsGoal,
  savingsPath,
  stressTest,
  weightedReturn,
  yearsToFreedom,
} = planning;

const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const PLAN = {
  age: 35,
  retireAge: 65,
  endAge: 90,
  savings: 100_000,
  monthlySaving: 1000,
  monthlySpend: 3000,
  otherIncome: 0,
  returnPercent: 7,
  inflationPercent: 2,
  withdrawalPercent: 4,
};

test('compound growth: yearly rate, deposits and inflation', () => {
  near(compoundGrowth({ start: 1000, ratePercent: 12, years: 1 }).at(-1).balance, 1120);
  const flat = compoundGrowth({ start: 100, monthly: 10, ratePercent: 0, years: 2 }).at(-1);
  assert.deepEqual([flat.balance, flat.contributed, flat.growth], [340, 340, 0]);
  near(compoundGrowth({ start: 1000, ratePercent: 0, years: 1, inflationPercent: 25 }).at(-1).real, 800);
});

test('retirement: FIRE number, running out, and what it would take', () => {
  near(realRate(7, 2), 4.902, 0.001);
  const plan = retirementPlan(PLAN);
  assert.equal(plan.fireNumber, 900_000);
  assert.equal(plan.runsOutAge, null);
  assert.ok(plan.fireAge > 35 && plan.fireAge < 65);
  near(plan.sustainableMonthly, (plan.atRetirement * 0.04) / 12);
  assert.equal(savingNeeded(PLAN), 0);

  const short = { ...PLAN, savings: 0, monthlySaving: 100, retireAge: 50 };
  const failing = retirementPlan(short);
  assert.ok(failing.runsOutAge >= 50 && failing.runsOutAge < 90);
  const extra = savingNeeded(short);
  assert.ok(extra > 0);
  assert.equal(retirementPlan({ ...short, monthlySaving: 100 + extra }).runsOutAge, null);
  assert.equal(savingNeeded({ ...short, age: 60, retireAge: 50 }), null, 'already retired: saving cannot help');
  // Retiring next year on a large spend: not even the most it tries is enough, so no amount is suggested.
  const hopeless = { ...PLAN, savings: 0, monthlySaving: 0, age: 49, retireAge: 50, endAge: 100, returnPercent: 0 };
  assert.ok(retirementPlan(hopeless).runsOutAge !== null);
  assert.equal(savingNeeded(hopeless), null);
  assert.equal(
    retirementPlan({ ...PLAN, monthlySpend: 1000, otherIncome: 1500 }).fireNumber,
    0,
    'other income covers spending',
  );
});

test('stress test: repeatable, certain without risk, weaker with thin margins', () => {
  assert.deepEqual(stressTest(PLAN, { runs: 200 }), stressTest(PLAN, { runs: 200 }));
  assert.equal(stressTest(PLAN, { volatilityPercent: 0, runs: 50 }).success, 1);
  const thin = stressTest({ ...PLAN, savings: 20_000, monthlySaving: 500 }, { runs: 500 });
  assert.ok(thin.success > 0.02 && thin.success < 0.98, String(thin.success));
  const last = thin.bands.at(-1);
  assert.ok(last.low <= last.median && last.median <= last.high);
  assert.equal(thin.bands.length, 56);
  // The median path follows the plan.
  const free = { ...PLAN, monthlySaving: 0, monthlySpend: 0 };
  const expected = retirementPlan(free).rows.at(-1).balance;
  const median = stressTest(free, { runs: 4000 }).bands.at(-1).median;
  assert.ok(Math.abs(median - expected) / expected < 0.1, `${median} vs ${expected}`);
});

test('savings goal: time to reach it and the deposit a deadline needs', () => {
  assert.equal(savingsGoal({ target: 1200, monthly: 100 }).months, 12);
  assert.equal(savingsGoal({ target: 100, saved: 500, monthly: 0 }).months, 0);
  assert.equal(savingsGoal({ target: 1000, monthly: 0 }).months, null);
  assert.equal(savingsGoal({ target: 1200, years: 1 }).monthlyNeeded, 100);
  // The path lands on the goal in the month the answer names, the deadline's deposit on the deadline.
  assert.deepEqual(savingsPath({ saved: 100, monthly: 50, months: 3 }), [100, 150, 200, 250]);
  const paced = savingsGoal({ target: 5000, saved: 1000, monthly: 200, ratePercent: 4, years: 2 });
  const path = savingsPath({ saved: 1000, monthly: 200, ratePercent: 4, months: paced.months });
  assert.ok(path.at(-1) >= 5000 && path.at(-2) < 5000);
  near(savingsPath({ saved: 1000, monthly: paced.monthlyNeeded, ratePercent: 4, months: 24 }).at(-1), 5000, 0.01);
  assert.deepEqual(savingsPath({ saved: 10, months: -3 }), [10]);
  assert.equal(savingsPath({ saved: 10, months: 1e9 }).length, 1201);
  // A losing year needs more saved, not the same as a flat one.
  const flat = savingsGoal({ target: 10_000, saved: 1000, ratePercent: 0, years: 5 }).monthlyNeeded;
  const losing = savingsGoal({ target: 10_000, saved: 1000, ratePercent: -3, years: 5 }).monthlyNeeded;
  assert.ok(losing > flat, `${losing} > ${flat}`);
  const needed = savingsGoal({ target: 10_000, saved: 1000, ratePercent: 5, years: 5 }).monthlyNeeded;
  near(compoundGrowth({ start: 1000, monthly: needed, ratePercent: 5, years: 5 }).at(-1).balance, 10_000, 0.5);
});

test('loan payoff: known schedule, extra payments, payments that never finish', () => {
  const loan = loanPayoff({ balance: 10_000, ratePercent: 6, payment: 193.33, extra: 100 });
  assert.equal(loan.base.months, 60); // the standard 5-year payment at 6%
  near(loan.base.interest, 1600, 5);
  assert.ok(loan.monthsSaved > 15 && loan.interestSaved > 500);
  assert.equal(loanPayoff({ balance: 10_000, ratePercent: 12, payment: 100 }).base, null);
});

test('contribution raises compound once a year, and saving level with inflation is the default', () => {
  const raised = compoundGrowth({ monthly: 100, raisePercent: 10, years: 2 }).at(-1);
  assert.equal(Math.round(raised.contributed), 2520); // 1,200 + 1,320
  const steady = retirementPlan(PLAN).atRetirement;
  near(retirementPlan({ ...PLAN, raisePercent: 2 }).atRetirement, steady);
  assert.ok(retirementPlan({ ...PLAN, raisePercent: 4 }).atRetirement > steady);
  assert.ok(retirementPlan({ ...PLAN, raisePercent: 0 }).atRetirement < steady, 'no raise loses ground to inflation');
});

test('FIRE levels: lean, coast, barista and full', () => {
  const levels = Object.fromEntries(fireLevels({ ...PLAN, leanPercent: 50, partTimeIncome: 1000 }).map(l => [l.id, l]));
  assert.equal(levels.full.target, 900_000);
  assert.equal(levels.lean.target, 450_000);
  assert.equal(levels.barista.target, 600_000);
  near(levels.coast.target, 900_000 / (1 + realRate(7, 2) / 100) ** 30, 1);
  near(levels.lean.progress, 100_000 / 450_000);
  assert.ok(
    levels.coast.age < levels.lean.age && levels.lean.age < levels.barista.age && levels.barista.age < levels.full.age,
  );
  const rich = Object.fromEntries(fireLevels({ ...PLAN, savings: 2_000_000 }).map(l => [l.id, l]));
  assert.deepEqual([rich.full.age, rich.full.progress], [35, 1]);
  const covered = Object.fromEntries(fireLevels({ ...PLAN, otherIncome: 5000 }).map(l => [l.id, l]));
  assert.deepEqual(
    [covered.full.target, covered.full.progress, covered.full.age],
    [0, 1, 35],
    'other income covers everything',
  );
  assert.equal(
    fireLevels({ ...PLAN, monthlySaving: 0, savings: 0, returnPercent: 0, inflationPercent: 0 }).find(
      l => l.id === 'full',
    ).age,
    null,
  );
});

test('weighted return follows the money', () => {
  near(
    weightedReturn([
      { value: 75, returnPercent: 8 },
      { value: 25, returnPercent: 4 },
    ]),
    7,
  );
  assert.equal(weightedReturn([]), 0);
});

test('big future costs come out of the plan, and can break it', () => {
  const plain = retirementPlan(PLAN);
  const withHome = retirementPlan({ ...PLAN, events: [{ age: 40, cost: 150_000 }] });
  assert.ok(withHome.atRetirement < plain.atRetirement);
  assert.ok(withHome.fireAge === null || withHome.fireAge > plain.fireAge, 'later, or not while working');
  const tooBig = retirementPlan({
    ...PLAN,
    savings: 1000,
    monthlySaving: 100,
    monthlySpend: 0,
    events: [{ age: 36, cost: 50_000 }],
  });
  assert.equal(tooBig.runsOutAge, 36);
  assert.ok(stressTest({ ...PLAN, events: [{ age: 36, cost: 10_000_000 }] }, { runs: 50 }).success === 0);
  near(futureCost(100, 10, 2), 121);
  assert.equal(futureCost(100, 10, -3), 100);
});

test('quick calculators against values worked out by hand', () => {
  near(returnBetween(100, 121, 2), 10);
  assert.equal(returnBetween(0, 100, 2), null);
  near(doublingYears(7.177), 10, 0.01);
  assert.equal(doublingYears(0), null);
  const lump = lumpOrSpread({ amount: 12_000, ratePercent: 12, months: 12 });
  near(lump.lump, 13_440);
  assert.ok(lump.spread > 12_000 && lump.spread < lump.lump);
  assert.equal(yearsToFreedom({ savingsRatePercent: 50, realReturnPercent: 5, withdrawalPercent: 4 }), 17);
  assert.equal(yearsToFreedom({ savingsRatePercent: 0, realReturnPercent: 5, withdrawalPercent: 4 }), null);
  assert.equal(howLongItLasts({ balance: 1000, monthly: 100, ratePercent: 0 }), 10);
  assert.equal(howLongItLasts({ balance: 100_000, monthly: 100, ratePercent: 5 }), null, 'growth covers it');
  near(loanPayment({ balance: 10_000, ratePercent: 6, years: 5 }), 193.33);
  assert.equal(loanPayment({ balance: 1200, ratePercent: 0, years: 1 }), 100);
  const schedule = loanSchedule({ balance: 10_000, ratePercent: 6, payment: 193.33 });
  assert.equal(schedule.length, 5);
  near(schedule.at(-1).left, 0, 1);
  assert.deepEqual(loanSchedule({ balance: 10_000, ratePercent: 12, payment: 50 }), []);
  const fee = feeDrag({ start: 100_000, monthly: 0, ratePercent: 7, feePercent: 1, years: 30 });
  assert.ok(Math.abs(fee.lost - (761_225 - 574_349)) < 100, String(fee.lost));
});

test('overpay or invest depends on which rate is higher', () => {
  const loan = { balance: 100_000, ratePercent: 6, payment: 1200, extra: 300 };
  assert.equal(overpayOrInvest({ ...loan, investReturnPercent: 2 }).better, 'overpay');
  assert.equal(overpayOrInvest({ ...loan, investReturnPercent: 12 }).better, 'invest');
  assert.equal(overpayOrInvest({ ...loan, payment: 100, investReturnPercent: 5 }), null);
});

test('overpay or invest: both ways spend the same, so without interest or return they end level', () => {
  const flat = { ratePercent: 0, investReturnPercent: 0 };
  // The loan ends in its first month either way, with 100 of the 200 left over.
  const once = overpayOrInvest({ ...flat, balance: 100, payment: 100, extra: 100 });
  assert.deepEqual([once.overpay, once.invest, once.better], [100, 100, 'overpay']);
  // Last payments that take only part of the month's money.
  const partly = overpayOrInvest({ ...flat, balance: 1050, payment: 100, extra: 70 });
  near(partly.overpay, 11 * 170 - 1050);
  near(partly.invest, 11 * 170 - 1050);
  // Investing at the loan's own rate is the same as paying it off.
  const yearly = (1.005 ** 12 - 1) * 100;
  const level = overpayOrInvest({
    balance: 1050,
    ratePercent: 6,
    payment: 100,
    extra: 70,
    investReturnPercent: yearly,
  });
  near(level.overpay, level.invest);
  // A loan still owing after a hundred years has no end to compare at.
  const endless = { balance: 100_000, ratePercent: 6, payment: 500.01, extra: 300, investReturnPercent: 5 };
  assert.equal(overpayOrInvest(endless), null);
});

test('debt strategies: highest interest first never costs more; smallest balance first clears small debts first', () => {
  const debts = [
    { balance: 1000, ratePercent: 5, payment: 50 },
    { balance: 8000, ratePercent: 20, payment: 200 },
  ];
  const { highestFirst, smallestFirst } = debtStrategies(debts, 300);
  assert.ok(highestFirst.interest <= smallestFirst.interest);
  assert.ok(highestFirst.months > 0);
  assert.equal(debtStrategies([{ balance: 10_000, ratePercent: 24, payment: 100 }]).highestFirst, null);
  assert.deepEqual(debtStrategies([]).highestFirst, { months: 0, interest: 0 });
});

test('rent or buy follows the assumptions', () => {
  const base = {
    price: 300_000,
    depositPercent: 20,
    mortgageRatePercent: 4,
    termYears: 25,
    ownCostPercent: 1,
    buyCostPercent: 5,
    rent: 1000,
    rentGrowthPercent: 3,
    investReturnPercent: 6,
    years: 25,
  };
  assert.equal(rentOrBuy({ ...base, growthPercent: 6 }).better, 'buy');
  assert.equal(rentOrBuy({ ...base, growthPercent: 0, rent: 500 }).better, 'rent');
  near(rentOrBuy({ ...base, growthPercent: 3 }).payment, 1266.76, 0.5);
  // Year by year from the purchase (deposit against deposit and costs kept) to the answer.
  const home = rentOrBuy({ ...base, growthPercent: 3 });
  assert.equal(home.path.length, 26);
  assert.deepEqual(home.path[0], { year: 0, buy: 60_000, rent: 75_000 });
  assert.deepEqual([home.path.at(-1).year, home.path.at(-1).buy, home.path.at(-1).rent], [25, home.buy, home.rent]);
});

test('rent or buy says when one point less a year would turn the answer round', () => {
  const base = {
    price: 300_000,
    depositPercent: 20,
    mortgageRatePercent: 4,
    termYears: 25,
    ownCostPercent: 1,
    buyCostPercent: 5,
    rent: 1000,
    rentGrowthPercent: 2,
    investReturnPercent: 7,
    years: 10,
  };
  // Far ahead either way: the downside is still said, and the answer stands.
  const buy = rentOrBuyCase({ ...base, growthPercent: 8 });
  assert.deepEqual([buy.better, buy.close, buy.downside.percent], ['buy', false, 7]);
  assert.ok(buy.downside.buy - buy.downside.rent < buy.buy - buy.rent);
  const rent = rentOrBuyCase({ ...base, growthPercent: 0 });
  assert.deepEqual([rent.better, rent.close, rent.downside.percent], ['rent', false, 6]);
  assert.ok(rent.downside.rent - rent.downside.buy < rent.rent - rent.buy);
  // Near the point where both leave the same, a point less turns it round, whichever side leads.
  let [low, high] = [0, 8];
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2;
    if (rentOrBuy({ ...base, growthPercent: middle }).better === 'buy') high = middle;
    else low = middle;
  }
  for (const growthPercent of [low - 0.05, high + 0.05]) {
    const near = rentOrBuyCase({ ...base, growthPercent });
    assert.equal(near.close, true);
    assert.notEqual(near.downside.better, near.better);
  }
});

test('locked money grows untouched, then joins savings at its access age', () => {
  const free = { ...PLAN, monthlySaving: 0, monthlySpend: 0, savings: 100_000 };
  const locked = retirementPlan({ ...free, savings: 0, locked: [{ age: 45, value: 100_000 }] });
  near(locked.rows.at(-1).balance, retirementPlan(free).rows.at(-1).balance, 1);
  assert.equal(locked.rows.find(r => r.age === 45).balance, 0, 'not spendable before its age');
  assert.ok(locked.rows.find(r => r.age === 46).balance > 100_000);

  // Retiring early: enough locked money, but nothing to live on until it opens.
  const bridge = { ...PLAN, savings: 50_000, monthlySaving: 0, retireAge: 40, locked: [{ age: 60, value: 3_000_000 }] };
  assert.equal(retirementPlan(bridge).runsOutAge, 41);
  assert.equal(retirementPlan({ ...bridge, locked: [{ age: 41, value: 3_000_000 }] }).runsOutAge, null);
  // Drawn in order, savings first and locked money from its age: short from 41 until it frees up at 60, then enough.
  assert.deepEqual(retirementPlan(bridge).lockedGap, { from: 41, until: 60 });
  // Not enough even once it frees up: money runs out, no gap to bridge.
  assert.equal(retirementPlan({ ...bridge, locked: [{ age: 60, value: 100_000 }] }).lockedGap, null);
  // Short for a reason other than locked money (one big cost) isn't a locked gap either.
  const cost = { ...PLAN, savings: 10_000, monthlySaving: 0, monthlySpend: 0, events: [{ age: 50, cost: 50_000 }] };
  assert.equal(retirementPlan(cost).runsOutAge, 50);
  assert.equal(retirementPlan(cost).lockedGap, null);
  // A shortfall that ends for another reason (the cost is past, the person still works) isn't one either, even with
  // some locked money freeing up the next year.
  const ending = { ...PLAN, savings: 10_000, monthlySaving: 3000, events: [{ age: 49, cost: 1_000_000 }] };
  assert.equal(retirementPlan({ ...ending, locked: [{ age: 50, value: 1 }] }).lockedGap, null);
  assert.equal(retirementPlan(PLAN).lockedGap, null);

  // Access already passed counts straight away, and locked money doesn't count until it opens.
  near(
    retirementPlan({ ...free, savings: 0, locked: [{ age: 20, value: 100_000 }] }).rows.at(-1).balance,
    retirementPlan(free).rows.at(-1).balance,
    1,
  );
  const age = at =>
    fireLevels({ ...PLAN, savings: 0, monthlySaving: 0, locked: [{ age: at, value: 2_000_000 }] }).find(
      l => l.id === 'full',
    ).age;
  assert.equal(age(50), 50);

  // In the stress test, locked money shares each run's market.
  const stressed = stressTest({ ...free, savings: 0, locked: [{ age: 45, value: 100_000 }] }, { runs: 400 }).bands.at(
    -1,
  );
  assert.ok(stressed.low < stressed.median && stressed.median < stressed.high);
  assert.equal(
    stressTest({ ...free, savings: 0, locked: [{ age: 45, value: 100_000 }] }, { runs: 50 }).bands[5].high,
    0,
  );

  near(planning.lockedProjection({ value: 1000, years: 2, returnPercent: 10, inflationPercent: 10 }).future, 1210);
  near(planning.lockedProjection({ value: 1000, years: 2, returnPercent: 10, inflationPercent: 10 }).today, 1000);
});

test('locked money with its own return grows at it, and still shares the market’s swings', () => {
  const free = { ...PLAN, monthlySaving: 0, monthlySpend: 0, savings: 0 };
  const at = (plan, age) => plan.rows.find(r => r.age === age).balance;
  // Opens at 45, ten years in: worth exactly ten years of its own real return, then the plan's.
  const own = retirementPlan({ ...free, locked: [{ age: 45, value: 100_000, returnPercent: 4 }] });
  const real = planning.realRate(4, PLAN.inflationPercent) / 100;
  const market = planning.realRate(PLAN.returnPercent, PLAN.inflationPercent) / 100;
  near(at(own, 46), 100_000 * (1 + real) ** 10 * (1 + market), 0.01);
  // The plan's own return, given explicitly, is the same as none.
  const same = retirementPlan({ ...free, locked: [{ age: 45, value: 100_000, returnPercent: PLAN.returnPercent }] });
  near(at(same, 60), at(retirementPlan({ ...free, locked: [{ age: 45, value: 100_000 }] }), 60), 0.01);
  // A different case moves the plan's return but not the locked money's own.
  const cautious = retirementPlan({
    ...free,
    returnPercent: 3,
    locked: [{ age: 45, value: 100_000, returnPercent: 4 }],
  });
  near(cautious.rows.find(r => r.age === 45).balance, 0);
  near(at(cautious, 46) / (1 + planning.realRate(3, PLAN.inflationPercent) / 100), 100_000 * (1 + real) ** 10, 0.01);

  // Stress test: the median run lands near the plan; runs spread because it shares each run's market.
  const stressed = stressTest(
    { ...free, locked: [{ age: 45, value: 100_000, returnPercent: 4 }] },
    { runs: 1000 },
  ).bands;
  const opened = stressed.find(b => b.age === 46);
  assert.ok(opened.low < opened.median && opened.median < opened.high);
  assert.ok(Math.abs(opened.median / at(own, 46) - 1) < 0.1, `median ${opened.median} vs plan ${at(own, 46)}`);
  // Same random years, lower own return: every percentile is lower.
  const lower = stressTest({ ...free, locked: [{ age: 45, value: 100_000, returnPercent: 1 }] }, { runs: 1000 }).bands;
  const low46 = lower.find(b => b.age === 46);
  assert.ok(low46.low < opened.low && low46.median < opened.median && low46.high < opened.high);
});

test('a portfolio’s income at a withdrawal rate, and the portfolio a monthly income needs at a yield', () => {
  assert.deepEqual(planning.portfolioIncome({ balance: 600000, withdrawalPercent: 4 }), {
    yearly: 24000,
    monthly: 2000,
  });
  assert.deepEqual(planning.portfolioIncome({ balance: -5, withdrawalPercent: 4 }), { yearly: 0, monthly: 0 });
  assert.equal(planning.portfolioForIncome({ monthly: 1000, yieldPercent: 3 }), 400000);
  assert.equal(planning.portfolioForIncome({ monthly: 1000, yieldPercent: 0 }), null, 'no yield, no answer');
});

test('two loans compared on payment, interest and total cost with fees', () => {
  const [a, b] = planning.compareLoans({
    balance: 100000,
    loans: [
      { ratePercent: 5, years: 20, fees: 0 },
      { ratePercent: 4.5, years: 20, fees: 3000 },
    ],
  });
  // 100,000 over 240 months at 5%: about 659.96 a month.
  assert.ok(Math.abs(a.payment - 659.96) < 0.01, String(a.payment));
  assert.ok(Math.abs(a.total - a.payment * 240) < 1e-6);
  assert.ok(Math.abs(a.interest - (a.payment * 240 - 100000)) < 1e-6);
  assert.ok(b.payment < a.payment, 'the lower rate pays less each month');
  assert.ok(Math.abs(b.total - (b.payment * 240 + 3000)) < 1e-6, 'fees count in the total');
  assert.deepEqual(planning.compareLoans({ balance: 1000, loans: [{ ratePercent: 5, years: 0 }] })[0], {
    payment: null,
    interest: null,
    total: null,
  });
});

test('a car’s monthly cost and share of income, checked against the 20/4/10 guide', () => {
  const car = planning.carCost({ price: 25000, downPercent: 20, ratePercent: 0, years: 4, running: 200, income: 4000 });
  assert.equal(car.loan, 20000);
  assert.ok(Math.abs(car.payment - 20000 / 48) < 1e-9, 'interest-free: the loan over 48 months');
  assert.ok(Math.abs(car.monthly - (20000 / 48 + 200)) < 1e-9);
  assert.ok(Math.abs(car.sharePercent - (car.monthly / 4000) * 100) < 1e-9);
  assert.deepEqual(car.guide, { down: true, term: true, share: false }, 'about 15% of income is over the 10% guide');
  const cash = planning.carCost({ price: 10000, downPercent: 100, ratePercent: 6, years: 5, running: 150, income: 0 });
  assert.equal(cash.payment, 0, 'bought outright: no loan');
  assert.equal(cash.sharePercent, null, 'no income given: no share');
  assert.equal(cash.guide.term, false);
});

test('a saved plan month by month matches the yearly growth table on each anniversary', () => {
  const plan = { start: 10000, monthly: 500, ratePercent: 6, raisePercent: 3 };
  const years = planning.compoundGrowth({ ...plan, years: 3 });
  for (const year of [1, 2, 3]) {
    const month = planning.projectedAfter(plan, year * 12);
    assert.ok(Math.abs(month.balance - years[year].balance) < 1e-6, `year ${year} balance`);
    assert.ok(Math.abs(month.contributed - years[year].contributed) < 1e-6, `year ${year} put in`);
  }
  assert.deepEqual(planning.projectedAfter(plan, 0), { balance: 10000, contributed: 10000 });
  const half = planning.projectedAfter({ start: 1000, monthly: 0, ratePercent: 12 }, 6);
  assert.ok(half.balance > 1000 && half.balance < 1120, 'six months is part of a year’s growth');
});

test('retirement: paused years save nothing, and only those years', () => {
  const flat = { ...PLAN, returnPercent: 2, inflationPercent: 2, raisePercent: 2 };
  const base = retirementPlan(flat).rows;
  const paused = retirementPlan({ ...flat, pauses: [36, 37] }).rows;
  // No return in real terms: a year's saving is 12 × 1000; two paused years leave 24,000 less from age 38 on.
  assert.equal(paused.find(r => r.age === 37).balance, base.find(r => r.age === 37).balance - 12_000);
  assert.equal(paused.find(r => r.age === 38).balance, base.find(r => r.age === 38).balance - 24_000);
  assert.equal(paused.find(r => r.age === 50).balance, base.find(r => r.age === 50).balance - 24_000);
  // The stress test takes pauses too: without swings its middle path is the plan's own.
  const middle = plan => planning.stressTest(plan, { volatilityPercent: 0, runs: 1 }).bands;
  const saved = (bands, age) => bands.find(band => band.age === age).median;
  const steady = middle(flat);
  const rested = middle({ ...flat, pauses: [36, 37] });
  for (const [age, less] of [
    [37, 12_000],
    [38, 24_000],
    [50, 24_000],
  ]) {
    assert.ok(Math.abs(saved(steady, age) - saved(rested, age) - less) < 0.01, `less at ${age}`);
  }
});

// Planning as a couple: shared savings and spending, each partner saving until they retire and drawing their half of
// spending (less their pension) from then on.
const couple = {
  age: 40,
  retireAge: 60,
  endAge: 95,
  savings: 100000,
  monthlySaving: 800,
  monthlySpend: 3000,
  otherIncome: 0,
  returnPercent: 6,
  inflationPercent: 2,
  withdrawalPercent: 4,
};

test('a partner with the same years, no saving and no pension leaves the plan exactly as planning alone', () => {
  const alone = retirementPlan(couple);
  const together = retirementPlan({ ...couple, partner: { age: 40, retireAge: 60, monthlySaving: 0, otherIncome: 0 } });
  assert.deepEqual(together.rows, alone.rows);
  assert.equal(together.runsOutAge, alone.runsOutAge);
  assert.equal(together.fireNumber, alone.fireNumber);
});

test('a partner who works longer keeps saving and draws only their half once they retire', () => {
  const partner = { age: 38, retireAge: 65, monthlySaving: 600, otherIncome: 0 };
  const together = retirementPlan({ ...couple, partner });
  // The last of them retires when the partner is 65: the person is 67 then.
  assert.equal(together.allRetiredAge, 67);
  const alone = retirementPlan(couple);
  assert.ok(together.atRetirement > alone.atRetirement);
  // The year the person retires the partner still works: only the person's half of spending is drawn.
  const at = age => together.rows.find(r => r.age === age).balance;
  const rate = (1.06 / 1.02 - 1) * 100;
  assert.ok(at(61) > at(60) * (1 + rate / 100) - 1500 * 12 * (1 + rate / 100) - 1);
});

test('pensions lower what a couple draws, and extra saving can come from the partner still working', () => {
  const partner = { age: 40, retireAge: 65, monthlySaving: 200, otherIncome: 1000 };
  const plan = retirementPlan({ ...couple, otherIncome: 500, partner });
  // Both retired: (1500 − 500) + (1500 − 1000) a month.
  assert.equal(plan.fireNumber, (1500 * 12) / 0.04);
  assert.equal(plan.sustainableMonthly, (plan.atRetirement * 0.04) / 12 + 1500);
  // The person has already retired, the partner hasn't: the shortfall is saved by the partner.
  const short = {
    ...couple,
    age: 62,
    savings: 20000,
    monthlySaving: 0,
    partner: { age: 50, retireAge: 67, monthlySaving: 0, otherIncome: 0 },
  };
  const extra = savingNeeded(short);
  assert.ok(extra > 0);
  assert.equal(retirementPlan({ ...short, partner: { ...short.partner, monthlySaving: extra } }).runsOutAge, null);
});

test('financial independence is reached while working or not at all: never after drawing has begun', () => {
  // Saving alone would reach these targets a year after retiring, when the plan is already drawing.
  const late = { ...PLAN, savings: 0, monthlySaving: 1200, returnPercent: 5, inflationPercent: 2 };
  for (const level of fireLevels(late)) {
    assert.ok(level.age === null || level.age <= late.retireAge, `${level.id} at ${level.age}`);
  }
  const plan = retirementPlan(late);
  assert.ok(plan.fireAge === null || plan.fireAge <= late.retireAge);
  const retired = fireLevels({ ...PLAN, age: 70, retireAge: 65, savings: 2_000_000 });
  assert.equal(retired.find(l => l.id === 'full').age, 70, 'already retired and covered: reached now');
});

test('as a couple, independence counts only the saving of whoever still works', () => {
  const couple = retireAge => ({
    ...PLAN,
    age: 50,
    retireAge,
    savings: 100_000,
    monthlySaving: 2000,
    monthlySpend: 3000,
    returnPercent: 5,
    inflationPercent: 2,
    partner: { age: 50, retireAge: 65, monthlySaving: 2000 },
  });
  const early = Object.fromEntries(fireLevels(couple(55)).map(l => [l.id, l.age]));
  const late = Object.fromEntries(fireLevels(couple(65)).map(l => [l.id, l.age]));
  assert.ok(early.full === null || early.full > late.full, 'ten fewer years of saving reach Full later');
  assert.ok(early.coast === null || early.coast <= 55, 'Coast is by your own retirement');
});

test('as a couple, what the first to retire draws holds independence back', () => {
  const plan = {
    age: 60,
    retireAge: 60,
    endAge: 90,
    savings: 400_000,
    monthlySaving: 0,
    monthlySpend: 2000,
    otherIncome: 0,
    returnPercent: 0,
    inflationPercent: 0,
    withdrawalPercent: 4,
    partner: { age: 50, retireAge: 60, monthlySaving: 2000, otherIncome: 0 },
  };
  // Each year 24,000 saved and 12,000 drawn: 520,000 by 70, short of the 600,000 needed.
  const { rows, fireNumber, fireAge } = retirementPlan(plan);
  assert.deepEqual([rows.find(r => r.age === 70).balance, fireNumber, fireAge], [520_000, 600_000, null]);
  assert.equal(fireLevels(plan).find(level => level.id === 'full').age, null);
  // Saving 3,000 a month it is 24,000 a year up: there after nine years, as the plan's own rows say.
  const more = retirementPlan({ ...plan, partner: { ...plan.partner, monthlySaving: 3000 } });
  assert.equal(more.fireAge, more.rows.find(r => r.balance >= 600_000).age);
});
