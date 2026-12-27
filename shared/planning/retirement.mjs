// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Retirement and financial independence: the plan year by year, what it needs, and how it stands up to bad markets.
import { realRate } from './planning.mjs';

/** One year of a retirement plan in today's money: spending out, then growth, then saving by whoever still works. */
function step(balance, age, plan, rate, grown = (1 + rate) ** (age - plan.startAge)) {
  const cost = plan.costs.get(age) ?? 0; // big one-off costs, e.g. a home deposit
  const money = balance + unlockedAt(age, plan, grown);
  return Math.max(0, money - drawAt(age, plan) - cost) * (1 + rate) + earningAt(age, plan) * 12 * (1 + rate / 2);
}

/** A year's draw from savings in today's money; a couple splits spending evenly, each half less their own pension. */
const drawAt = (age, plan) => {
  if (!plan.partner) return age >= plan.retireAge ? plan.yearlyDraw : 0;
  const half = plan.monthlySpend / 2;
  const mine = age >= plan.retireAge ? Math.max(0, half - plan.otherIncome) * 12 : 0;
  const theirs =
    partnerAge(age, plan) >= plan.partner.retireAge ? Math.max(0, half - (plan.partner.otherIncome ?? 0)) * 12 : 0;
  return mine + theirs;
};
/** The partner's age in the year the person is `age`. */
const partnerAge = (age, plan) => age + plan.partner.age - plan.startAge;
/** Monthly saving that year from whoever still works. */
const earningAt = (age, plan) =>
  (age < plan.retireAge ? savingAt(age, plan) : 0) +
  (plan.partner && partnerAge(age, plan) < plan.partner.retireAge ? partnerSavingAt(age, plan) : 0);
/** The partner's monthly saving at an age, raised like the person's (pauses are the person's own). */
const partnerSavingAt = (age, plan) =>
  (plan.partner?.monthlySaving ?? 0) * (1 + plan.realRaise) ** (age - plan.startAge);
/** The person's age when the last of a couple retires (their own retirement age when planning alone). */
const allRetiredAge = plan =>
  plan.partner ? Math.max(plan.retireAge, plan.startAge + plan.partner.retireAge - plan.partner.age) : plan.retireAge;

/**
 * Locked money reaching its access age; `grown` is the market's growth since the start. Its own return is applied as a
 * yearly gap to the plan's, so the stress test still moves it with the market.
 */
const unlockedAt = (age, plan, grown) =>
  (plan.unlocks.get(age) ?? []).reduce(
    (sum, l) =>
      sum + l.value * grown * (l.rate === null ? 1 : ((1 + l.rate) / (1 + plan.marketRate)) ** (age - plan.startAge)),
    0,
  );

/** Monthly saving at an age in today's money, raised `raisePercent` a year; nothing in a paused year. */
const savingAt = (age, plan) =>
  plan.paused.has(age) ? 0 : plan.monthlySaving * (1 + plan.realRaise) ** (age - plan.startAge);

const withDraw = input => ({
  ...input,
  startAge: input.age,
  // Without a raise given, saving keeps up with inflation.
  realRaise: realRate(input.raisePercent ?? input.inflationPercent, input.inflationPercent) / 100,
  otherIncome: input.otherIncome ?? 0,
  // Drawn each year once everyone has retired.
  yearlyDraw: input.partner
    ? Math.max(0, input.monthlySpend / 2 - (input.otherIncome ?? 0)) * 12 +
      Math.max(0, input.monthlySpend / 2 - (input.partner.otherIncome ?? 0)) * 12
    : Math.max(0, input.monthlySpend - (input.otherIncome ?? 0)) * 12,
  // Dated costs in today's money: { age, cost }.
  costs: (input.events ?? []).reduce((m, e) => m.set(e.age, (m.get(e.age) ?? 0) + e.cost), new Map()),
  // Ages with no saving.
  paused: new Set(input.pauses ?? []),
  marketRate: realRate(input.returnPercent, input.inflationPercent) / 100,
  // Locked money: { age, value, returnPercent? } in today's money, joining savings at that age.
  unlocks: (input.locked ?? []).reduce((m, l) => {
    const at = Math.max(l.age, input.age);
    const rate = Number.isFinite(l.returnPercent) ? realRate(l.returnPercent, input.inflationPercent) / 100 : null;
    return m.set(at, [...(m.get(at) ?? []), { value: l.value, rate }]);
  }, new Map()),
});

/** A retirement plan year by year in today's money; the FIRE number is yearly spending over `withdrawalPercent`. */
export function retirementPlan(input) {
  const { age, endAge, savings, otherIncome = 0, returnPercent, inflationPercent, withdrawalPercent } = input;
  const plan = withDraw(input);
  const rate = realRate(returnPercent, inflationPercent) / 100;
  const rows = [{ age, balance: savings }];
  let balance = savings;
  let runsOutAge = null;
  // Years the money that can be reached doesn't cover what's needed, and those that would be short but for money
  // freeing up that year.
  const short = [];
  const freedBy = new Set();
  for (let year = age; year < endAge; year++) {
    const needed = drawAt(year, plan) + (plan.costs.get(year) ?? 0);
    if (needed > 0 && balance + unlockedAt(year, plan, (1 + rate) ** (year - age)) < needed) {
      runsOutAge ??= year;
      short.push(year);
    } else if (needed > 0 && balance < needed && plan.unlocks.has(year)) {
      freedBy.add(year);
    }
    balance = step(balance, year, plan, rate);
    rows.push({ age: year + 1, balance });
  }
  // Drawn in order: savings first, then each locked account from the age it frees up. Short years that end when
  // locked money frees up are a gap to bridge, not money running out.
  const until = short.at(-1) + 1;
  const lockedGap =
    runsOutAge !== null &&
    until < endAge &&
    short.every((year, i) => i === 0 || year === short[i - 1] + 1) &&
    freedBy.has(until)
      ? { from: runsOutAge, until }
      : null;
  const fireNumber = withdrawalPercent > 0 ? plan.yearlyDraw / (withdrawalPercent / 100) : Infinity;
  const fireAge = firstAgeAt(() => fireNumber, plan, rate, Math.max(endAge, age + 70));
  // As a couple, "at retirement" is when the last of you stops working.
  const retiredAt = allRetiredAge(plan);
  const atRetirement = rows.find(r => r.age === retiredAt)?.balance ?? (retiredAt <= age ? savings : balance);
  return {
    rows,
    runsOutAge,
    lockedGap,
    fireNumber,
    fireAge,
    atRetirement,
    allRetiredAge: retiredAt,
    sustainableMonthly:
      (atRetirement * (withdrawalPercent / 100)) / 12 + otherIncome + (input.partner?.otherIncome ?? 0),
  };
}

/**
 * The first age savings reach `targetAt(age)`, or null. Only while someone works (up to `stopAge`, the last retirement
 * unless given): from then on the plan only draws. Each year adds the saving of whoever still works and takes what
 * whoever has retired draws.
 */
function firstAgeAt(targetAt, plan, rate, lastAge, stopAge = allRetiredAge(plan)) {
  let saved = plan.savings;
  for (let age = plan.age; age <= Math.min(lastAge, Math.max(plan.age, stopAge)); age++) {
    saved += unlockedAt(age, plan, (1 + rate) ** (age - plan.startAge));
    if (saved >= targetAt(age)) return age;
    const saving = earningAt(age, plan);
    saved =
      Math.max(0, saved - drawAt(age, plan) - (plan.costs.get(age) ?? 0)) * (1 + rate) + saving * 12 * (1 + rate / 2);
  }
  return null;
}

/**
 * Levels of financial independence: Lean (spending cut to `leanPercent`), Full, Barista (part-time income covers some)
 * and Coast (growth alone reaches Full by retirement), each with target, progress and age reached.
 */
export function fireLevels(input) {
  const {
    age,
    retireAge,
    savings,
    monthlySpend,
    otherIncome = 0,
    withdrawalPercent,
    leanPercent = 70,
    partTimeIncome = 0,
  } = input;
  const plan = withDraw(input);
  const rate = realRate(input.returnPercent, input.inflationPercent) / 100;
  const lastAge = Math.max(input.endAge, age + 70);
  const number = monthly =>
    withdrawalPercent > 0 ? (Math.max(0, monthly) * 12) / (withdrawalPercent / 100) : Infinity;
  // As a couple, both pensions count against the shared spending.
  const pensions = otherIncome + (input.partner?.otherIncome ?? 0);
  const full = input.partner ? number(plan.yearlyDraw / 12) : number(monthlySpend - otherIncome);
  const coastAt = at => full / (1 + rate) ** Math.max(0, retireAge - at);
  const level = (id, target, targetAt = () => target, stopAge = undefined) => ({
    id,
    target,
    progress: target > 0 && Number.isFinite(target) ? Math.min(1, savings / target) : target === 0 ? 1 : 0,
    age: firstAgeAt(targetAt, plan, rate, lastAge, stopAge),
  });
  return [
    level('lean', number((monthlySpend * leanPercent) / 100 - pensions)),
    // Coast is about reaching Full by your own retirement, so it is looked for only until then.
    level('coast', coastAt(age), coastAt, Math.max(age, retireAge)),
    level('barista', number(monthlySpend - pensions - partTimeIncome)),
    level('full', full),
  ];
}

/** Extra monthly saving that makes the plan last to `endAge` (0 when it already does; null if it can't). */
export function savingNeeded(input) {
  // Nobody still working: no saving can change it. (As a couple, extra saving goes on while either works.)
  if (input.age >= allRetiredAge(withDraw(input))) return retirementPlan(input).runsOutAge === null ? 0 : null;
  if (retirementPlan(input).runsOutAge === null) return 0;
  const lasts = extra => {
    const more =
      input.age < input.retireAge
        ? { monthlySaving: input.monthlySaving + extra }
        : { partner: { ...input.partner, monthlySaving: (input.partner.monthlySaving ?? 0) + extra } };
    return retirementPlan({ ...input, ...more }).runsOutAge === null;
  };
  let low = 0;
  let high = Math.max(1000, input.monthlySpend * 20);
  // Not even the most it looks at is enough: no amount to suggest, rather than one that wouldn't do it.
  if (!lasts(high)) return null;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (lasts(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** Small seeded generator: the same plan always gives the same result, so numbers don't flicker while typing. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

/**
 * Stress test: the plan replayed with random yearly returns of `volatilityPercent` (about 15 for stocks). They vary
 * evenly around the plan's own on a log scale, so the median return is the plan's.
 */
export function stressTest(input, { volatilityPercent = 15, runs = 1000, seed = 1 } = {}) {
  const plan = withDraw(input);
  const volatility = volatilityPercent / 100;
  const mean = Math.log(1 + realRate(input.returnPercent, input.inflationPercent) / 100);
  const next = random(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  const years = Math.max(0, input.endAge - input.age);
  const paths = Array.from({ length: years + 1 }, () => []);
  let lasted = 0;
  for (let run = 0; run < runs; run++) {
    let balance = input.savings;
    let ok = true;
    let grown = 1; // the market's growth so far in this run, which locked money shares
    paths[0].push(balance);
    for (let i = 0; i < years; i++) {
      const age = input.age + i;
      const needed = drawAt(age, plan) + (plan.costs.get(age) ?? 0);
      if (needed > 0 && balance + unlockedAt(age, plan, grown) < needed) ok = false;
      const yearReturn = Math.exp(mean + volatility * normal()) - 1;
      balance = step(balance, age, plan, yearReturn, grown);
      grown *= 1 + yearReturn;
      paths[i + 1].push(balance);
    }
    if (ok) lasted++;
  }
  return {
    success: lasted / runs,
    bands: paths.map((values, i) => {
      const sorted = values.sort((a, b) => a - b);
      return {
        age: input.age + i,
        low: percentile(sorted, 0.1),
        median: percentile(sorted, 0.5),
        high: percentile(sorted, 0.9),
      };
    }),
  };
}

/**
 * The plan replayed from each past starting year with that year’s real returns. Only starts with enough years after
 * them count; `yearly` is the mix’s real return a year.
 */
export function pastSequences(input, years, { stockShare = 0.8 } = {}) {
  const plan = withDraw(input);
  const length = Math.max(0, input.endAge - input.age);
  const starts = [];
  // No years to plan, nothing to replay.
  for (let first = 0; length > 0 && first + length <= years.length; first++) {
    let balance = input.savings;
    let grown = 1;
    let runsOutAge = null;
    for (let i = 0; i < length; i++) {
      const age = input.age + i;
      const needed = drawAt(age, plan) + (plan.costs.get(age) ?? 0);
      if (runsOutAge === null && needed > 0 && balance + unlockedAt(age, plan, grown) < needed) runsOutAge = age;
      const { stocks, bonds } = years[first + i];
      const yearReturn = stockShare * stocks + (1 - stockShare) * bonds;
      balance = step(balance, age, plan, yearReturn, grown);
      grown *= 1 + yearReturn;
    }
    starts.push({ year: years[first].year, lasted: runsOutAge === null, runsOutAge, end: balance });
  }
  const lasted = starts.filter(s => s.lasted).length;
  // The worst start: the earliest to run out, else the one ending lowest.
  const worst = starts.reduce(
    (w, s) =>
      !w ||
      (s.runsOutAge ?? Infinity) < (w.runsOutAge ?? Infinity) ||
      ((s.runsOutAge ?? Infinity) === (w.runsOutAge ?? Infinity) && s.end < w.end)
        ? s
        : w,
    null,
  );
  // What the mix returned a year over the years the starts span, compounded: to set beside the plan's own return.
  const span = starts.length ? years.slice(0, starts.length + length - 1) : [];
  const growth = span.reduce((g, { stocks, bonds }) => g * (1 + stockShare * stocks + (1 - stockShare) * bonds), 1);
  const yearly = span.length ? (growth ** (1 / span.length) - 1) * 100 : null;
  return { starts, lasted, total: starts.length, worst, yearly };
}
