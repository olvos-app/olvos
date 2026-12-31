// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The read tools that explain rather than list: how months compare, why spending or net worth moved, where cash is
// heading, how investments did and what they are spread over. Each answers from the calculation its page uses, over the
// context readtools.mjs works out.
import { counts } from '../../shared/accounts/accountstatus.mjs';
import { scaleChange } from '../../shared/accounts/combined.mjs';
import { bridgePart, changePart } from '../../shared/accounts/networthbridge.mjs';
import { convertMinor, reportMinor } from '../../shared/core/currency.mjs';
import { currencies, metrics } from '../../shared/core/domain.mjs';
import { addDays, monthEnd, shiftMonth } from '../../shared/core/period.mjs';
import { allocationRows, targetsOn } from '../../shared/investments/allocation.mjs';
import { cashLike, exposureOf, FUNDS } from '../../shared/investments/exposure.mjs';
import { limitAmount } from '../../shared/investments/limits.mjs';
import { cashForecast, cashRunway, monthBegunLate } from '../cashflow/forecast.mjs';
import { withoutOneOffs } from '../cashflow/oneoffs.mjs';
import { categoryChanges } from '../cashflow/spending.mjs';
import { fullyNamed } from '../investments/analytics.mjs';
import { fail } from '../lib/errors.mjs';

const MAX_MONTHS = 36;
const FORECAST_DAYS = 90;
const TOP = 10;
const EXCLUDED = {
  'hand-kept': 'kept by hand, with no record of the money put in',
  deposits: 'its deposits are not known for the whole period',
  'no-values': 'no saved values in the period',
};

const percent = value => (value === null || value === undefined ? null : Math.round(value * 100) / 100);
const average = values => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
/** The largest rows of a split, with each one's share of the whole. */
const parts = (rows, whole, decimal) =>
  rows
    .toSorted((a, b) => b.value - a.value)
    .slice(0, TOP)
    .map(row => ({
      name: row.name,
      value: decimal(row.value),
      percent: whole > 0 ? percent((row.value / whole) * 100) : null,
    }));

/**
 * A function per tool. Each adds what it couldn't work out to `unknown`, and leaves it null in its answer.
 * @param {import('../figures.mjs').Figures} figures
 * @param {{ closeOn?: Function }} saved
 */
export function createInsightProjections(
  store,
  { analytics, recurring, allocation, fundOverlap, plannedTransfers, netWorthChanges, monthlyPlan, snapshots },
  { closeOn },
) {
  const purchaseOf = id => store.transactions.get(id);
  const recurringNow = ({ currency, rates, today }) =>
    recurring.current({
      transactions: store.transactions.all(),
      accounts: store.accounts().accounts,
      currency,
      rates,
      today,
    });
  /** Names investment accounts with only a value: no holdings, trades or history to answer from. */
  const nameBare = ({ accounts, unknown }) => {
    const investing = accounts.filter(account => bridgePart(account.kind) === 'investments');
    if (!investing.length) unknown.push('No investment accounts recorded.');
    for (const account of investing.filter(account => !account.source?.connectionId)) {
      unknown.push(`Not included: account ${account.id} has a value but no holdings or history.`);
    }
  };
  const nameUnconverted = (unknown, what, count) => {
    if (count) unknown.push(`Left out, no exchange rate: ${what} (${count}).`);
  };

  return {
    cash_flow({ from, to, currency, today, rates, unknown, decimal, ratesOn }) {
      const last = [to, today].sort()[0];
      const months = [];
      for (let month = from.slice(0, 7); month <= last.slice(0, 7); month = shiftMonth(month, 1)) {
        if (months.length === MAX_MONTHS) throw fail(`Ask for at most ${MAX_MONTHS} months.`);
        months.push(month);
      }
      const { accounts } = store.accounts();
      const transactions = store.transactions.inRange({ from, to: last });
      const first = transactions.reduce((day, t) => (t.date < day ? t.date : day), '9999-12-31');
      const options = { currency, rates, ratesOn: ratesOn(), purchaseOf, leaveOut: true };
      const begun = monthBegunLate(store.transactions.all());
      const rows = months
        // Months before anything was recorded are not months without income.
        .filter(month => transactions.length && month >= first.slice(0, 7))
        .map(month => {
          const all = metrics({ accounts, transactions }, month, options);
          const usual = metrics({ accounts, transactions: withoutOneOffs(transactions) }, month, options);
          nameUnconverted(unknown, `payments in ${month}`, all.unconverted);
          return {
            month,
            whole: `${month}-01` >= from && monthEnd(month) <= last && month < today.slice(0, 7) && month !== begun,
            known: !all.unconverted,
            all,
            usual,
          };
        });
      const measured = rows.filter(row => row.whole && row.known);
      const mean = pick => decimal(average(measured.map(pick)));
      const [income, spending] = ['income', 'spending'].map(key => measured.reduce((sum, r) => sum + r.all[key], 0));
      if (!rows.length) unknown.push('No transactions recorded in this period.');
      return {
        from,
        to: last,
        months: rows.map(({ month, whole, known, all, usual }) => ({
          month,
          whole,
          income: known ? decimal(all.income) : null,
          spending: known ? decimal(all.spending) : null,
          kept: known ? decimal(all.saved) : null,
          savingsRatePercent: known ? percent(all.savingsRate) : null,
          usualIncome: known ? decimal(usual.income) : null,
          usualSpending: known ? decimal(usual.spending) : null,
          investedFromCash: all.unconvertedContributions ? null : decimal(all.contributions),
          pending: decimal(all.pending.spending),
        })),
        averages: {
          wholeMonths: measured.length,
          income: mean(r => r.all.income),
          spending: mean(r => r.all.spending),
          kept: mean(r => r.all.saved),
          usualIncome: mean(r => r.usual.income),
          usualSpending: mean(r => r.usual.spending),
          savingsRatePercent: income > 0 ? percent(((income - spending) / income) * 100) : null,
        },
      };
    },
    spending_changes({ from, to, currency, today, rates, unknown, decimal }) {
      // The running month is compared as the page does: so far, against the same days of the months before.
      const running = to === today && from === `${today.slice(0, 7)}-01`;
      const result = categoryChanges(store.transactions.all(), store.accounts().accounts, {
        from,
        to: running ? monthEnd(today.slice(0, 7)) : to,
        currency,
        rates,
        today,
        purchaseOf,
      });
      nameUnconverted(unknown, 'payments', result.unconverted);
      if (!result.compared.length) unknown.push('No earlier spending to compare with, so what is usual is unknown.');
      return {
        from: result.from,
        to: result.to,
        soFar: result.soFar,
        comparedWith: result.compared,
        total: decimal(result.total),
        usual: decimal(result.usual),
        categories: result.categories.map(row => ({
          category: row.name,
          amount: decimal(row.current),
          usual: decimal(row.usual),
          difference: decimal(row.change),
        })),
      };
    },
    monthly_plan({ currency, rates, unknown }) {
      const { currency: planCurrency, month, monthResult, yearResult } = monthlyPlan.actual();
      // Each line is kept in its own currency: all are given in the reader's, at today's rate.
      const converted = (amount, from) => {
        if (amount === null || from === currency) return amount;
        try {
          return limitAmount(convertMinor(amount, from, currency, rates), currency);
        } catch {
          unknown.push(`No exchange rate from ${from}, so its amounts are left out.`);
          return null;
        }
      };
      if (!monthResult.rows.length) unknown.push('No monthly plan saved.');
      const checked = ({ planned, due, actual, status, currency: own = planCurrency, through = null }) => ({
        planned: converted(planned, own),
        due: converted(due, own),
        bought: converted(actual, own),
        status,
        checkedUpTo: through,
      });
      const period = ({ from, to, rows, deposits, ...total }) => ({
        from,
        to,
        ...checked(total),
        lines: rows.map(row => ({ name: row.name, ...checked(row), reasons: row.reasons })),
        movedIn: { ...checked(deposits), reasons: deposits.reasons },
      });
      return { month, thisMonth: period(monthResult), yearSoFar: period(yearResult) };
    },
    recurring_payments({ currency, today, rates, unknown, decimal }) {
      const found = recurringNow({ currency, rates, today });
      nameUnconverted(unknown, 'recurring payments', found.unconverted);
      const complete = !found.unconverted;
      const active = found.items.filter(item => item.active);
      return {
        monthly: complete ? decimal(found.monthly) : null,
        yearly: complete ? decimal(found.yearly) : null,
        items: active.map(item => ({
          name: item.name,
          category: item.category,
          every: item.cadence,
          amount: item.amount,
          currency: item.currency,
          monthly: decimal(item.monthly),
          next: item.next,
          addedByHand: Boolean(item.manual),
          priceChange: item.change
            ? { from: item.change.from, to: item.change.to, percent: percent(item.change.percent) }
            : null,
        })),
      };
    },
    cash_forecast({ currency, today, rates, unknown, decimal }) {
      const meta = store.accounts();
      const transactions = store.transactions.all();
      const items = recurringNow({ currency, rates, today });
      const forecast = cashForecast({
        meta,
        transactions,
        recurring: items,
        corrections: recurring.saved(),
        planned: plannedTransfers.ahead({ today }),
        currency,
        rates,
        today,
        days: FORECAST_DAYS,
      });
      const runway = cashRunway({ meta, transactions, recurring: items, currency, rates, today });
      const at = point => (point ? { date: point.date, cash: decimal(point.balance) } : null);
      // The runway counts investments too, so it can leave out more than the forecast; the same line twice is said once.
      for (const part of [forecast, runway]) {
        for (const name of part?.unknown ?? []) unknown.push(`Balance not known, so left out: ${name}.`);
        for (const name of part?.left ?? []) unknown.push(`No exchange rate, so left out: ${name}.`);
        for (const loan of part?.loansUnknown ?? []) {
          unknown.push(`Repayments not known, so cash lasts less long than said: ${loan.name}.`);
        }
      }
      for (const card of forecast?.cardsUnknown ?? []) unknown.push(`Repayment day not known: ${card.name}.`);
      for (const old of forecast?.stale ?? []) unknown.push(`${old.name} was last updated on ${old.asOf}.`);
      if (!runway) unknown.push('Not enough spending history to say how long cash lasts.');
      if (!forecast) {
        unknown.push('Not enough is recorded to forecast cash: it needs a cash balance and past payments.');
      }
      const { toLowest, usable, assumes, lacks } = forecast ?? {};
      const partial = forecast?.partial; // something it can't count: where the known part goes isn't an answer
      const { cash: cashless, investments: unvalued, spending: unpriced } = runway?.lacks ?? {};
      if (lacks?.flows || unpriced) {
        unknown.push(
          'Some spending, income or a payment ahead has no exchange rate, so what cash does next is unknown.',
        );
      }
      return {
        days: FORECAST_DAYS,
        cashToday: lacks?.now ? null : decimal(forecast?.start),
        lowest: partial ? null : at(forecast?.lowest),
        end: partial ? null : at(forecast?.end),
        firstBelowZero: at(forecast?.firstNegative),
        wantsToKeep: lacks?.now ? null : decimal(forecast?.reserve),
        untilLowest:
          forecast && !partial
            ? {
                income: decimal(toLowest.parts.income),
                bills: decimal(toLowest.parts.bills),
                cardRepayments: decimal(toLowest.parts.cards),
                loanRepayments: decimal(toLowest.parts.loans),
                plannedTransfers: decimal(toLowest.parts.moves),
                everydaySpending: decimal(toLowest.everyday),
                largest: toLowest.items
                  .toSorted((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
                  .slice(0, TOP)
                  .map(item => ({ date: item.date, name: item.name, amount: decimal(item.amount) })),
              }
            : null,
        monthlyAssumed: forecast && {
          income: lacks.flows ? null : decimal(assumes.income),
          bills: lacks.flows ? null : decimal(assumes.bills),
          everydaySpending: lacks.flows ? null : decimal(assumes.other),
        },
        freeToSpend: usable ? { until: usable.until, amount: decimal(usable.free) } : null,
        runway: runway && {
          months: cashless || unpriced ? null : percent(runway.months),
          monthsWithInvestments: cashless || unvalued || unpriced ? null : percent(runway.withInvestments),
          monthlySpending: unpriced ? null : decimal(runway.monthly),
          cash: cashless ? null : decimal(runway.cash),
        },
        estimated: true,
      };
    },
    net_worth_changes({ from, to, currency, today, rates, unknown, decimal, ratesOn }) {
      const last = [to, today].sort()[0];
      const before = addDays(from, -1); // the change starts from where the day before ended
      const dated = ratesOn();
      const scale = 10 ** currencies[currency];
      const moved = netWorthChanges.changes({ from: before, to: last, currency, rates, ratesOn: dated }).accounts;
      const accounts = store.accounts().accounts.filter(a => counts(a, before) || counts(a, last));
      const sums = { moneyIn: 0, moneyOut: 0, moved: 0, paidDown: 0, added: 0, contributions: 0, made: 0 };
      const broken = new Set();
      const incomplete = [];
      const miss = (account, part, reason) => {
        broken.add(part);
        incomplete.push({ account: account.name, part: part === 'moved' ? 'cash' : part, reason });
      };
      const insights = analytics.insights({ from, to: last, ratesOn: dated }).accounts;
      for (const account of accounts) {
        const part = changePart(account);
        const entry = moved[account.id];
        if (part === 'other') continue;
        for (const [cause, value] of Object.entries(entry?.causes ?? {})) sums[cause] += Number(value);
        if (entry?.unconverted) miss(account, part, 'a payment has no exchange rate');
        // Only what was moved between accounts is then unknown: money in and out are other payments.
        if (entry?.undirected) {
          miss(account, part === 'cash' ? 'moved' : part, 'a transfer doesn’t say which way it went');
        }
        if (part !== 'investments') {
          if (entry?.complete === false) miss(account, part, 'its transactions are not known for the whole period');
          continue;
        }
        if (entry?.complete === false || !entry) {
          miss(account, part, 'the money put in or taken out is not known for the whole period');
          continue;
        }
        const change = insights[account.id] && scaleChange(account, insights[account.id].change);
        if (change?.startDate > before) {
          miss(account, part, `its value is known only from ${change.startDate}`);
          continue;
        }
        try {
          if (change?.start == null || change.end == null) throw Error('Unknown value.');
          // Each end at its own day's rate, as the net worth chart has it, so what the exchange rate did counts too.
          const worth = (amount, date) => {
            const options = { currency, rates: { ...rates, ...dated?.(date) } };
            return Number(reportMinor(amount, { currency: change.currency }, options)) / scale;
          };
          sums.made += worth(change.end, last) - worth(change.start, before) - Number(entry.causes.contributions);
        } catch {
          miss(account, part, 'its value at the start or end is not known');
        }
      }
      if (accounts.some(account => bridgePart(account.kind) === 'other')) {
        unknown.push('Property and other assets change only when a new value is entered; see net_worth for totals.');
      }
      const said = (part, value) => (broken.has(part) ? null : decimal(value));
      // What the balances did, where a month's end stands on each side: causes alone would pass for the change.
      const { rows } = snapshots.months({ currency, rates, ratesOn: dated, today, record: false, detail: true });
      const on = day => rows.find(row => row.whole && (row.running ? today : row.date) === day);
      const [start, end] = [on(before), on(last)];
      const changed = part => (start && end ? decimal((end.parts[part] ?? 0) - (start.parts[part] ?? 0)) : null);
      const recorded = sums.moneyIn + sums.moneyOut + sums.moved;
      const cash = accounts.filter(account => changePart(account) === 'cash');
      const foreign = cash.some(account => account.currency !== currency);
      // Converting or sharing out rounds each payment, so only then may the two differ by a little.
      const slack = foreign || cash.some(account => (account.share ?? 100) !== 100) ? scale : 0;
      const inMinor = value => Math.round(value * scale);
      const apartBy = Math.abs(inMinor(changed('cash')) - inMinor(recorded));
      if (start && end && !broken.has('cash') && apartBy > slack) {
        const apart = broken.has('moved') ? ', apart from transfers with no direction' : '';
        unknown.push(
          `Cash balances changed by ${changed('cash')}, but recorded payments come to ${decimal(recorded)}${apart}: ${foreign ? 'exchange rates may have moved, ' : ''}a balance may not be up to date, or payments may be missing. Only what the balances did is in net worth.`,
        );
      }
      return {
        from,
        to: last,
        netWorth:
          start && end
            ? {
                start: decimal(start.netWorth),
                end: decimal(end.netWorth),
                change: decimal(end.netWorth - start.netWorth),
              }
            : null,
        cash: {
          balancesChanged: changed('cash'),
          moneyIn: said('cash', sums.moneyIn),
          moneyOut: said('cash', sums.moneyOut),
          movedBetweenAccounts: broken.has('cash') ? null : said('moved', sums.moved),
        },
        debts: {
          balancesChanged: changed('debts'),
          paidDown: said('debts', sums.paidDown),
          added: said('debts', sums.added),
        },
        investments: {
          balancesChanged: changed('investments'),
          moneyPutIn: said('investments', sums.contributions),
          madeOrLost: said('investments', sums.made),
        },
        incomplete,
      };
    },
    investment_performance({ from, to, currency, accounts, rates, unknown, decimal, ratesOn }) {
      nameBare({ accounts, unknown });
      const returns = analytics.returns({ from, to, currency, rates, ratesOn: ratesOn() });
      const drivers = analytics.contributions({ from, to, currency, rates, ...(closeOn ? { closeOn } : {}) });
      const ready = returns.status === 'ready';
      if (!ready) unknown.push('The return is unknown: no account has both values and deposits for the whole period.');
      if (drivers.unknown) unknown.push(`Holdings with no known gain for this period: ${drivers.unknown}.`);
      return {
        from: returns.from ?? from,
        to: returns.to ?? to,
        timeWeightedPercent: ready ? percent(returns.time) : null,
        moneyWeightedPercent: ready ? percent(returns.money) : null,
        yearlyPercent: ready ? percent(returns.yearly) : null,
        months: ready ? returns.months.map(row => ({ month: row.month, percent: percent(row.percent) })) : [],
        included: returns.included,
        excluded: returns.excluded.map(row => ({
          account: row.name,
          knownFrom: row.knownFrom,
          reason: EXCLUDED[row.reason] ?? 'its values or deposits are not known for the period',
        })),
        drivers: drivers.items.map(row => ({
          name: row.name ?? row.key,
          total: decimal(row.total),
          openGain: decimal(row.open),
          realised: decimal(row.realized),
          income: decimal(row.income),
        })),
        otherHoldings: { count: drivers.others.count, total: decimal(drivers.others.total) },
        holdingsWithoutGain: drivers.unknown,
      };
    },
    investment_income({ from, to, currency, accounts, rates, unknown, decimal }) {
      nameBare({ accounts, unknown });
      const income = analytics.dividends({ from, to, currency, rates });
      nameUnconverted(unknown, 'payments', income.unconverted);
      for (const name of income.notEstimated) unknown.push(`No estimate for ${name}: less than a full year is known.`);
      for (const name of income.unrated) unknown.push(`No estimate for ${name}: a payment has no exchange rate.`);
      const known = !income.unconverted;
      return {
        from,
        to,
        received: known ? decimal(income.received) : null,
        taxWithheld: known ? decimal(income.taxes) : null,
        largestPayers: income.holdings.map(row => ({
          name: row.identity?.name ?? row.name,
          amount: decimal(row.amount),
        })),
        lastTwelveMonths: income.past.map(row => ({
          month: row.month,
          amount: row.incomplete ? null : decimal(row.amount),
        })),
        nextTwelveMonths: decimal(income.estimate),
        yieldPercent: percent(income.yield),
        yieldOnCostPercent: percent(income.yieldOnCost),
      };
    },
    investment_fees({ from, to, currency, accounts, rates, unknown, decimal }) {
      nameBare({ accounts, unknown });
      const fees = analytics.fees({ from, to, currency, rates });
      nameUnconverted(unknown, 'fees', fees.unconverted);
      for (const name of fees.unknown) unknown.push(`${name} reports no fees, so its costs are unknown, not zero.`);
      const known = !fees.unconverted && (fees.sources.length > 0 || !fees.unknown.length);
      const { annualCost, charged, fundValue } = analytics.mix({ currency, rates });
      if (fundValue > charged) {
        unknown.push('Some funds have no yearly charge saved, so annualFundCost leaves them out.');
      }
      return {
        from,
        to,
        total: known ? decimal(fees.total) : null,
        commissions: known ? decimal(fees.commission) : null,
        spreads: known ? decimal(fees.spread) : null,
        other: known ? decimal(fees.other) : null,
        percentOfValue: known ? percent(fees.share) : null,
        bySource: fees.sources.map(row => ({ name: row.name, amount: decimal(row.amount) })),
        byHolding: fees.holdings.map(row => ({ name: row.name, amount: decimal(row.amount) })),
        byYear: fees.years.map(row => ({ year: row.year, amount: row.unconverted ? null : decimal(row.amount) })),
        annualFundCost: decimal(annualCost),
      };
    },
    portfolio_mix({ currency, today, accounts, rates, unknown, decimal, ratesOn }) {
      nameBare({ accounts, unknown });
      const mix = analytics.mix({ currency, rates });
      const risk = analytics.risk({ currency, rates, ratesOn: ratesOn() });
      nameUnconverted(unknown, 'accounts', mix.noRate.length);
      for (const name of mix.noHoldings) unknown.push(`What ${name} holds is not known.`);
      if (mix.unvalued) unknown.push(`Holdings with no value today: ${mix.unvalued}. Shares are of what is known.`);
      if (!risk.volatility) unknown.push('Not enough history with known deposits to measure volatility.');
      const whole = mix.unvalued ? mix.invested : mix.total;
      const known = rows => rows.filter(row => row.kind === 'known');
      const unknownPercent = rows => {
        const missing = rows.filter(row => row.kind === 'unknown').reduce((sum, row) => sum + row.value, 0);
        return mix.invested > 0 ? percent((missing / mix.invested) * 100) : null;
      };
      const named = entries => Object.entries(entries).map(([name, value]) => ({ name, value }));
      const saved = allocation.get('assetClass');
      const targets = targetsOn(saved, today);
      const complete = !mix.unvalued && !mix.noRate.length && !mix.noHoldings.length;
      return {
        total: mix.noRate.length ? null : decimal(mix.total),
        uninvestedCash: mix.noRate.length ? null : decimal(mix.cash),
        assetClasses: parts(named(mix.classes), whole, decimal),
        countries: parts(known(mix.countries), mix.invested, decimal),
        countriesUnknownPercent: unknownPercent(mix.countries),
        sectors: parts(known(mix.sectors), mix.invested, decimal),
        sectorsUnknownPercent: unknownPercent(mix.sectors),
        accountCurrencies: parts(named(mix.byCurrency), mix.total, decimal),
        largestHoldings: parts(
          mix.list.map(row => ({ ...row, name: row.title })),
          whole,
          decimal,
        ),
        targets:
          Object.keys(targets).length && complete
            ? allocationRows(mix.classes, targets).map(row => ({
                assetClass: row.key,
                percent: percent(row.percent),
                targetPercent: row.target,
                driftPoints: percent(row.drift),
                offTarget: row.off,
              }))
            : [],
        yearlyVolatilityPercent: percent(risk.volatility?.percent),
        deepestFall: risk.drawdown
          ? {
              percent: percent(risk.drawdown.percent),
              from: risk.drawdown.from,
              to: risk.drawdown.to,
              recovered: risk.drawdown.recovered,
            }
          : null,
        checks: risk.checks
          .filter(check => !check.off)
          .map(check => ({
            look: check.look,
            title: check.title,
            detail: check.detail,
            unknown: Boolean(check.unknown),
          })),
      };
    },
    fund_overlap({ currency, accounts, rates, unknown, decimal }) {
      nameBare({ accounts, unknown });
      const { list: rows, invested, unvalued, noRate } = analytics.mix({ currency, rates });
      nameUnconverted(unknown, 'accounts', noRate.length);
      if (unvalued) unknown.push(`Holdings with no value today: ${unvalued}. Shares are of what is known.`);
      const list = rows.map(fullyNamed);
      const overlap = fundOverlap();
      const holding = key => list.find(row => row.fundKeys.includes(key));
      const contents = row => row.facts?.constituents?.length || row.fundKeys.some(key => overlap.funds[key]);
      const funds = list.filter(row => FUNDS.includes(row.assetClass) && !cashLike(row));
      for (const fund of funds.filter(row => !contents(row))) unknown.push(`Contents not known: ${fund.title}.`);
      const pairs = overlap.pairs
        .map(pair => ({ ...pair, first: holding(pair.a), second: holding(pair.b) }))
        .filter(({ first, second }) => first && second && first !== second);
      return {
        fundsCompared: funds.filter(contents).map(row => row.title),
        pairs: pairs.slice(0, TOP).map(({ first, second, a, b, percent: common, shared }) => ({
          funds: [first.title, second.title],
          percent: common,
          companiesInBoth: shared,
          contentsAsOf: [overlap.funds[a].asOf, overlap.funds[b].asOf],
        })),
        heldMoreThanOnce: exposureOf(list, invested, overlap)
          .overlaps.slice(0, TOP)
          .map(row => ({
            name: row.name,
            value: decimal(row.value),
            percent: invested > 0 ? percent((row.value / invested) * 100) : null,
            through: row.routes.map(route => ({
              holding: route.holding.title,
              directly: route.kind === 'direct',
              value: decimal(route.value),
            })),
          })),
      };
    },
  };
}
