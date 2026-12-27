// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning calculators: pure functions, no storage and no network. Rates are percentages per year, compounded
// monthly at the equivalent rate, so 12% a year turns 1,000 into exactly 1,120. These are estimates, not advice.
import { currencies, minor, toAmount } from '../core/domain.mjs';

const monthlyRate = percent => (1 + percent / 100) ** (1 / 12) - 1;
/** A return with inflation removed: amounts are then in today's money. */
export const realRate = (returnPercent, inflationPercent) =>
  ((1 + returnPercent / 100) / (1 + inflationPercent / 100) - 1) * 100;

/** Growth of a lump sum plus monthly deposits, one row per year (year 0 is the start). */
export function compoundGrowth({
  start = 0,
  monthly = 0,
  ratePercent = 0,
  years = 0,
  inflationPercent = 0,
  raisePercent = 0,
}) {
  const rate = monthlyRate(ratePercent);
  const rows = [{ year: 0, balance: start, contributed: start, growth: 0, real: start }];
  let balance = start;
  let contributed = start;
  for (let year = 1; year <= years; year++) {
    const deposit = monthly * (1 + raisePercent / 100) ** (year - 1); // deposits step up once a year
    for (let m = 0; m < 12; m++) balance = balance * (1 + rate) + deposit;
    contributed += deposit * 12;
    rows.push({
      year,
      balance,
      contributed,
      growth: balance - contributed,
      real: balance / (1 + inflationPercent / 100) ** year,
    });
  }
  return rows;
}

/** A growth plan's balance and deposits after `months` months, compounded as compoundGrowth (month 12 is year 1). */
export function projectedAfter({ start = 0, monthly = 0, ratePercent = 0, raisePercent = 0 }, months) {
  const rate = monthlyRate(ratePercent);
  let balance = start;
  let contributed = start;
  for (let m = 0; m < months; m++) {
    const deposit = monthly * (1 + raisePercent / 100) ** Math.floor(m / 12);
    balance = balance * (1 + rate) + deposit;
    contributed += deposit;
  }
  return { balance, contributed };
}

/** A savings goal: how long `monthly` takes (null if never within 100 years), and what `years` would need. */
export function savingsGoal({ target, saved = 0, monthly = 0, ratePercent = 0, years = 0 }) {
  const rate = monthlyRate(ratePercent);
  let balance = saved;
  let months = null;
  for (let m = 0; m <= 1200; m++) {
    if (balance >= target) {
      months = m;
      break;
    }
    balance = balance * (1 + rate) + monthly;
  }
  const n = Math.round(years * 12);
  const growth = (1 + rate) ** n;
  // A loss shrinks savings as surely as a gain grows them: only a rate of exactly zero has no growth.
  const factor = rate !== 0 ? (growth - 1) / rate : n;
  return { months, monthlyNeeded: n > 0 ? Math.max(0, (target - saved * growth) / factor) : null };
}

/** Savings month by month, from now (month 0): what `monthly` at this return makes of `saved`. */
export function savingsPath({ saved = 0, monthly = 0, ratePercent = 0, months = 0 }) {
  const rate = monthlyRate(ratePercent);
  const balances = [saved];
  for (let m = 0; m < Math.min(1200, Math.max(0, Math.round(months))); m++) {
    balances.push(balances.at(-1) * (1 + rate) + monthly);
  }
  return balances;
}

/** Paying off a loan: months and interest, with and without an extra monthly payment. */
export function loanPayoff({ balance, ratePercent, payment, extra = 0 }) {
  const rate = ratePercent / 100 / 12; // loans quote a nominal yearly rate, charged monthly
  const run = monthly => {
    if (balance <= 0) return { months: 0, interest: 0 };
    if (monthly <= balance * rate) return null; // the payment never covers the interest
    let left = balance;
    let interest = 0;
    let months = 0;
    while (left > 0.005 && months < 1200) {
      const charged = left * rate;
      interest += charged;
      left = Math.max(0, left + charged - monthly);
      months++;
    }
    // Still owing after 100 years: no payoff date or total interest is told.
    return left > 0.005 ? { months, interest, beyond: true } : { months, interest, beyond: false };
  };
  const base = run(payment);
  const faster = run(payment + extra);
  return {
    base,
    faster,
    monthsSaved: base && faster ? base.months - faster.months : null,
    interestSaved: base && faster ? base.interest - faster.interest : null,
  };
}

/** The return of a mix: each holding's expected return weighted by its value. */
export function weightedReturn(rows) {
  const total = rows.reduce((s, r) => s + r.value, 0);
  return total > 0 ? rows.reduce((s, r) => s + r.value * r.returnPercent, 0) / total : 0;
}

/** What a cost in today's money will be in `years`. */
export const futureCost = (cost, inflationPercent, years) => cost * (1 + inflationPercent / 100) ** Math.max(0, years);

/** The yearly return that turns `start` into `end` over `years`, ignoring deposits. Null when it can't be told. */
export const returnBetween = (start, end, years) =>
  start > 0 && end > 0 && years > 0 ? ((end / start) ** (1 / years) - 1) * 100 : null;

/** Years for money to double, exactly (the rule of 72 is the shortcut for this). */
export const doublingYears = ratePercent => (ratePercent > 0 ? Math.log(2) / Math.log(1 + ratePercent / 100) : null);

/** Investing a sum at once against spreading it evenly over `months`, both ending after `months`. */
export function lumpOrSpread({ amount, ratePercent, months }) {
  const rate = monthlyRate(ratePercent);
  const lump = amount * (1 + rate) ** months;
  let spread = 0;
  for (let m = 0; m < months; m++) spread = (spread + amount / months) * (1 + rate);
  return { lump, spread, difference: lump - spread };
}

/** Years from nothing to financial independence, by savings rate: all that matters is the share of income kept. */
export function yearsToFreedom({ savingsRatePercent, realReturnPercent, withdrawalPercent }) {
  const saved = savingsRatePercent / 100;
  if (saved >= 1) return 0;
  if (saved <= 0 || withdrawalPercent <= 0) return null;
  const target = (1 - saved) / (withdrawalPercent / 100);
  const rate = realReturnPercent / 100;
  let balance = 0;
  for (let year = 1; year <= 100; year++) {
    balance = balance * (1 + rate) + saved;
    if (balance >= target) return year;
  }
  return null;
}

/** How long a balance lasts paying out `monthly`, in months; null when growth covers it for good (or 100 years). */
export function howLongItLasts({ balance, monthly, ratePercent }) {
  const rate = monthlyRate(ratePercent);
  let left = balance;
  for (let m = 1; m <= 1200; m++) {
    left = left * (1 + rate) - monthly;
    if (left <= 0) return m;
  }
  return null;
}

/** Monthly payment that clears a loan over `years` (the rate is nominal yearly, charged monthly). */
export function loanPayment({ balance, ratePercent, years }) {
  const n = Math.round(years * 12);
  if (n <= 0) return null;
  const rate = ratePercent / 100 / 12;
  return rate ? (balance * rate) / (1 - (1 + rate) ** -n) : balance / n;
}

/** Year-by-year schedule of a loan: interest and capital paid, and what's left. */
export function loanSchedule({
  balance,
  ratePercent,
  payment = 0,
  currency = '',
  periods = 1200,
  paymentsPerYear = 12,
}) {
  if (currency) return exactLoanSchedule({ balance, ratePercent, currency, periods, paymentsPerYear });
  const rate = ratePercent / 100 / 12;
  if (payment <= balance * rate) return [];
  const rows = [];
  let left = balance;
  while (left > 0.005 && rows.length < 100) {
    let interest = 0;
    let capital = 0;
    for (let m = 0; m < 12 && left > 0.005; m++) {
      const charged = left * rate;
      const paid = Math.min(payment - charged, left);
      interest += charged;
      capital += paid;
      left -= paid;
    }
    rows.push({ year: rows.length + 1, interest, capital, left: Math.max(0, left) });
  }
  return rows;
}

function exactLoanSchedule({ balance, ratePercent, currency, periods, paymentsPerYear }) {
  const precision = currencies[currency];
  const principal = minor(balance, precision);
  const numerator = minor(String(ratePercent), 6);
  const denominator = BigInt(paymentsPerYear) * 100000000n;
  const interestOn = remaining => (remaining * numerator + denominator / 2n) / denominator;
  const remainingAfter = payment => {
    let remaining = principal;
    for (let period = 0; period < periods && remaining > 0n; period++) remaining += interestOn(remaining) - payment;
    return remaining;
  };
  let lower = 1n;
  let upper = principal + interestOn(principal);
  while (lower < upper) {
    const candidate = (lower + upper) / 2n;
    if (remainingAfter(candidate) > 0n) lower = candidate + 1n;
    else upper = candidate;
  }
  const rows = [];
  let remaining = principal;
  for (let period = 0; period < periods && remaining > 0n; period++) {
    const interest = interestOn(remaining);
    const payment = lower < remaining + interest ? lower : remaining + interest;
    const capital = payment - interest;
    remaining -= capital;
    const year = Math.floor(period / paymentsPerYear);
    rows[year] ??= { year: year + 1, interest: 0, capital: 0, left: 0, payments: [] };
    rows[year].interest += Number(interest) / 10 ** precision;
    rows[year].capital += Number(capital) / 10 ** precision;
    rows[year].left = Number(remaining) / 10 ** precision;
    rows[year].payments.push({
      balance: toAmount(remaining, precision),
      interest: toAmount(interest, precision),
      principal: toAmount(capital, precision),
      payment: toAmount(payment, precision),
    });
  }
  return rows;
}

/**
 * Extra money towards a loan or into investments, compared when the loan would have ended anyway. Both ways spend the
 * same each month: what the loan doesn't take is invested, the rest of a last payment too. Ignores tax. Null when the
 * loan never ends.
 */
export function overpayOrInvest({ balance, ratePercent, payment, extra, investReturnPercent }) {
  const base = loanPayoff({ balance, ratePercent, payment, extra });
  if (!base.base || !base.faster || base.base.beyond) return null;
  const rate = monthlyRate(investReturnPercent);
  /** What is invested by the end when at most `most` a month goes to the loan. */
  const invested = most => {
    let left = balance;
    let saved = 0;
    for (let m = 0; m < base.base.months; m++) {
      const owed = left * (1 + ratePercent / 100 / 12);
      const paid = Math.min(most, owed);
      left = owed - paid;
      saved = saved * (1 + rate) + payment + extra - paid;
    }
    return saved;
  };
  const invest = invested(payment);
  const overpay = invested(payment + extra);
  return {
    overpay,
    invest,
    better: overpay >= invest ? 'overpay' : 'invest',
    monthsSaved: base.monthsSaved,
    interestSaved: base.interestSaved,
  };
}

function clearDebts(debts, extra, order) {
  const list = debts.map(d => ({ ...d, left: d.balance }));
  let months = 0;
  let interest = 0;
  while (list.some(d => d.left > 0.005) && months < 1200) {
    months++;
    for (const d of list) {
      const charged = (d.left * d.ratePercent) / 100 / 12;
      d.left += charged;
      interest += charged;
    }
    // Every debt gets its minimum; whatever is spare, including minimums of cleared debts, goes to the first in order.
    let spare = extra + list.reduce((s, d) => s + d.payment, 0);
    for (const d of list) {
      const paid = Math.min(d.payment, d.left);
      d.left -= paid;
      spare -= paid;
    }
    for (const d of [...list].filter(x => x.left > 0.005).sort(order)) {
      const paid = Math.min(spare, d.left);
      d.left -= paid;
      spare -= paid;
    }
  }
  return list.some(d => d.left > 0.005) ? null : { months, interest };
}

/** Clearing several debts: highest interest first or smallest balance first. */
export function debtStrategies(debts, extra = 0) {
  const live = debts.filter(d => d.balance > 0);
  return {
    highestFirst: clearDebts(live, extra, (a, b) => b.ratePercent - a.ratePercent),
    smallestFirst: clearDebts(live, extra, (a, b) => a.left - b.left),
  };
}

/** Net worth after `years` buying or renting; the renter invests the deposit and any monthly difference. */
export function rentOrBuy({
  price,
  depositPercent,
  mortgageRatePercent,
  termYears,
  ownCostPercent,
  buyCostPercent,
  growthPercent,
  rent,
  rentGrowthPercent,
  investReturnPercent,
  years,
}) {
  const deposit = (price * depositPercent) / 100;
  const payment = loanPayment({ balance: price - deposit, ratePercent: mortgageRatePercent, years: termYears }) ?? 0;
  const invest = monthlyRate(investReturnPercent);
  const loanRate = mortgageRatePercent / 100 / 12;
  let debt = price - deposit;
  let value = price;
  let renter = deposit + (price * buyCostPercent) / 100;
  let buyer = 0;
  let monthlyRent = rent;
  // Buyer: home value less mortgage plus investments; renter: investments. Year 0 is the purchase.
  const path = [{ year: 0, buy: value - debt, rent: renter }];
  for (let m = 0; m < years * 12; m++) {
    const toPay = debt > 0 ? Math.min(payment, debt * (1 + loanRate)) : 0;
    debt = Math.max(0, debt * (1 + loanRate) - toPay);
    const ownCost = toPay + (value * ownCostPercent) / 100 / 12;
    value *= 1 + monthlyRate(growthPercent);
    // Whoever pays less each month invests the difference.
    renter = renter * (1 + invest) + Math.max(0, ownCost - monthlyRent);
    buyer = buyer * (1 + invest) + Math.max(0, monthlyRent - ownCost);
    if (m % 12 === 11) {
      monthlyRent *= 1 + rentGrowthPercent / 100;
      path.push({ year: (m + 1) / 12, buy: value - debt + buyer, rent: renter });
    }
  }
  const buy = value - debt + buyer;
  return { buy, rent: renter, better: buy >= renter ? 'buy' : 'rent', payment, path };
}

/**
 * Rent or buy beside its own downside: the side that comes out ahead loses a point a year of what carries it (home
 * prices for buying, investments for renting). When that alone turns the answer round, it is too close to call.
 */
export function rentOrBuyCase(input) {
  const home = rentOrBuy(input);
  const key = home.better === 'buy' ? 'growthPercent' : 'investReturnPercent';
  const percent = input[key] - 1;
  const worse = rentOrBuy({ ...input, [key]: percent });
  return { ...home, close: worse.better !== home.better, downside: { ...worse, percent } };
}

/** What a yearly fee costs by the end, against the same plan without it. */
export function feeDrag({ start, monthly, ratePercent, feePercent, years }) {
  const grow = rate => compoundGrowth({ start, monthly, ratePercent: rate, years }).map(row => row.balance);
  const [free, charged] = [grow(ratePercent), grow(ratePercent - feePercent)];
  const [without, withFee] = [free.at(-1), charged.at(-1)];
  return {
    without,
    withFee,
    lost: without - withFee,
    path: free.map((balance, year) => ({ year, without: balance, withFee: charged[year] })),
  };
}

/** What locked money reaches by its access age: in future money, and in today's money at the real return. */
export function lockedProjection({ value, years, returnPercent, inflationPercent }) {
  const span = Math.max(0, years);
  return {
    future: value * (1 + returnPercent / 100) ** span,
    today: value * (1 + realRate(returnPercent, inflationPercent) / 100) ** span,
  };
}

/** Income a portfolio pays at a yearly withdrawal rate (e.g. 4%), per year and per month. */
export function portfolioIncome({ balance, withdrawalPercent }) {
  const yearly = Math.max(0, balance) * (withdrawalPercent / 100);
  return { yearly, monthly: yearly / 12 };
}

/** The portfolio that pays a monthly income at a yearly dividend yield; null without a positive yield. */
export function portfolioForIncome({ monthly, yieldPercent }) {
  return yieldPercent > 0 ? (Math.max(0, monthly) * 12) / (yieldPercent / 100) : null;
}

/** Two or more loans for the same amount side by side: monthly payment, interest and total cost including fees. */
export function compareLoans({ balance, loans }) {
  return loans.map(({ ratePercent, years, fees = 0 }) => {
    const payment = loanPayment({ balance, ratePercent, years });
    if (payment === null) return { payment: null, interest: null, total: null };
    const paid = payment * Math.round(years * 12);
    return { payment, interest: paid - balance, total: paid + fees };
  });
}

/** A car's monthly cost and share of income, checked against the 20/4/10 guide (20% down, 4 years, 10% of income). */
export function carCost({ price, downPercent, ratePercent, years, running = 0, income = 0 }) {
  const loan = Math.max(0, price * (1 - downPercent / 100));
  const payment = loan > 0 ? (loanPayment({ balance: loan, ratePercent, years }) ?? 0) : 0;
  const monthly = payment + Math.max(0, running);
  const sharePercent = income > 0 ? (monthly / income) * 100 : null;
  return {
    loan,
    payment,
    monthly,
    sharePercent,
    guide: { down: downPercent >= 20, term: years <= 4, share: sharePercent !== null && sharePercent <= 10 },
  };
}
